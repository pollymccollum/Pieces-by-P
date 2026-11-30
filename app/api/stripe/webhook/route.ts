import { NextResponse, type NextRequest } from "next/server";
import type Stripe from "stripe";
import { getStripe, isWebhookConfigured } from "@/lib/stripe";
import { getSupabaseServiceClient, isServiceRoleConfigured } from "@/lib/supabase/service";
import { getSiteSettings } from "@/lib/data";
import { alertOwnerOfOrphanPayment, formatAddress, sendNewOrderEmails } from "@/lib/email";

// Stripe calls this when a payment finishes. It's a public URL on the open
// internet, so the signature check below is the only thing separating a real
// Stripe callback from anyone who can POST JSON. Without a verified
// signature we never touch the database.
//
// Set up in the Stripe dashboard: Developers → Webhooks → Add endpoint,
//   URL:    https://<site>/api/stripe/webhook
//   Events: checkout.session.completed, checkout.session.expired,
//           checkout.session.async_payment_succeeded,
//           checkout.session.async_payment_failed
// then copy the signing secret into STRIPE_WEBHOOK_SECRET.

export async function POST(req: NextRequest) {
  const stripe = getStripe();
  if (!stripe || !isWebhookConfigured()) {
    // Nothing configured — say so plainly rather than pretending to succeed.
    return NextResponse.json({ error: "stripe not configured" }, { status: 503 });
  }
  if (!isServiceRoleConfigured()) {
    // Marking an order paid needs privileges the public key doesn't have.
    // 500 (not 200) so Stripe retries once this is configured.
    console.error("[stripe] SUPABASE_SERVICE_ROLE_KEY missing — cannot record payment");
    return NextResponse.json({ error: "server not configured" }, { status: 500 });
  }

  const signature = req.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json({ error: "missing signature" }, { status: 400 });
  }

  // Must be the raw body: any parsing or re-serialising changes the bytes and
  // the signature no longer matches.
  const raw = await req.text();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(raw, signature, process.env.STRIPE_WEBHOOK_SECRET!);
  } catch (err) {
    console.error("[stripe] signature verification failed:", err);
    return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  }

  // An abandoned checkout: the customer reached Stripe and never paid.
  // Its stock was reserved when the session was created, so hand it back —
  // otherwise a few abandoned carts quietly mark real pieces sold out — and
  // remove the order, which was never a real sale.
  //
  // async_payment_failed is the same situation arriving later: a bank
  // payment that was started at checkout and then bounced. abandonOrder
  // only acts on an order still pending, so a paid one is never touched.
  if (
    event.type === "checkout.session.expired" ||
    event.type === "checkout.session.async_payment_failed"
  ) {
    const session = event.data.object as Stripe.Checkout.Session;
    const orderId = session.metadata?.order_id;
    if (orderId && !(await abandonOrder(orderId))) {
      // A database error, not a decision. 500 so Stripe tries again.
      return NextResponse.json({ error: "cleanup failed" }, { status: 500 });
    }
    return NextResponse.json({ received: true });
  }

  // Two ways a payment arrives. Cards and other instant methods are already
  // paid when the checkout completes. A delayed method (a bank debit)
  // completes the checkout as unpaid, then sends async_payment_succeeded
  // when the money actually lands — sometimes days later. Both carry the
  // same Checkout Session, so both go through the one path below, including
  // its "only if still pending" guard against double-processing.
  if (
    event.type !== "checkout.session.completed" &&
    event.type !== "checkout.session.async_payment_succeeded"
  ) {
    // Acknowledge anything else so Stripe stops retrying it.
    return NextResponse.json({ received: true });
  }

  const session = event.data.object as Stripe.Checkout.Session;
  const orderId = session.metadata?.order_id;

  if (!orderId) {
    console.error("[stripe] completed session with no order_id metadata:", session.id);
    return NextResponse.json({ received: true });
  }

  // Belt and braces: only mark paid if Stripe says it actually is.
  if (session.payment_status !== "paid") {
    return NextResponse.json({ received: true });
  }

  const supabase = getSupabaseServiceClient();

  // Stripe retries webhooks, so this can arrive more than once. Filtering on
  // payment_status = 'pending' makes a repeat delivery a no-op instead of
  // sending the customer a second confirmation email.
  const { data: updated, error } = await supabase
    .from("orders")
    .update({
      payment_status: "paid",
      paid_at: new Date().toISOString(),
      stripe_session_id: session.id,
      updated_at: new Date().toISOString(),
    })
    .eq("id", orderId)
    .eq("payment_status", "pending")
    .select("id, order_number, customer_name, customer_email, address1, address2, city, state, zip, subtotal_cents, shipping_cents, total_cents")
    .maybeSingle();

  if (error) {
    // Return 500 so Stripe retries — a dropped payment update is worth retrying.
    console.error("[stripe] failed to mark order paid:", error.message);
    return NextResponse.json({ error: "update failed" }, { status: 500 });
  }

  if (!updated) {
    // No pending order matched. Usually that's a repeat delivery of a
    // payment already recorded — but it is also what a payment for a
    // DELETED order looks like, and that one means money was taken with
    // nothing to show for it. Tell the two apart before answering.
    const { data: existing, error: lookupErr } = await supabase
      .from("orders")
      .select("id, payment_status")
      .eq("id", orderId)
      .maybeSingle();

    if (lookupErr) {
      // Can't tell which case this is. 500 so Stripe tries again later.
      console.error("[stripe] could not check order after no-op update:", lookupErr.message);
      return NextResponse.json({ error: "lookup failed" }, { status: 500 });
    }

    if (existing) {
      if (existing.payment_status !== "paid") {
        console.warn(
          `[stripe] paid session ${session.id} for order ${orderId} whose status is ${existing.payment_status}`
        );
      }
      return NextResponse.json({ received: true, duplicate: true });
    }

    // Paid, and the order is gone. Retrying can't fix that, so answer 200,
    // but make sure a person hears about it.
    console.error(
      `[stripe] PAYMENT WITH NO ORDER: session ${session.id}, order ${orderId}, amount ${session.amount_total}`
    );
    try {
      const settings = await getSiteSettings();
      await alertOwnerOfOrphanPayment({
        brand: settings.brand,
        orderNumber: session.metadata?.order_number ?? null,
        amountCents: session.amount_total,
        customerEmail: session.customer_details?.email ?? session.customer_email ?? null,
        stripeSessionId: session.id,
        contactEmail: settings.contact.email,
      });
    } catch (err) {
      console.error("[stripe] could not send the no-order alert:", err);
    }
    return NextResponse.json({ received: true, orphan: true });
  }

  // Emails only now, not when the order was created: an abandoned checkout
  // should never produce a "thanks for your order" email.
  try {
    const [settings, itemsRes] = await Promise.all([
      getSiteSettings(),
      supabase
        .from("order_items")
        .select("product_name, quantity, line_total_cents, customization, color")
        .eq("order_id", orderId),
    ]);

    const emailOutcome = await sendNewOrderEmails({
      orderNumber: updated.order_number,
      customerName: updated.customer_name,
      customerEmail: updated.customer_email,
      items: (itemsRes.data ?? []).map((i) => ({
        name: i.product_name,
        qty: i.quantity,
        lineTotalCents: i.line_total_cents,
        note: i.customization,
        color: i.color,
      })),
      subtotalCents: updated.subtotal_cents,
      shippingCents: updated.shipping_cents,
      totalCents: updated.total_cents,
      address: formatAddress({
        name: updated.customer_name,
        address1: updated.address1,
        address2: updated.address2,
        city: updated.city,
        state: updated.state,
        zip: updated.zip,
      }),
      paymentMethod: "card",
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
      await supabase
        .from("orders")
        .update({ confirmation_email: emailOutcome })
        .eq("id", orderId)
        .then(undefined, () => {});
    }
  } catch (err) {
    // The payment is recorded; a failed email must not make Stripe retry and
    // risk double-processing. Log and move on.
    console.error("[stripe] order paid but emails failed:", err);
  }

  return NextResponse.json({ received: true });
}

