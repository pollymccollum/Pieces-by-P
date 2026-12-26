import "server-only";
import { getSupabaseServiceClient, isServiceRoleConfigured } from "@/lib/supabase/service";

// Light abuse protection for the two things any visitor can create: orders
// and contact messages. Both are unauthenticated by necessity.
//
// Deliberately generous. No real customer places six orders in ten minutes,
// but a launch-day rush must never be turned away, so the limits sit well
// above plausible human behaviour.
//
// FAILS OPEN. If the check itself errors — database blip, missing key — the
// request is allowed through. Losing a real sale is far worse than letting
// spam past, and this is a nuisance guard, not a security control.

const WINDOW_MINUTES = 10;
const MAX_PER_EMAIL = 5;

// The per-email limit above caps one address. It caps nothing in aggregate,
// because whoever is abusing the form simply types a different address each
// time — and each of those sends real mail, from her verified domain, to
// somebody who never asked for it. Two things follow from that:
//
//   Messages can be capped outright. Nobody loses anything real if the
//   contact form turns someone away for an hour.
//
//   Orders cannot. Refusing an order to protect an email quota would trade a
//   sale for a nuisance, which is the wrong way round. So the order is always
//   saved and Polly is always told; it is the customer-facing confirmation
//   that gets skipped once the hour looks abusive, and add-email-status.sql
//   records that it was skipped so it isn't lost silently.
const HOUR_MINUTES = 60;
const DAY_MINUTES = 24 * 60;
const MAX_MESSAGES_PER_HOUR = 30;
// Thirty an hour, sustained, is 720 messages and up to 1,440 emails a day,
// several times Brevo's 300. So the form's emails get a daily budget of 120
// (what 60 messages sending two each would use), split so the sender's reply
// runs out first and Polly's alert lasts longest:
//
//   Replies to the sender stop after 30 messages in a day. They're a
//   courtesy; the sender already saw "message sent" on screen.
//   Polly's alerts keep going until 90, and the 90th tells her the rest of
//   today's messages are in the admin only. A flood can stop her alerts, but
//   she's always told when they stop.
//
// Past both caps, messages are still saved (so a bot can't close the form for
// a whole day), and Polly sees them in the admin.
const MAX_CONTACT_REPLIES_PER_DAY = 30;
const MAX_OWNER_ALERTS_PER_DAY = 90;
const MAX_ORDER_EMAILS_PER_HOUR = 60;

type Table = "orders" | "messages";

// One inbox, one key. Mail providers ignore case and anything after "+", and
// Gmail ignores dots, so victim+1@gmail.com and v.ictim@gmail.com reach the
// same person and must count as the same address. A trailing dot on the
// domain ("gmail.com.") is valid DNS and reaches the same inbox too.
export function inboxKey(email: string): string {
  const address = (email ?? "").trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at < 1) return address;
  let local = address.slice(0, at).split("+")[0];
  const domain = address.slice(at + 1).replace(/\.+$/, "");
  if (domain === "gmail.com" || domain === "googlemail.com") local = local.replace(/\./g, "");
  return `${local}@${domain === "googlemail.com" ? "gmail.com" : domain}`;
}

async function countSince(table: Table, minutes: number): Promise<number | null> {
  if (!isServiceRoleConfigured()) return null;
  try {
    const since = new Date(Date.now() - minutes * 60 * 1000).toISOString();
    const { count, error } = await getSupabaseServiceClient()
      .from(table)
      .select("id", { count: "exact", head: true })
      .gte("created_at", since);
    if (error) return null; // fail open
    return count ?? 0;
  } catch {
    return null; // fail open
  }
}

