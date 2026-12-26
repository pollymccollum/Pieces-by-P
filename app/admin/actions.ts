"use server";

import { revalidatePath } from "next/cache";
import { requireOwner } from "@/lib/auth";
import { getSupabaseAuthClient } from "@/lib/supabase/admin-client";
import { getAllProductsForOwner, getOrdersForOwner, getSiteSettings } from "@/lib/data";
import {
  formatAddress,
  isEmailConfigured,
  sendNewOrderEmails,
  sendPaymentReceivedEmail,
  sendShippedEmail,
  sendVenmoReminderEmail,
} from "@/lib/email";
import {
  newOrderNumber,
  priceOrder,
  stockErrorMessage,
  stockPayload,
  trimShipping,
  validateShipping,
  type CartInput,
  type ShippingInput,
} from "@/lib/order-utils";
import {
  FULFILLMENT_STATUSES,
  isManuallyPaid,
  type FulfillmentStatus,
  type PaymentMethod,
  type PaymentStatus,
  type SiteSettingsData,
} from "@/lib/types";

const PHOTO_BUCKET = "product-photos";

// How long after a card order is created its Stripe checkout might still
// take payment. Sessions are created with a 30-minute expiry in
// app/actions/card-checkout.ts; the extra five minutes covers the gap
// between saving the order and creating the session, and clock drift.
// If that expiry is ever lengthened, this must grow with it.
const CARD_CHECKOUT_OPEN_MS = 35 * 60 * 1000;

export type ActionResult = { ok: true } | { ok: false; error: string };

// Every mutation re-renders the storefront and the admin list.
function refresh() {
  revalidatePath("/");
  revalidatePath("/admin/products");
  revalidatePath("/admin/content");
}

// ── orders ──────────────────────────────────────────────────

// Moves an order along New -> Making -> Shipped.
export async function setOrderStatus(
  orderId: string,
  status: FulfillmentStatus
): Promise<ActionResult> {
  await requireOwner();

  // Never trust a value arriving from the browser, even from our own UI.
  if (!FULFILLMENT_STATUSES.includes(status)) {
    return { ok: false, error: "That isn't a valid order status." };
  }

  const supabase = await getSupabaseAuthClient();
  const { error } = await supabase
    .from("orders")
    .update({ fulfillment_status: status, updated_at: new Date().toISOString() })
    .eq("id", orderId);

  if (error) return { ok: false, error: error.message };

  // Tapping "Shipped" is what tells the customer. No extra step for Polly.
  if (status === "shipped") {
    const [order, settings] = await Promise.all([findOrder(orderId), getSiteSettings()]);
    if (order) await sendShippedEmail(order, settings.brand, settings.emails, settings.contact.email);
  }

  revalidatePath("/admin/orders");
  return { ok: true };
}

// Small helper: the status actions only receive an id, but the emails need
// the customer's name, address, and total.
async function findOrder(orderId: string) {
  const orders = await getOrdersForOwner();
  return orders.find((o) => o.id === orderId) ?? null;
}

