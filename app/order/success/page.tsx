import Link from "next/link";
import { getSiteSettings } from "@/lib/data";
import { Badge } from "@/components/storefront/visuals";
import { ClearCartOnSuccess } from "@/components/storefront/ClearCartOnSuccess";
import { getStripe } from "@/lib/stripe";

// Neutral on purpose: the page itself says whether payment has arrived,
// and the tab title shouldn't claim more than the page does.
export const metadata = { title: "Thank you | Pieces by P" };

// Where Stripe sends the customer after checkout.
//
// It asks Stripe — not the database — what happened, because the webhook
// that records the payment may land a second either side of this redirect.
// Stripe already knows the answer when it sends the customer here:
//   paid       — a card (or other instant method) went through.
//   processing — a bank payment was started and will take days to clear.
//   unknown    — Stripe couldn't be asked, or the link didn't come from
//                Stripe. Says nothing about payment either way.
// Nothing here records or changes anything; the webhook does that.
type PaymentState = "paid" | "processing" | "unknown";

// Stripe is the only witness. The Stripe session id in the address is a
// long random secret only the paying customer is sent; without it the page
// says nothing about payment, and never looks anything up. So typing an
// order number into the address reveals nothing about whether it exists.
//
// `recent` says whether the checkout began within the last day. Only a
// recent order may ask "empty your cart?" — a thank-you link opened from
// history or a bookmark weeks later must never offer to clear a cart the
// customer has filled since.
const RECENT_MS = 24 * 60 * 60 * 1000;

async function paymentState(
  sessionId: string | null,
  orderNumber: string | null
): Promise<{ state: PaymentState; recent: boolean }> {
  const unknown = { state: "unknown" as const, recent: false };
  const stripe = getStripe();
  if (!stripe || !sessionId || !sessionId.startsWith("cs_")) return unknown;
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    // The session must belong to the order named in the address, or the
    // page can't vouch for anything.
    if (!orderNumber || session.metadata?.order_number !== orderNumber) return unknown;
    const recent = Date.now() - session.created * 1000 <= RECENT_MS;
    if (session.payment_status === "paid" || session.payment_status === "no_payment_required") {
      return { state: "paid", recent };
    }
    if (session.status === "complete") return { state: "processing", recent };
    return unknown;
  } catch (err) {
    console.error("[success] couldn't check the Stripe session:", err);
    return unknown;
  }
}
export default async function OrderSuccessPage({
  searchParams,
}: PageProps<"/order/success">) {
  const settings = await getSiteSettings();
  const params = await searchParams;
  const orderNumber = typeof params.order === "string" ? params.order : null;
  const sessionId = typeof params.session_id === "string" ? params.session_id : null;
  const { state, recent } = await paymentState(sessionId, orderNumber);

  return (
    <div className="pp-root">
      <div className="pp-announce">
        {state === "paid" ? "Payment received" : state === "processing" ? "Payment processing" : "Thank you"}
      </div>
      <div className="pp-confirm">
        {/* Takes this order's pieces out of the cart only once Stripe says
            the money has arrived, or asks, if this browser has no record of
            the order. A bank payment still on its way does NOT count: it can
            fail days later, and the customer would have lost their cart for
            an order that was cancelled. For those the cart is left alone and
            the customer is told not to order the pieces again.
            See ClearCartOnSuccess for the rules. */}
        <ClearCartOnSuccess
          orderNumber={orderNumber}
          confirmed={state === "paid"}
          processing={state === "processing"}
          recent={recent}
        />
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
          <Badge s={52} />
        </div>
        <p className="pp-eyebrow-c">
          <span className="pp-script">thank you</span>
        </p>
        <h2 className="pp-h2">
          {state === "paid" ? "Your order is confirmed" : "Your order is in"}
        </h2>
        <p className="pp-desc">
          {state === "paid" ? (
            <>
              {orderNumber ? (
                <>
                  Order <strong style={{ color: "var(--ink)" }}>{orderNumber}</strong> is paid and
                  in.{" "}
                </>
              ) : (
                <>Your payment went through. </>
              )}
              A receipt is on its way to your inbox. Each piece is handmade to order and ships
              in about a week.
            </>
          ) : state === "processing" ? (
            <>
              Your bank payment for order{" "}
              <strong style={{ color: "var(--ink)" }}>{orderNumber}</strong> is on its way. Bank
              payments can take a few business days to clear. We&apos;ll email you as soon as it
              does, and start making your pieces then.
            </>
          ) : (
            <>
              We&apos;re confirming your payment now. Your receipt will arrive by email as soon as
              it&apos;s through. Each piece is handmade to order and ships in about a week.
            </>
          )}
        </p>

        <div className="pp-block">
          <h4>What happens next</h4>
          <p style={{ margin: 0, lineHeight: 1.7 }}>
            {settings.contact.maker || "Polly"} starts making your pieces. You&apos;ll get another
            email the moment they&apos;re on their way.
          </p>
        </div>

        <Link className="pp-btn" href="/" style={{ textDecoration: "none" }}>
          Back to the shop
        </Link>
      </div>
    </div>
  );
}