// Per inbox, not per spelling: victim+1@, victim+2@ and V.ictim@ all count
// against the same five. Matched in code with inboxKey rather than with a
// database pattern, so nothing typed into the address ("%", "_", "*") can
// act as a wildcard and match other people's rows. Ten minutes of rows is
// small, and a burst bigger than the 1,000 read here is already stopped by
// the site-wide limits.
export async function isRateLimited(table: Table, email: string): Promise<boolean> {
  const key = inboxKey(email);
  if (!key || !isServiceRoleConfigured()) return false;
  try {
    const column = table === "orders" ? "customer_email" : "email";
    const since = new Date(Date.now() - WINDOW_MINUTES * 60 * 1000).toISOString();
    const { data, error } = await getSupabaseServiceClient()
      .from(table)
      .select(column)
      .gte("created_at", since)
      .limit(1000);
    if (error || !data) return false; // fail open
    const rows = data as unknown as Record<string, unknown>[];
    const count = rows.filter((row) => inboxKey(String(row[column] ?? "")) === key).length;
    return count >= MAX_PER_EMAIL;
  } catch {
    return false; // fail open
  }
}

// Site-wide ceiling for the contact form. Thirty messages an hour is roughly
// one every two minutes, sustained — far past anything a handmade shop sees.
// Only an hour, so the worst a flood can do is close the form for an hour.
export async function isContactFormBusy(): Promise<boolean> {
  const count = await countSince("messages", HOUR_MINUTES);
  if (count === null) return false;
  return count >= MAX_MESSAGES_PER_HOUR;
}

export type ContactEmailBudget = {
  // The sender's "got your message" reply is still within today's budget.
  reply: boolean;
  // Polly's new-message alert is still within today's budget.
  ownerAlert: boolean;
  // This is today's last alert, so it should say the rest are admin-only.
  lastOwnerAlert: boolean;
};

// What the day's contact-form email budget still allows (see the caps at the
// top), so the form can never spend the Brevo allowance that order
// confirmations depend on. Call before saving, so the count is of messages
// already received. Fails open, like the other limits: a database blip
// shouldn't silence a real message.
export async function contactEmailBudget(): Promise<ContactEmailBudget> {
  const count = await countSince("messages", DAY_MINUTES);
  if (count === null) return { reply: true, ownerAlert: true, lastOwnerAlert: false };
  return {
    reply: count < MAX_CONTACT_REPLIES_PER_DAY,
    ownerAlert: count < MAX_OWNER_ALERTS_PER_DAY,
    lastOwnerAlert: count === MAX_OWNER_ALERTS_PER_DAY - 1,
  };
}

// Whether this address should get the automatic "got your message" reply:
// only if this inbox hasn't written in the last day. A real sender learns it
// arrived, and nobody can point the form at someone else's inbox and fill it.
// Call BEFORE saving the message, so it doesn't count against itself. Two
// submits at the very same instant can both pass and get a reply each; that
// takes a true race and costs one extra email, so it's accepted.
// Fails closed (no reply) if the check errors; the message is still saved.
export async function shouldSendContactReply(email: string): Promise<boolean> {
  const key = inboxKey(email);
  if (!key || !isServiceRoleConfigured()) return false;
  try {
    const since = new Date(Date.now() - DAY_MINUTES * 60 * 1000).toISOString();
    const { data, error } = await getSupabaseServiceClient()
      .from("messages")
      .select("email")
      .gte("created_at", since)
      .limit(2000);
    if (error || !data) return false;
    return !data.some((row) => inboxKey(String(row.email ?? "")) === key);
  } catch {
    return false;
  }
}

// Whether a customer-facing order confirmation should still be sent.
//
// Never blocks the order itself — only the email, and only once the hour has
// gone far past what a real shop produces. A genuine launch-day rush of sixty
// orders in an hour would be extraordinary, and even then the orders are all
// saved and visible; only the automatic receipts pause.
export async function orderEmailBudgetSpent(): Promise<boolean> {
  const count = await countSince("orders", HOUR_MINUTES);
  if (count === null) return false;
  return count > MAX_ORDER_EMAILS_PER_HOUR;
}

export const RATE_LIMIT_MESSAGE =
  "That's a lot of submissions in a short time. Please wait a few minutes and try again.";

export const BUSY_MESSAGE =
  "We're getting an unusual number of messages right now. Please try again in a little while, or reach out on Instagram.";
