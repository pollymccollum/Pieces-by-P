"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { CartItem } from "@/lib/types";

const KEY = "pp-cart-v1";

// The cart, kept in the browser rather than in one page's memory.
//
// This became necessary the moment About and Contact turned into their own
// routes: the cart used to be plain component state, so a shopper who added
// three pieces, tapped "About", and came back would have found it empty.
// Silently losing a full cart is about the most expensive bug a small shop
// can have. It also survives a reload and a closed tab, which is a real
// behaviour on phones — people wander off mid-shop and come back later.
//
// Only ids, quantities and notes are stored. Names and prices are resolved
// live from the database on render, so a price change or a sold-out piece is
// always reflected, never served from a stale copy in someone's browser.
//
// localStorage is genuinely an external store, so useSyncExternalStore is the
// right tool: it keeps every component reading the same value, updates them
// all on a change, and renders nothing on the server.

const EMPTY: CartItem[] = [];

// getSnapshot must return the same reference while nothing has changed, or
// React re-renders forever. Parse only when the raw string actually differs.
let cachedRaw: string | null = null;
let cachedValue: CartItem[] = EMPTY;

function parse(raw: string | null): CartItem[] {
  if (!raw) return EMPTY;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY;

    // Anything hand-edited or left over from an older shape is dropped rather
    // than trusted — this value comes from the shopper's own machine.
    const clean = parsed.filter(
      (l): l is CartItem =>
        l &&
        typeof l.lineId === "string" &&
        typeof l.productId === "string" &&
        typeof l.qty === "number" &&
        l.qty > 0 &&
        typeof l.note === "string"
    );
    return clean.length ? clean : EMPTY;
  } catch {
    return EMPTY;
  }
}

function getSnapshot(): CartItem[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    // Private mode or blocked storage. An empty cart is the honest answer.
    return EMPTY;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedValue = parse(raw);
  }
  return cachedValue;
}

// The server has no cart, and the first client render must agree with it.
function getServerSnapshot(): CartItem[] {
  return EMPTY;
}

