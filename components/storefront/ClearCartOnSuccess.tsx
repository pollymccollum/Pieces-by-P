"use client";

import { useEffect } from "react";
import { takeCheckoutLines, useCart } from "./useCart";

// After a card payment, removes the pieces that were paid for from the cart.
//
// Only those pieces: checkout remembers exactly which cart lines it sent to
// Stripe (rememberCheckoutLines), and those are the only ones taken out
// here. Anything added since, in another tab say, stays put. If nothing was
// remembered — a different browser, or someone opening this page by hand —
// the cart is left alone. Renders nothing.
export function ClearCartOnSuccess() {
  const { setCart } = useCart();

  useEffect(() => {
    const paid = takeCheckoutLines();
    if (paid.length === 0) return;
    setCart((prev) => prev.filter((line) => !paid.includes(line.lineId)));
    // Once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