// Marks a Venmo (or other off-site) order paid or unpaid by hand.
//
// Card orders are deliberately refused: Stripe is the source of truth for
// those, and letting the admin flip them by hand would let the site disagree
// with the payment processor — the kind of mismatch that turns into a refund
// dispute. The check is here on the server, not just hidden in the UI.
export async function setPaymentStatus(
  orderId: string,
  status: PaymentStatus
): Promise<ActionResult> {
  await requireOwner();

  if (!["pending", "paid", "refunded"].includes(status)) {
    return { ok: false, error: "That isn't a valid payment status." };
  }

  const supabase = await getSupabaseAuthClient();

  const { data: order, error: readErr } = await supabase
    .from("orders")
    .select("payment_method")
    .eq("id", orderId)
    .maybeSingle();

  if (readErr) return { ok: false, error: readErr.message };
  if (!order) return { ok: false, error: "That order no longer exists." };

  if (!isManuallyPaid(order.payment_method as PaymentMethod)) {
    return {
      ok: false,
      error: "Card payments are set by Stripe and can't be changed here.",
    };
  }

  const { error } = await supabase
    .from("orders")
    .update({
      payment_status: status,
      // paid_at is what "Paid this week" and her records read from.
      paid_at: status === "paid" ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", orderId);

  if (error) return { ok: false, error: error.message };

  // Closes the loop: the customer knows their Venmo landed and stops
  // wondering whether it went through.
  if (status === "paid") {
    const [order, settings] = await Promise.all([findOrder(orderId), getSiteSettings()]);
    if (order) await sendPaymentReceivedEmail(order, settings.brand, settings.emails, settings.contact.email);
  }

  revalidatePath("/admin/orders");
  return { ok: true };
}

// Nudges a customer whose Venmo hasn't arrived.
//
// Deliberately a button rather than a timer. Only Polly knows whether a
// nudge is welcome — someone who messaged her this morning saying "sending
// it tonight" should not get chased, and an automated reminder would look
// impersonal from a one-person shop.
//
// Refuses card orders: those are Stripe's to chase, and there is nothing a
// customer can do about a card payment that already succeeded or failed.
export async function sendVenmoReminder(orderId: string): Promise<ActionResult> {
  await requireOwner();

  const [order, settings] = await Promise.all([findOrder(orderId), getSiteSettings()]);
  if (!order) return { ok: false, error: "That order no longer exists." };

  if (order.payment_method !== "venmo") {
    return { ok: false, error: "Reminders are only for Venmo orders." };
  }
  if (order.payment_status !== "pending") {
    return { ok: false, error: "That order is already settled — no reminder needed." };
  }
  if (!order.customer_email) {
    return { ok: false, error: "No email address on that order. Try their phone or Instagram." };
  }
  if (!isEmailConfigured()) {
    return { ok: false, error: "Email isn't switched on yet, so reminders can't send." };
  }

  const res = await sendVenmoReminderEmail(
    order,
    settings.brand,
    settings.venmoHandle,
    settings.contact.location,
    settings.emails,
    settings.contact.email
  );
  if (!res.sent) {
    return { ok: false, error: `Couldn't send that reminder${res.reason ? ` (${res.reason})` : ""}.` };
  }

  revalidatePath("/admin/orders");
  return { ok: true };
}

// Clears a finished order off the board, or puts it back.
//
// The organised answer to a cluttered dashboard, and the one to reach for
// first: nothing is lost, the counts stop including it, and it is one click
// to undo. deleteOrder below is for genuine rubbish only.
export async function setOrderArchived(
  orderId: string,
  archived: boolean
): Promise<ActionResult> {
  await requireOwner();

  const supabase = await getSupabaseAuthClient();
  const { data: updated, error } = await supabase
    .from("orders")
    .update({
      archived_at: archived ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", orderId)
    .select("id");

  if (error) {
    // The column is added by a migration, so a project that skipped it
    // fails here rather than anywhere confusing.
    if (/archived_at/i.test(error.message)) {
      return {
        ok: false,
        error: "Run supabase/add-order-archive.sql on the project, then try again.",
      };
    }
    return { ok: false, error: error.message };
  }

  // Same trap as the delete: RLS refuses by matching no rows, not by erroring.
  if (!updated || updated.length === 0) {
    return { ok: false, error: "That order no longer exists." };
  }

  revalidatePath("/admin/orders");
  return { ok: true };
}

// Removes an order and its lines for good.
//
// Kept because a real shop accumulates junk — test orders, a manual entry
// typed twice, an abandoned Venmo that never arrived — and a cluttered
// board makes the orders that matter harder to see.
//
// Two things it gets right that a plain delete wouldn't:
//
//   1. Stock. An order took stock when it was placed. If it never shipped,
//      those pieces are still on the table, so the numbers go back. If it
//      DID ship, they're genuinely gone and the count stays down.
//   2. It checks the delete actually happened. Under RLS a delete with no
//      matching policy removes nothing and reports no error, so trusting
//      the absence of an error would tell Polly the order was gone while
//      it sat there. See supabase/add-order-delete.sql.
//   3. It won't delete a card order whose Stripe checkout is still open.
//      The customer can still pay for up to 30 minutes after the order is
//      created, and if the order were gone by then the payment would land
//      with nothing to record it against. See CARD_CHECKOUT_OPEN_MS.
export async function deleteOrder(orderId: string): Promise<ActionResult> {
  await requireOwner();

  const supabase = await getSupabaseAuthClient();

  const { data: order, error: readErr } = await supabase
    .from("orders")
    .select("id, order_number, fulfillment_status, payment_method, payment_status, created_at, checkout_state")
    .eq("id", orderId)
    .maybeSingle();

  if (readErr) return { ok: false, error: readErr.message };
  if (!order) return { ok: false, error: "That order no longer exists." };

  // A paid order is her record of a sale — what she checks against Stripe
  // and her taxes. It can be archived (tidied away, one click to undo) but
  // never deleted, so no sale can ever disappear from the books.
  if (order.payment_status === "paid") {
    return {
      ok: false,
      error: `${order.order_number} is paid, so it's kept as your record of the sale. Archive it instead.`,
    };
  }

  // A bank payment still on its way: the money may yet arrive.
  if (order.checkout_state === "processing") {
    return {
      ok: false,
      error: `${order.order_number} has a bank payment on its way, so it can't be deleted. It will turn Paid, or Failed, by itself.`,
    };
  }

  // An unpaid card order might be a checkout someone is still filling in on
  // Stripe's page. Refuse until Stripe can no longer take payment for it.
  // A timestamp that won't parse counts as too young: refusing a delete is
  // harmless, while allowing the wrong one can lose a customer's money.
  if (order.payment_method === "card" && order.payment_status === "pending") {
    const ageMs = Date.now() - new Date(order.created_at).getTime();
    if (!(ageMs >= CARD_CHECKOUT_OPEN_MS)) {
      const minutesLeft = Number.isFinite(ageMs)
        ? Math.max(1, Math.ceil((CARD_CHECKOUT_OPEN_MS - ageMs) / 60000))
        : Math.round(CARD_CHECKOUT_OPEN_MS / 60000);
      return {
        ok: false,
        error:
          `${order.order_number ?? "This order"} is a card checkout that may still be open on Stripe, ` +
          `so the customer could still pay for it. You can delete it in about ${minutesLeft} ` +
          `minute${minutesLeft === 1 ? "" : "s"} — or archive it now instead.`,
      };
    }
  }

  // Read the lines before the cascade takes them. product_id is on the
  // table but not on the Order type the admin renders, so this is a direct
  // read rather than a reuse of the loaded order.
  // A failed bank payment already had its stock returned when it failed.
  let putBack: { product_id: string; qty: number }[] = [];
  if (order.fulfillment_status !== "shipped" && order.checkout_state !== "failed") {
    const { data: items } = await supabase
      .from("order_items")
      .select("product_id, quantity")
      .eq("order_id", orderId);

    putBack = (items ?? [])
      .filter((i) => i.product_id)
      .map((i) => ({ product_id: i.product_id as string, qty: i.quantity as number }));
  }

  const { data: removed, error } = await supabase
    .from("orders")
    .delete()
    .eq("id", orderId)
    .select("id");

  if (error) return { ok: false, error: error.message };

  if (!removed || removed.length === 0) {
    return {
      ok: false,
      error:
        "The database refused that delete. Run supabase/add-order-delete.sql on the project, then try again.",
    };
  }

  // After the delete, never before: if the delete fails we must not have
  // already handed the stock back.
  if (putBack.length > 0) {
    const { error: stockErr } = await supabase.rpc("release_stock", { items: putBack });
    // The order is already gone, so this can't be retried. Say so plainly
    // rather than reporting a clean tidy-up.
    if (stockErr) {
      console.error("[admin] order deleted but stock not restored:", orderId, stockErr);
      revalidatePath("/admin/orders");
      refresh();
      return {
        ok: false,
        error: "Order deleted, but the stock numbers didn't go back up. Check them on the Pieces tab.",
      };
    }
  }

  revalidatePath("/admin/orders");
  refresh(); // stock changed, so the storefront needs re-rendering too
  return { ok: true };
}

// Saves where a photo should sit inside its tile.
//
// Nothing is done to the uploaded file: these two percentages become CSS
// object-position, so she can reposition a photo as often as she likes and
// never lose quality or the original framing.
export async function setPhotoFocus(
  imageId: string,
  x: number,
  y: number,
  zoom: number
): Promise<ActionResult> {
  await requireOwner();

  // The database has the same check. This one gives a sane number rather
  // than an error if a rounding slip sends 100.4.
  const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(Number(n))));
  const clampZoom = (n: number) => Math.min(300, Math.max(100, Math.round(Number(n))));
  if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y)) || !Number.isFinite(Number(zoom))) {
    return { ok: false, error: "That isn't a valid position." };
  }

  const supabase = await getSupabaseAuthClient();
  const { error } = await supabase
    .from("product_images")
    .update({ focal_x: clamp(x), focal_y: clamp(y), zoom: clampZoom(zoom) })
    .eq("id", imageId);

  if (error) {
    if (/focal_x|focal_y|zoom/i.test(error.message)) {
      return {
        ok: false,
        error: "Run supabase/add-photo-focus.sql on the project, then try again.",
      };
    }
    return { ok: false, error: error.message };
  }

  refresh();
  return { ok: true };
}