const listeners = new Set<() => void>();

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  // 'storage' only fires in OTHER tabs, so writes in this one notify directly.
  // Someone with the shop open twice shouldn't be able to check out a cart
  // they emptied in the other window.
  // Checkout records and "handled" notes count too: if another tab handles an
  // order, this tab's thank-you page must stop asking about it at once,
  // rather than offering a stale "Empty my cart" button. A null key means
  // storage was cleared wholesale.
  const onStorage = (e: StorageEvent) => {
    if (
      e.key === null ||
      e.key === KEY ||
      e.key.startsWith(CHECKOUT_PREFIX) ||
      e.key.startsWith(DONE_PREFIX)
    ) {
      cb();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

// What each card checkout contained, so the thank-you page can take off
// exactly what was paid for and nothing else.
//
// One record per order, stored under the order's own number. So two
// checkouts started in two tabs never overwrite each other, and the
// thank-you page for order X can only ever act on order X's record.
// Quantities are kept, not just lines: adding the same piece again tops up
// the existing line, so the line can hold more than was paid for.
//
// Records are removed once used, and any older than a day are swept away
// whenever a new one is written (a payment page lasts 30 minutes).
const CHECKOUT_PREFIX = "pp-checkout-v2:";
const CHECKOUT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// Records from the previous design, which weren't tied to an order and so
// can't be trusted to match one. Removed on sight.
const RETIRED_KEYS = ["pp-checkout-lines-v1"];
// A small note that this browser has finished with an order's thank-you page
// (pieces removed, or the customer answered the "empty your cart?" question),
// so reloading or revisiting it never asks or acts again. Kept for a month:
// they are tiny, and an old link is never asked about anyway (the thank-you
// page only asks about recent orders), so a month is ample.
const DONE_PREFIX = "pp-checkout-done-v2:";
const DONE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export type PaidLine = { lineId: string; qty: number };

function sweepCheckouts(storage: Storage): void {
  for (const key of RETIRED_KEYS) storage.removeItem(key);
  const now = Date.now();
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    const maxAge = key?.startsWith(CHECKOUT_PREFIX)
      ? CHECKOUT_MAX_AGE_MS
      : key?.startsWith(DONE_PREFIX)
        ? DONE_MAX_AGE_MS
        : null;
    if (!key || maxAge === null) continue;
    try {
      const at = (JSON.parse(storage.getItem(key) ?? "null") as { at?: unknown } | null)?.at;
      if (typeof at !== "number" || now - at > maxAge) storage.removeItem(key);
    } catch {
      storage.removeItem(key);
    }
  }
}

export function rememberCheckout(orderNumber: string, lines: PaidLine[]): void {
  try {
    const storage = window.localStorage;
    sweepCheckouts(storage);
    storage.setItem(CHECKOUT_PREFIX + orderNumber, JSON.stringify({ lines, at: Date.now() }));
  } catch {
    // Storage unavailable: the thank-you page simply won't touch the cart.
  }
}

// The record for this order, or null if there isn't a usable one. Reading
// doesn't remove it; forgetCheckout does, once it has been applied.
export function readCheckout(orderNumber: string): PaidLine[] | null {
  try {
    const raw = window.localStorage.getItem(CHECKOUT_PREFIX + orderNumber);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { lines?: unknown; at?: unknown };
    if (typeof parsed.at !== "number" || Date.now() - parsed.at > CHECKOUT_MAX_AGE_MS) return null;
    if (!Array.isArray(parsed.lines)) return null;
    const lines = parsed.lines.filter(
      (l): l is PaidLine =>
        !!l &&
        typeof (l as PaidLine).lineId === "string" &&
        Number.isInteger((l as PaidLine).qty) &&
        (l as PaidLine).qty > 0
    );
    return lines.length > 0 ? lines : null;
  } catch {
    return null;
  }
}

// Takes the paid quantities off the cart: a line paid in full disappears,
// a line topped up since keeps the extra, lines not in the order are left.
export function removePaid(cart: CartItem[], paid: PaidLine[]): CartItem[] {
  const paidQty = new Map(paid.map((p) => [p.lineId, p.qty]));
  return cart
    .map((line) => {
      const q = paidQty.get(line.lineId);
      return q === undefined ? line : { ...line, qty: line.qty - q };
    })
    .filter((line) => line.qty > 0);
}

// Returns whether the note was actually saved. Anything about to change the
// cart must check: without the note, a later visit couldn't tell the order
// was already handled.
export function markCheckoutDone(orderNumber: string): boolean {
  let saved = false;
  try {
    window.localStorage.setItem(DONE_PREFIX + orderNumber, JSON.stringify({ at: Date.now() }));
    saved = window.localStorage.getItem(DONE_PREFIX + orderNumber) !== null;
  } catch {
    saved = false;
  }
  listeners.forEach((l) => l());
  return saved;
}

export function isCheckoutDone(orderNumber: string): boolean {
  try {
    return window.localStorage.getItem(DONE_PREFIX + orderNumber) !== null;
  } catch {
    return false;
  }
}

// Runs `fn` while holding a lock on this order that every tab of the shop
// shares (the browser's Web Locks API). So when the thank-you page is open
// twice — the Stripe redirect plus a reload, or a duplicate tab — only one
// tab at a time can check the "handled" note and change the cart, and the
// other then sees the note and does nothing. localStorage alone can't do
// this: it has no "write only if still missing".
//
// `fn` must re-read everything it relies on (the note, the record, the cart)
// inside the lock, because another tab may have acted while this one waited.
//
// Browsers without Web Locks (very old ones) run `fn` straight away, which
// is how this behaved before; the re-checks in `fn` still catch most cases.
const LOCK_PREFIX = "pp-checkout-lock:";

export function withCheckoutLock(orderNumber: string, fn: () => void): void {
  let ran = false;
  const run = () => {
    if (ran) return;
    ran = true;
    fn();
  };
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks || typeof locks.request !== "function") {
    run();
    return;
  }
  try {
    locks.request(LOCK_PREFIX + orderNumber, run).catch(() => {
      // The lock was refused (some privacy modes do this). Fall back to the
      // unlocked behaviour, but never run twice.
      run();
    });
  } catch {
    run();
  }
}

// Where this browser stands with an order's thank-you page:
//   record — it holds what the order contained, not yet applied
//   done   — already handled here (applied, or the customer answered)
//   none   — no record and not handled: checked out somewhere else
// "server" during the first render, which must match the server's (nothing).
export type CheckoutStatus = "record" | "done" | "none" | "server";

export function useCheckoutStatus(orderNumber: string | null): CheckoutStatus {
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!orderNumber) return "none";
      // A handled note always wins: once an order is handled, nothing about
      // it — a leftover record included — can act or ask again.
      if (isCheckoutDone(orderNumber)) return "done";
      return readCheckout(orderNumber) ? "record" : "none";
    },
    () => "server"
  );
}

export function forgetCheckout(orderNumber: string): void {
  try {
    window.localStorage.removeItem(CHECKOUT_PREFIX + orderNumber);
  } catch {
    // Nothing to do: it will be swept after a day.
  }
  listeners.forEach((l) => l());
}

function write(value: CartItem[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // Storage full or unavailable. The cart still works for this page view,
    // it just won't survive navigation — better than throwing mid-purchase.
  }
  listeners.forEach((l) => l());
}

export function useCart() {
  const cart = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const setCart = useCallback(
    (next: CartItem[] | ((prev: CartItem[]) => CartItem[])) => {
      const value = typeof next === "function" ? next(getSnapshot()) : next;
      write(value);
    },
    []
  );

  return { cart, setCart };
}

// Just the count, for the header on pages that don't load the product list.
export function useCartCount(): number {
  const { cart } = useCart();
  return cart.reduce((s, l) => s + l.qty, 0);
}
