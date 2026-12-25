"use server";

import { getSupabaseServiceClient, isServiceRoleConfigured } from "@/lib/supabase/service";
import { getProducts, getSiteSettings } from "@/lib/data";
import { getStripe, isStripeConfigured } from "@/lib/stripe";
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

export type CardCheckoutResult =
  | { ok: true; url: string; orderNumber: string }
  | { ok: false; error: string };

// Starts a card payment.
//
// Order of operations matters:
//   1. Reprice from the database (never trust the browser)
//   2. Reserve stock — so the piece can't be sold twice while they're on
//      Stripe's payment page
//   3. Save the order as PENDING, with its own id
//   4. Create a Stripe Checkout Session carrying that id in metadata
//   5. Return the URL; the browser redirects to Stripe's hosted page
//
// The webhook later flips the order to paid and sends the emails. The order
// is created up front so the webhook has something to mark paid, but it
// stays off Polly's board until then (getOrdersForOwner, in lib/data.ts),
// and if the checkout expires unpaid the webhook deletes it and returns
// its stock. The admin also won't delete one while its session could still
// take payment (deleteOrder, in app/admin/actions.ts).
export async function startCardCheckout(
  cart: CartInput[],
  shipping: ShippingInput
): Promise<CardCheckoutResult> {
  const stripe = getStripe();
  if (!stripe || !isStripeConfigured()) {
    return { ok: false, error: "Card payments aren't switched on yet." };
  }

  const ship = trimShipping(shipping);
  const invalid = validateShipping(ship);
  if (invalid) return { ok: false, error: invalid };

  if (await isRateLimited("orders", ship.email)) {
    return { ok: false, error: RATE_LIMIT_MESSAGE };
  }

  const [products, settings] = await Promise.all([getProducts(), getSiteSettings()]);

  const priced = priceOrder(cart, products, settings);
  if (!priced.ok) return { ok: false, error: priced.error };
  const { lines, subtotal_cents, shipping_cents, total_cents } = priced.order;

  const reservation = stockPayload(lines);

  // Every write here goes through the service-role client, which never
  // leaves the server. The stock functions are SECURITY DEFINER and not
  // executable by anon, and the public key has no INSERT on orders or
  // order_items (see supabase/lock-public-inserts.sql), so nobody holding
  // that key can create an order, let alone one already marked paid.
  if (!isServiceRoleConfigured()) {
    console.error('[order] SUPABASE_SERVICE_ROLE_KEY missing — cannot reserve stock');
    return { ok: false, error: "We couldn't complete that just now. Please try again shortly." };
  }
  const db = getSupabaseServiceClient();

  const { error: reserveErr } = await db.rpc("reserve_stock", { items: reservation });
  if (reserveErr) {
    return { ok: false, error: stockErrorMessage(reserveErr.message, products) };
  }
  const release = async () => {
    await db.rpc("release_stock", { items: reservation });
  };

  const orderId = crypto.randomUUID();
  let orderNumber = newOrderNumber();

  for (let attempt = 0; attempt < 3; attempt++) {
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
      payment_method: "card",
      payment_status: "pending", // the webhook makes it 'paid'
      fulfillment_status: "new",
      // Marks this as a website checkout from the very first moment, so
      // it's hidden from Polly's board even if the Stripe call below is
      // slow or never returns. See getOrdersForOwner in lib/data.ts.
      checkout_state: "open",
    });

    if (!orderErr) break;
    if (orderErr.code === "23505" && attempt < 2) {
      orderNumber = newOrderNumber();
      continue;
    }
    await release();
    return { ok: false, error: "Something went wrong saving your order. Please try again." };
  }

  // From here the order row and its items exist. If the payment page can't
  // be opened, nobody will ever pay for it: hand the stock back and remove
  // the order in one all-or-nothing step. If even that fails, the order
  // stays hidden as 'open', then shows on her board as stuck after two
  // hours with its stock still held, where deleting it returns the stock
  // exactly once.
  const discard = async () => {
    const { error: settleErr } = await db.rpc("settle_unpaid_checkout", {
      p_order_id: orderId,
      p_outcome: "abandoned",
    });
    if (settleErr) console.error("[order] couldn't clear failed card order:", orderId, settleErr.message);
  };

  const { error: itemsErr } = await db
    .from("order_items")
    .insert(lines.map((l) => ({ ...l, order_id: orderId })));
  if (itemsErr) {
    // The items didn't save, so the database can't work out what to give
    // back — return the reservation directly, then remove the empty order.
    await release();
    const { error: delErr } = await db.from("orders").delete().eq("id", orderId);
    if (delErr) console.error("[order] couldn't remove empty card order:", orderId, delErr.message);
    return { ok: false, error: "Something went wrong saving your order. Please try again." };
  }

  const site = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(/\/$/, "");

  try {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      // Stripe emails its own receipt to this address too.
      customer_email: ship.email || undefined,
      line_items: [
        ...lines.map((l) => ({
          quantity: l.quantity,
          price_data: {
            currency: "usd",
            unit_amount: l.unit_price_cents,
            product_data: {
              name: l.product_name,
              ...(l.customization ? { description: `Make it yours: ${l.customization}` } : {}),
            },
          },
        })),
        // Shipping as a line item keeps the Stripe total identical to ours.
        ...(shipping_cents > 0
          ? [
              {
                quantity: 1,
                price_data: {
                  currency: "usd",
                  unit_amount: shipping_cents,
                  product_data: { name: "Shipping" },
                },
              },
            ]
          : []),
      ],
      // The webhook reads these to find the order it belongs to.
      metadata: { order_id: orderId, order_number: orderNumber },
      payment_intent_data: {
        metadata: { order_id: orderId, order_number: orderNumber },
      },
      // Stock is reserved the moment this session is created. Expiring it
      // after 30 minutes (Stripe's minimum) means an abandoned checkout
      // returns the pieces quickly instead of holding them for a day.
      // checkout.session.expired is what releases them — see the webhook.
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
      // Stripe fills in {CHECKOUT_SESSION_ID} itself. The success page uses
      // it to ask Stripe whether the money has actually arrived.
      success_url: `${site}/order/success?order=${encodeURIComponent(orderNumber)}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${site}/order/cancelled?order=${encodeURIComponent(orderNumber)}`,
    });

    if (!session.url) {
      await discard();
      return { ok: false, error: "Couldn't start the payment. Please try again." };
    }

    // Recorded now rather than only once it's paid, so the order can be
    // matched to its Stripe checkout. Nothing depends on it succeeding.
    const { error: linkErr } = await db
      .from("orders")
      .update({ stripe_session_id: session.id })
      .eq("id", orderId);
    if (linkErr) console.error("[stripe] couldn't record session on order:", orderId, linkErr.message);

    // The order number goes back to the browser so checkout can remember
    // which pieces belong to this order (see rememberCheckout).
    return { ok: true, url: session.url, orderNumber };
  } catch (err) {
    // Stripe refused the session. Hand the stock back so the pieces stay
    // sellable, and remove the order: no payment page exists for it, so
    // nobody can ever pay it.
    await discard();
    console.error("[stripe] session create failed:", err);
    return { ok: false, error: "Couldn't reach the payment page. Please try again." };
  }
}
