import { NextResponse, type NextRequest } from "next/server";
import type Stripe from "stripe";
import { getStripe, isWebhookConfigured } from "@/lib/stripe";
import { getSupabaseServiceClient, isServiceRoleConfigured } from "@/lib/supabase/service";
import { getSiteSettings } from "@/lib/data";
import {
  alertOwnerOfOrphanPayment,
  formatAddress,
  sendBankPaymentFailedEmails,
  sendNewOrderEmails,
} from "@/lib/email";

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
  // Its stock goes back and the order — never a real sale — is removed, in
  // one all-or-nothing database step (settle_unpaid_checkout). If that step
  // fails, nothing changed, and the 500 makes Stripe deliver it again.
  if (event.type === "checkout.session.expired") {
    const session = event.data.object as Stripe.Checkout.Session;
    const orderId = session.metadata?.order_id;
    if (!orderId) return NextResponse.json({ received: true });

    const { error: settleErr } = await getSupabaseServiceClient().rpc("settle_unpaid_checkout", {
      p_order_id: orderId,
      p_outcome: "abandoned",
    });
    if (settleErr) {
      console.error("[stripe] could not clear expired checkout:", orderId, settleErr.message);
      return NextResponse.json({ error: "cleanup failed" }, { status: 500 });
    }
    return NextResponse.json({ received: true });
  }

  // A delayed bank payment that bounced. Unlike an abandoned checkout, the
  // customer believes they ordered — so the order is KEPT, marked failed,
  // its stock returned in the same step, and both the customer and Polly
  // are emailed. Only possible if a delayed payment method is switched on.
  if (event.type === "checkout.session.async_payment_failed") {
    const session = event.data.object as Stripe.Checkout.Session;
    const orderId = session.metadata?.order_id;
    if (!orderId) return NextResponse.json({ received: true });

    const db = getSupabaseServiceClient();
    const { data: outcome, error: settleErr } = await db.rpc("settle_unpaid_checkout", {
      p_order_id: orderId,
      p_outcome: "failed",
    });
    if (settleErr) {
      console.error("[stripe] could not record failed bank payment:", orderId, settleErr.message);
      return NextResponse.json({ error: "update failed" }, { status: 500 });
    }

    // Email only on the delivery that actually made the change, so a
    // repeat from Stripe can't send the customer a second message.
    if (outcome === "failed") {
      try {
        const [settings, orderRes] = await Promise.all([
          getSiteSettings(),
          db
            .from("orders")
            .select("order_number, customer_name, customer_email, total_cents")
            .eq("id", orderId)
            .maybeSingle(),
        ]);
        const o = orderRes.data;
        if (o) {
          await sendBankPaymentFailedEmails({
            brand: settings.brand,
            customerName: o.customer_name,
            customerEmail: o.customer_email,
            orderNumber: o.order_number,
            totalCents: o.total_cents,
            contactEmail: settings.contact.email,
          });
        }
      } catch (err) {
        // The failure is recorded on the order; she sees it on her board.
        console.error("[stripe] bank payment failed but emails didn't send:", err);
      }
    } else if (outcome === "not_pending") {
      console.warn(`[stripe] async_payment_failed for order ${orderId} that is already paid`);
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

  const supabase = getSupabaseServiceClient();

  // Only mark paid if Stripe says it actually is. A checkout that finished
  // with a delayed bank payment arrives here unpaid: the customer is done,
  // the money is on its way. Mark it 'processing' so it appears on Polly's
  // board ("don't ship yet") instead of staying hidden as an open checkout;
  // async_payment_succeeded then marks it paid through the path below.
  if (session.payment_status !== "paid") {
    if (event.type === "checkout.session.completed") {
      const { error: procErr } = await supabase
        .from("orders")
        .update({
          checkout_state: "processing",
          stripe_session_id: session.id,
          updated_at: new Date().toISOString(),
        })
        .eq("id", orderId)
        .eq("payment_status", "pending")
        .or("checkout_state.is.null,checkout_state.eq.open");
      if (procErr) {
        console.error("[stripe] could not mark bank payment processing:", orderId, procErr.message);
        return NextResponse.json({ error: "update failed" }, { status: 500 });
      }
    }
    return NextResponse.json({ received: true });
  }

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