// ── products ────────────────────────────────────────────────

export async function createProduct(): Promise<ActionResult> {
  await requireOwner();
  const supabase = await getSupabaseAuthClient();

  // New pieces go to the end of the grid.
  const { data: last } = await supabase
    .from("products")
    .select("sort_order")
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase.from("products").insert({
    name: "New piece",
    category: "Necklaces",
    price_cents: 0,
    material: "",
    description: "",
    charm: "heart",
    colors: ["#E4573B", "#E7789A", "#3E9DB0", "#E9C85A"],
    custom: true,
    active: false, // hidden until she's filled it in and ticked Visible
    sort_order: (last?.sort_order ?? 0) + 10,
  });

  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

export async function updateProduct(id: string, formData: FormData): Promise<ActionResult> {
  await requireOwner();
  const supabase = await getSupabaseAuthClient();

  const priceDollars = Number(formData.get("price") ?? 0);
  if (!Number.isFinite(priceDollars) || priceDollars < 0) {
    return { ok: false, error: "Price must be a number, 0 or more." };
  }

  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { ok: false, error: "Give the piece a name." };

  const tag = String(formData.get("tag") ?? "").trim();

  // Colourways arrive as one JSON array from the editor rather than as
  // numbered form fields, so reordering and removing don't depend on
  // index names staying in step.
  let colorOptions: string[] = [];
  try {
    const raw = JSON.parse(String(formData.get("colorOptions") ?? "[]"));
    if (Array.isArray(raw)) {
      colorOptions = raw
        .map((c) => String(c ?? "").trim().slice(0, 60))
        .filter(Boolean)
        .slice(0, 40);
      // Two identical buttons would be indistinguishable to a customer.
      colorOptions = Array.from(new Set(colorOptions));
    }
  } catch {
    return { ok: false, error: "Couldn't read the colour list. Try again." };
  }
  const charm = String(formData.get("charm") ?? "").trim();
  // Only stored for the lettered charm. Clearing it when the shape is
  // something else stops a stale word reappearing if she switches back.
  const charmText =
    charm === "text" ? String(formData.get("charmText") ?? "").trim().slice(0, 12) : "";

  // Unticked "limited quantity" means made to order: stock stays null and the
  // piece never sells out. Ticked means the number is authoritative.
  const tracks = formData.get("trackStock") === "on";
  let stock: number | null = null;
  if (tracks) {
    const raw = Number(formData.get("stock") ?? 0);
    if (!Number.isFinite(raw) || raw < 0) {
      return { ok: false, error: "How many left must be 0 or more." };
    }
    stock = Math.floor(raw);
  }

  const { error } = await supabase
    .from("products")
    .update({
      name,
      category: String(formData.get("category") ?? "Necklaces"),
      // Dollars in the form, cents in the database (Stripe's unit).
      price_cents: Math.round(priceDollars * 100),
      material: String(formData.get("material") ?? ""),
      description: String(formData.get("description") ?? ""),
      tag: tag === "" ? null : tag,
      color_options: colorOptions,
      charm: charm === "" ? null : charm,
      charm_text: charmText === "" ? null : charmText,
      custom: formData.get("custom") === "on",
      stock,
      active: formData.get("active") === "on",
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);

  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

export async function deleteProduct(id: string): Promise<ActionResult> {
  await requireOwner();
  const supabase = await getSupabaseAuthClient();

  // Remove stored photos first so the bucket doesn't accumulate orphans.
  // (product_images rows cascade automatically; storage objects don't.)
  const { data: images } = await supabase.from("product_images").select("url").eq("product_id", id);
  const paths = (images ?? [])
    .map((i) => storagePathFromUrl(i.url))
    .filter((p): p is string => p !== null);
  if (paths.length) await supabase.storage.from(PHOTO_BUCKET).remove(paths);

  const { error } = await supabase.from("products").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

export async function moveProduct(id: string, direction: -1 | 1): Promise<ActionResult> {
  await requireOwner();
  const supabase = await getSupabaseAuthClient();

  const { data: all, error: listErr } = await supabase
    .from("products")
    .select("id, sort_order")
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });

  if (listErr || !all) return { ok: false, error: listErr?.message ?? "Could not load pieces." };

  const i = all.findIndex((p) => p.id === id);
  const j = i + direction;
  if (i < 0 || j < 0 || j >= all.length) return { ok: true }; // already at the end

  // Rewrite the whole run as 10, 20, 30… after the swap. Simpler and more
  // robust than swapping two values, which breaks when orders are duplicated.
  const reordered = [...all];
  [reordered[i], reordered[j]] = [reordered[j], reordered[i]];

  for (const [index, row] of reordered.entries()) {
    const { error } = await supabase
      .from("products")
      .update({ sort_order: (index + 1) * 10 })
      .eq("id", row.id);
    if (error) return { ok: false, error: error.message };
  }

  refresh();
  return { ok: true };
}

// ── photos ──────────────────────────────────────────────────

// iPhones hand over HEIC unless the picker converts, and it passes every
// "is this an image?" test while Chrome and Firefox refuse to draw it. The
// upload would succeed and the photo would then be broken for most of her
// customers — a failure she'd only find out about from someone telling her.
// Better to refuse it here with something she can act on.
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"];

function unsupportedImage(file: File): string | null {
  const type = (file.type || "").toLowerCase();
  const name = (file.name || "").toLowerCase();
  // SVG is a document that can carry script, not a photo. The photo
  // bucket refuses it too (storage.sql); this just explains why.
  if (type.includes("svg") || name.endsWith(".svg")) {
    return "SVG files can't be uploaded. Save it as a PNG or JPEG and try again.";
  }
  if (type.includes("heic") || type.includes("heif") || /\.(heic|heif)$/.test(name)) {
    return "iPhone HEIC photos don't show in most browsers. In Settings → Camera → Formats choose “Most Compatible”, or open the photo and share it as a JPEG.";
  }
  // The same list the photo bucket accepts (supabase/storage.sql), so
  // anything else gets this message rather than a raw storage error.
  if (!ALLOWED_IMAGE_TYPES.includes(type)) {
    return "That kind of image can't be uploaded. Use a JPEG, PNG, WebP, GIF or AVIF.";
  }
  return null;
}

export async function uploadProductPhoto(productId: string, formData: FormData): Promise<ActionResult> {
  await requireOwner();
  // It becomes the folder in the storage path, so it must be a real id and
  // nothing like "../hero" that could land the file somewhere else.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId)) {
    return { ok: false, error: "That piece couldn't be found. Reload the page and try again." };
  }
  const supabase = await getSupabaseAuthClient();

  const file = formData.get("photo");
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "Choose a photo to upload." };
  }
  if (!file.type.startsWith("image/")) {
    return { ok: false, error: "That file isn't an image." };
  }
  const unsupported = unsupportedImage(file);
  if (unsupported) return { ok: false, error: unsupported };
  if (file.size > 10 * 1024 * 1024) {
    return { ok: false, error: "That photo is larger than 10MB. Try a smaller one." };
  }

  const ext = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${productId}/${crypto.randomUUID()}.${ext}`;

  const { error: upErr } = await supabase.storage
    .from(PHOTO_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });
  if (upErr) return { ok: false, error: upErr.message };

  const { data: pub } = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path);

  const { data: last } = await supabase
    .from("product_images")
    .select("sort_order")
    .eq("product_id", productId)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error: rowErr } = await supabase.from("product_images").insert({
    product_id: productId,
    url: pub.publicUrl,
    sort_order: (last?.sort_order ?? 0) + 10,
  });
  if (rowErr) return { ok: false, error: rowErr.message };

  refresh();
  return { ok: true };
}

export async function deleteProductPhoto(imageId: string): Promise<ActionResult> {
  await requireOwner();
  const supabase = await getSupabaseAuthClient();

  const { data: img } = await supabase
    .from("product_images")
    .select("url")
    .eq("id", imageId)
    .maybeSingle();

  const { error } = await supabase.from("product_images").delete().eq("id", imageId);
  if (error) return { ok: false, error: error.message };

  const path = img ? storagePathFromUrl(img.url) : null;
  if (path) await supabase.storage.from(PHOTO_BUCKET).remove([path]);

  refresh();
  return { ok: true };
}

export async function makePhotoCover(productId: string, imageId: string): Promise<ActionResult> {
  await requireOwner();
  const supabase = await getSupabaseAuthClient();

  // Cover = lowest sort_order. Drop this one below the current minimum.
  const { data: first } = await supabase
    .from("product_images")
    .select("sort_order")
    .eq("product_id", productId)
    .order("sort_order", { ascending: true })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase
    .from("product_images")
    .update({ sort_order: (first?.sort_order ?? 10) - 10 })
    .eq("id", imageId);

  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

// Records an order Polly took herself — Instagram DM, a pop-up, in person.
// Prices are still recomputed from the products table rather than taken from
// the form, so a typo can't silently create an order whose lines don't add up
// to its total.
export async function createManualOrder(
  cart: CartInput[],
  shipping: ShippingInput,
  method: PaymentMethod,
  markPaid: boolean
): Promise<ActionResult & { orderNumber?: string }> {
  await requireOwner();

  const ship = trimShipping(shipping);
  const invalid = validateShipping(ship);
  if (invalid) return { ok: false, error: invalid };

  const [products, settings] = await Promise.all([
    getAllProductsForOwner(), // includes hidden pieces — she may sell those in person
    getSiteSettings(),
  ]);

  const priced = priceOrder(cart, products, settings);
  if (!priced.ok) return { ok: false, error: priced.error };
  const { lines, subtotal_cents, shipping_cents, total_cents } = priced.order;

  const supabase = await getSupabaseAuthClient();
  const reservation = stockPayload(lines);

  // Same reservation as public checkout — an order Polly takes at a pop-up
  // has to reduce stock too, or the website will keep selling what's gone.
  const { error: reserveErr } = await supabase.rpc("reserve_stock", { items: reservation });
  if (reserveErr) {
    return { ok: false, error: stockErrorMessage(reserveErr.message, products) };
  }
  const release = async () => {
    await supabase.rpc("release_stock", { items: reservation });
  };

  for (let attempt = 0; attempt < 3; attempt++) {
    const orderId = crypto.randomUUID();
    const orderNumber = newOrderNumber();
    const paid = markPaid && isManuallyPaid(method);

    const { error: orderErr } = await supabase.from("orders").insert({
      id: orderId,
      order_number: orderNumber,
      customer_name: ship.name,
      customer_email: ship.email || null,
      customer_phone: ship.phone || null,
      customer_instagram: ship.instagram || null,
      address1: ship.addr1,
      address2: ship.addr2 || null,
      city: ship.city,
      state: ship.state,
      zip: ship.zip,
      country: ship.country,
      notes: ship.notes || null,
      subtotal_cents,
      shipping_cents,
      total_cents,
      payment_method: method,
      payment_status: paid ? "paid" : "pending",
      fulfillment_status: "new",
      paid_at: paid ? new Date().toISOString() : null,
    });

    if (orderErr) {
      if (orderErr.code === "23505" && attempt < 2) continue;
      await release();
      return { ok: false, error: orderErr.message };
    }

    const { error: itemsErr } = await supabase
      .from("order_items")
      .insert(lines.map((l) => ({ ...l, order_id: orderId })));

    if (itemsErr) return { ok: false, error: itemsErr.message };

    // Customer still gets a confirmation for an order Polly took by hand.
    // She doesn't get the "new order" alert — she's the one entering it.
    const emailOutcome = await sendNewOrderEmails({
      orderNumber,
      customerName: ship.name,
      customerEmail: ship.email,
      items: lines.map((l) => ({
        name: l.product_name,
        qty: l.quantity,
        lineTotalCents: l.line_total_cents,
        note: l.customization,
        color: l.color,
      })),
      subtotalCents: subtotal_cents,
      shippingCents: shipping_cents,
      totalCents: total_cents,
      address: formatAddress({
        name: ship.name,
        address1: ship.addr1,
        address2: ship.addr2,
        city: ship.city,
        state: ship.state,
        zip: ship.zip,
      }),
      paymentMethod: method,
      venmoHandle: settings.venmoHandle,
      brand: settings.brand,
      // Her wording, edited at /admin/content.
      copy: settings.emails.confirmation,
      signoff: settings.emails.signoff,
      // Replies reach her, not the send-only from-address.
      contactEmail: settings.contact.email,
      notifyOwner: false,
    });

    // Record whether the receipt actually went out. Wrapped and ignored on
    // failure: this is a note for Polly, and it must never be the reason a
    // saved order reports an error.
    if (emailOutcome) {
      await supabase
        .from("orders")
        .update({ confirmation_email: emailOutcome })
        .eq("id", orderId)
        .then(undefined, () => {});
    }

    revalidatePath("/admin/orders");
    revalidatePath("/admin/products");
    revalidatePath("/");
    return { ok: true, orderNumber };
  }

  await release();
  return { ok: false, error: "Couldn't create the order. Please try again." };
}

// ── site settings ───────────────────────────────────────────

export async function saveSettings(next: SiteSettingsData): Promise<ActionResult> {
  await requireOwner();
  const supabase = await getSupabaseAuthClient();

  if (!next.brand?.trim()) return { ok: false, error: "The shop name can't be empty." };
  if (!Number.isFinite(next.freeShipOver) || next.freeShipOver < 0)
    return { ok: false, error: "Free shipping threshold must be 0 or more." };
  if (!Number.isFinite(next.flatShip) || next.flatShip < 0)
    return { ok: false, error: "Flat shipping must be 0 or more." };
  if (!next.categories?.length) return { ok: false, error: "Keep at least one category." };

  const { error } = await supabase
    .from("site_settings")
    .update({ data: next, updated_at: new Date().toISOString() })
    .eq("id", 1);

  if (error) return { ok: false, error: error.message };
  refresh();
  return { ok: true };
}

// Shared by the hero and logo uploads: validate, store, hand back a public
// URL. The caller decides which setting to write it to, and the settings
// row is only persisted when she presses Save.
async function uploadSiteImage(
  folder: string,
  formData: FormData
): Promise<ActionResult & { url?: string }> {
  await requireOwner();
  const supabase = await getSupabaseAuthClient();

  const file = formData.get("photo");
  if (!(file instanceof File) || file.size === 0) {
    return { ok: false, error: "Choose an image to upload." };
  }
  if (!file.type.startsWith("image/")) {
    return { ok: false, error: "That file isn't an image." };
  }
  const unsupported = unsupportedImage(file);
  if (unsupported) return { ok: false, error: unsupported };
  if (file.size > 10 * 1024 * 1024) {
    return { ok: false, error: "That image is larger than 10MB. Try a smaller one." };
  }

  const ext = file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") || "jpg";
  const path = `${folder}/${crypto.randomUUID()}.${ext}`;

  const { error: upErr } = await supabase.storage
    .from(PHOTO_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false });
  if (upErr) return { ok: false, error: upErr.message };

  const { data: pub } = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path);
  return { ok: true, url: pub.publicUrl };
}

export async function uploadHeroPhoto(formData: FormData) {
  return uploadSiteImage("hero", formData);
}

// Her own photo, for the About page.
// The optional phone-shaped version of the hero collage.
export async function uploadHeroMobilePhoto(formData: FormData) {
  return uploadSiteImage("hero-mobile", formData);
}

export async function uploadAboutPhoto(formData: FormData) {
  return uploadSiteImage("about", formData);
}

export async function uploadLogo(formData: FormData) {
  return uploadSiteImage("logo", formData);
}

// Public Storage URLs look like:
//   https://<ref>.supabase.co/storage/v1/object/public/product-photos/<path>
// Returns the <path> part, or null if the URL isn't from our bucket (e.g.
// an older externally-hosted image), in which case there's nothing to delete.
function storagePathFromUrl(url: string): string | null {
  const marker = `/storage/v1/object/public/${PHOTO_BUCKET}/`;
  const at = url.indexOf(marker);
  if (at === -1) return null;
  return decodeURIComponent(url.slice(at + marker.length));
}

// ── contact messages ────────────────────────────────────────

export async function setMessageHandled(id: string, handled: boolean): Promise<ActionResult> {
  await requireOwner();
  const supabase = await getSupabaseAuthClient();
  const { error } = await supabase.from("messages").update({ handled }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/messages");
  return { ok: true };
}

export async function deleteMessage(id: string): Promise<ActionResult> {
  await requireOwner();
  const supabase = await getSupabaseAuthClient();
  const { error } = await supabase.from("messages").delete().eq("id", id);
  if (error) return { ok: false, error: error.message };
  revalidatePath("/admin/messages");
  return { ok: true };
}
