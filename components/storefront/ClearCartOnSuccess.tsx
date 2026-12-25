"use client";

import { useEffect } from "react";
import {
  forgetCheckout,
  isCheckoutDone,
  markCheckoutDone,
  readCheckout,
  removePaid,
  useCart,
  useCheckoutStatus,
  withCheckoutLock,
} from "./useCart";

// After a confirmed card payment, deals with the cart.
//
// The rules, so this can't surprise anyone:
//   - It acts only for the order named in the page's address, and only once
//     the server has confirmed that order with Stripe (`confirmed`).
//   - The "handled" note is written FIRST. If it can't be saved, nothing is
//     changed at all; and once it exists it always wins, so an order is never
//     acted on twice and the question below never appears after the pieces
//     have already come off.
//   - If this browser recorded what the order contained (rememberCheckout,
//     keyed by order number), exactly those quantities then come off. Pieces
//     added since, or belonging to a checkout in another tab, stay.
//   - If there's no record — the checkout was finished in a different
//     browser (say Instagram's, handing off to Safari) — it never empties
//     the cart by itself. For a recent order (`recent`, within a day) it
//     ASKS, so a customer who has paid isn't left looking at a full cart
//     and paying twice. An old link from history or a bookmark never asks.
//   - With the page open in several tabs, only one tab can handle the order:
//     the work runs under a per-order lock shared by all tabs, re-checks the
//     note inside it, and other tabs drop the question as soon as it's saved.
//   - With nothing in the cart there's nothing to ask, so the order is
//     simply noted as handled.
//   - Unconfirmed payment: nothing happens and any record is kept, so a
//     later visit can finish the job once Stripe confirms it.
//   - A bank payment still processing is unconfirmed: it can fail days later.
//     The cart is never changed for it. If the cart isn't empty, a note (with
//     no buttons) says the order is placed, so the customer doesn't pay for
//     the same pieces twice while the bank catches up.
export function ClearCartOnSuccess({
  orderNumber,
  confirmed,
  processing = false,
  recent,
}: {
  orderNumber: string | null;
  confirmed: boolean;
  processing?: boolean;
  recent: boolean;
}) {
  const { cart, setCart } = useCart();
  const status = useCheckoutStatus(orderNumber);
  const cartIsEmpty = cart.length === 0;

  useEffect(() => {
    if (!orderNumber || !confirmed) return;

    if (status === "record") {
      // Locked per order, and everything re-read inside the lock, so two tabs
      // can't both take the paid pieces off.
      withCheckoutLock(orderNumber, () => {
        if (isCheckoutDone(orderNumber)) return;
        const paid = readCheckout(orderNumber);
        if (!paid) return;
        // Note first; if it won't save, change nothing.
        if (!markCheckoutDone(orderNumber)) return;
        setCart((prev) => removePaid(prev, paid));
        forgetCheckout(orderNumber);
      });
      return;
    }

    if (status === "none" && cartIsEmpty) markCheckoutDone(orderNumber);
  }, [orderNumber, confirmed, status, cartIsEmpty, setCart]);

  // Bank payment on its way: tell, never touch. "server" is the first render,
  // before this browser's cart is known, so wait for the real status.
  if (orderNumber && !confirmed && processing && recent && status !== "server" && !cartIsEmpty) {
    return (
      <div className="pp-block" role="status" style={{ margin: "0 auto 18px", maxWidth: 560 }}>
        <h4>Your cart still has pieces in it</h4>
        <p style={{ margin: 0, lineHeight: 1.7 }}>
          Order {orderNumber} is placed and your bank payment is on its way, so there&apos;s no
          need to order the same pieces again. We&apos;ve left your cart as it is in case the
          payment doesn&apos;t go through.
        </p>
      </div>
    );
  }

  if (!orderNumber || !confirmed || !recent || status !== "none" || cartIsEmpty) return null;

  const answer = (empty: boolean) => {
    // Same rules as above. If another tab already handled this order (its
    // answer, or the record being applied), do nothing: emptying now could
    // throw away pieces added since. Otherwise note first, and only touch the
    // cart if the note saved.
    withCheckoutLock(orderNumber, () => {
      if (isCheckoutDone(orderNumber)) return;
      if (markCheckoutDone(orderNumber) && empty) setCart([]);
    });
  };

  return (
    <div className="pp-block" role="status" style={{ margin: "0 auto 18px", maxWidth: 560 }}>
      <h4>Your cart still has pieces in it</h4>
      <p style={{ margin: "0 0 14px", lineHeight: 1.7 }}>
        You&apos;ve paid for order {orderNumber}. If the pieces in your cart are the ones you
        just bought, empty it so they don&apos;t get ordered twice.
      </p>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <button className="pp-btn" onClick={() => answer(true)}>
          Empty my cart
        </button>
        <button className="pp-btn sage" onClick={() => answer(false)}>
          Keep them
        </button>
      </div>
    </div>
  );
}
