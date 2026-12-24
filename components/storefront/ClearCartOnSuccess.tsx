"use client";

import { useEffect } from "react";
import { useCart } from "./useCart";

// Empties the cart once a card payment has gone through.
//
// The Venmo path clears the cart itself, because it never leaves the site.
// A card payment does — the customer pays on Stripe's page and comes back
// here — so without this they returned to a full cart and badge, and could
// pay for the same pieces again. Renders nothing.
//
// Safe even though anyone can open this page by hand: the worst it can do
// is empty that visitor's own cart.
export function ClearCartOnSuccess() {
  const { setCart } = useCart();

  useEffect(() => {
    setCart([]);
    // Once, on arrival. setCart writes to storage; re-running it is pointless.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
