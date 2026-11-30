"use server";

import { getSupabaseServiceClient, isServiceRoleConfigured } from "@/lib/supabase/service";
import { getProducts, getSiteSettings } from "@/lib/data";
import { formatAddress, sendNewOrderEmails } from "@/lib/email";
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
import { isRateLimited, RATE_LIMIT_MESSAGE } from "@/lib/rate-limit";
import { venmoIsOffered } from "@/lib/types";

export type PlacedOrder = {
  orderNumber: string;
  totalCents: number;
  subtotalCents: number;
  shippingCents: number;
  venmoHandle: string;
};

export type PlaceOrderResult =
  | { ok: true; order: PlacedOrder }
  | { ok: false; error: string };

// Public — no auth. Anyone checking out calls this.
//
// Two things make that safe:
//   1. Prices are recomputed from the database (see priceOrder). The browser
//      only ever sends product ids, quantities, and notes.
//   2. The order is written here, on the server, with the service-role key.
//      The public key has no INSERT on orders or order_items at all (see
//      supabase/lock-public-inserts.sql), so it can't be used to plant an
//      order — or one already marked paid — straight into the database.
//
// The row id is generated here so the order and its items can be linked
// without a round trip.
export async function placeVenmoOrder(
  cart: CartInput[],
  shipping: ShippingInput
): Promise<PlaceOrderResult> {
  const ship = trimShipping(shipping);
  const invalid = validateShipping(ship);
  if (invalid) return { ok: false, error: invalid };

  if (await isRateLimited("orders", ship.email)) {
    return { ok: false, error: RATE_LIMIT_MESSAGE };
  }

  const [products, settings] = await Promise.all([getProducts(), getSiteSettings()]);

  // Checked here as well as hidden in checkout: a page left open from before
  // she switched Venmo off could still send this request.
  if (!venmoIsOffered(settings)) {
    return { ok: false, error: "Venmo isn't available right now. Please pay by card." };
  }

  const priced = priceOrder(cart, products, settings);
  if (!priced.ok) return { ok: false, error: priced.error };
  const { lines, subtotal_cents, shipping_cents, total_cents } = priced.order;

  const reservation = stockPayload(lines);

  // Every write here goes through the service-role client. The stock
  // functions are SECURITY DEFINER and deliberately NOT executable by anon,
  // or any visitor could call them directly and mark the shop sold out.
  if (!isServiceRoleConfigured()) {
    console.error('[order] SUPABASE_SERVICE_ROLE_KEY missing — cannot reserve stock');
    return { ok: false, error: "We couldn't complete that just now. Please try again shortly." };
  }
  const db = getSupabaseServiceClient();

  // Reserve stock BEFORE creating the order, so a piece can't be sold twice.
  // This is one atomic statement per line inside the database — the check and
  // the decrement can't be interleaved by another shopper.
  const { error: reserveErr } = await db.rpc("reserve_stock", { items: reservation });
  if (reserveErr) {
    return { ok: false, error: stockErrorMessage(reserveErr.message, products) };
  }

  // From here on, any failure must hand the stock back.
  const release = async () => {
    await db.rpc("release_stock", { items: reservation });
  };

  // order_number is unique; retry a couple of times on the rare collision.
  for (let attempt = 0; attempt < 3; attempt++) {
    const orderId = crypto.randomUUID();
    const orderNumber = newOrderNumber();

    const { error: orderErr } = await db.from("orders").insert({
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
      payment_method: "venmo",
      payment_status: "pending", // Polly confirms once the Venmo lands
      fulfillment_status: "new",
    });

    if (orderErr) {
      // 23505 = unique violation, i.e. the order number was taken.
      if (orderErr.code === "23505" && attempt < 2) continue;
      await release();
      return { ok: false, error: "Something went wrong saving your order. Please try again." };
    }

    const { error: itemsErr } = await db.from("order_items").insert(
      lines.map((l) => ({ ...l, order_id: orderId }))
    );

    if (itemsErr) {
      // Deliberately NOT releasing stock here: the order row exists and Polly
      // will see it, so the pieces really are committed. Handing them back
      // would risk selling the same piece again.
      // The order exists but has no lines — better that Polly sees an order
      // she can ask about than that the customer thinks nothing happened.
      return {
        ok: false,
        error: `Your order saved as ${orderNumber}, but the item list didn't. Please email us with that number.`,
      };
    }

    // Confirmation to the customer, alert to Polly. Deliberately awaited so
    // serverless doesn't kill the request before they go out, but wrapped so
    // a mail failure can never turn a saved order into an error.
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
      paymentMethod: "venmo",
      venmoHandle: settings.venmoHandle,
      brand: settings.brand,
      // Her wording, edited at /admin/content.
      copy: settings.emails.confirmation,
      signoff: settings.emails.signoff,
      // Replies reach her, not the send-only from-address.
      contactEmail: settings.contact.email,
      // She's already told us whether she wants telling.
      notifyOwner: settings.emails.notifyOnOrder,
    });

    // Record whether the receipt actually went out. Wrapped and ignored on
    // failure: this is a note for Polly, and it must never be the reason a
    // saved order reports an error.
    if (emailOutcome) {
      await db
        .from("orders")
        .update({ confirmation_email: emailOutcome })
        .eq("id", orderId)
        .then(undefined, () => {});
    }

    return {
      ok: true,
      order: {
        orderNumber,
        totalCents: total_cents,
        subtotalCents: subtotal_cents,
        shippingCents: shipping_cents,
        venmoHandle: settings.venmoHandle,
      },
    };
  }

  await release();
  return { ok: false, error: "Couldn't create your order. Please try again." };
}
