"use client";

import { useEffect } from "react";
import { takeCheckoutLines, useCart } from "./useCart";

// After a card payment, takes what was paid for out of the cart.
//
// Exactly what was paid for: checkout remembers each cart line it sent to
// Stripe and the quantity on it (rememberCheckoutLines), and only that
// quantity comes off. If one more of the same piece was added in another
// tab meanwhile, it stays in the cart.
//
// If nothing was remembered — the payment started before this existed, or
// in a different browser — the cart is left alone, unless the page has
// confirmed the order is paid (clearAllIfNothingRemembered). Then the whole
// cart is cleared, as it was before, so the customer can't pay twice.
// Renders nothing.
export function ClearCartOnSuccess({
  clearAllIfNothingRemembered = false,
}: {
  clearAllIfNothingRemembered?: boolean;
}) {
  const { setCart } = useCart();

  useEffect(() => {
    const paid = takeCheckoutLines();

    if (paid.length === 0) {
      if (clearAllIfNothingRemembered) setCart([]);
      return;
    }

    const paidQty = new Map(paid.map((p) => [p.lineId, p.qty]));
    setCart((prev) =>
      prev
        .map((line) => {
          const q = paidQty.get(line.lineId);
          return q === undefined ? line : { ...line, qty: line.qty - q };
        })
        .filter((line) => line.qty > 0)
    );
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