// Clears away a checkout that will never be paid: removes the order and
// returns the stock it was holding. Polly never saw it — unpaid checkouts
// stay off her board — so nothing she's looking at changes.
//
// The delete carries the "still pending" condition itself, and the stock
// goes back only if a row was actually removed. So a payment landing at
// the same moment keeps both its order and its stock, a repeat delivery
// finds nothing and does nothing, and stock can never be returned twice.
//
// Returns false only on a database error, so the caller can ask Stripe to
// retry. Anything else (already paid, already gone) is a normal outcome.
async function abandonOrder(orderId: string): Promise<boolean> {
  try {
    const db = getSupabaseServiceClient();

    // Read the lines first: deleting the order removes them with it.
    const { data: items, error: itemsErr } = await db
      .from("order_items")
      .select("product_id, quantity")
      .eq("order_id", orderId);
    if (itemsErr) {
      console.error("[stripe] could not read abandoned order's items:", orderId, itemsErr.message);
      return false;
    }

    const { data: removed, error: delErr } = await db
      .from("orders")
      .delete()
      .eq("id", orderId)
      .eq("payment_status", "pending")
      .select("id");
    if (delErr) {
      console.error("[stripe] could not remove abandoned order:", orderId, delErr.message);
      return false;
    }
    if (!removed || removed.length === 0) return true; // paid, or already cleared

    const payload = (items ?? [])
      .filter((i) => i.product_id)
      .map((i) => ({ product_id: i.product_id, qty: i.quantity }));

    if (payload.length > 0) {
      const { error: stockErr } = await db.rpc("release_stock", { items: payload });
      if (stockErr) {
        // The order is already gone, so a retry would find nothing to do.
        // Say so loudly instead; the stock count needs a manual look.
        console.error("[stripe] abandoned order removed but stock not returned:", orderId, stockErr.message);
        return true;
      }
    }
    console.log(`[stripe] cleared abandoned order ${orderId}`);
    return true;
  } catch (err) {
    console.error("[stripe] could not clear abandoned order", orderId, err);
    return false;
  }
}
