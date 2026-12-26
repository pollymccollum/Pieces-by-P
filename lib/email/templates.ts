import { money } from "@/lib/format";
import type { EmailCopy } from "@/lib/types";
import type { Mail } from "./client";

// Email clients strip <style> blocks and ignore most modern CSS, so
// everything here is inline and deliberately plain. Every message also
// carries a plain-text version — it's what spam filters look for, and what
// some watches and screen readers actually show.

const CREAM = "#FAF6EC";
const SURFACE = "#FFFDF7";
const INK = "#2B2A24";
const INK_SOFT = "#6E6A5C";
const SAGE_DEEP = "#6E7F49";
const HAIR = "#E7E0CD";

// The first word of a name someone typed, if it looks like a name, else
// "there". Order and contact emails go to whatever address was typed, so a
// "name" like "Claim-your-prize-at-evil.example" must never be printed in a
// greeting sent from her domain.
export function greetingName(name: string): string {
  const word = (name ?? "").normalize("NFC").trim().split(/\s+/)[0] ?? "";
  return /^\p{L}[\p{L}\p{M}'’-]{0,29}\.?$/u.test(word) ? word : "there";
}

export type OrderEmailData = {
  orderNumber: string;
  customerName: string;
  customerEmail: string | null;
  items: {
    name: string;
    qty: number;
    lineTotalCents: number;
    note: string | null;
    color: string | null;
  }[];
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  address: string[]; // pre-formatted lines
  paymentMethod: "card" | "venmo";
  venmoHandle: string;
  brand: string;
  // Her own wording for this email, from the site editor.
  copy: EmailCopy;
  signoff: string;
  // Where a reply should go. The from-address has no mailbox behind it.
  contactEmail?: string;
};

// `location` comes from site settings, so the owner moving town is an
// admin edit rather than a code change.
function shell(brand: string, heading: string, body: string, location = ""): string {
  return `<!doctype html>
<html><body style="margin:0;padding:0;background:${CREAM};">
  <div style="max-width:560px;margin:0 auto;padding:28px 20px;font-family:Helvetica,Arial,sans-serif;color:${INK};">
    <div style="text-align:center;padding-bottom:18px;">
      <div style="font-size:20px;letter-spacing:0.18em;text-transform:uppercase;color:${INK};">${esc(brand)}</div>
    </div>
    <div style="background:${SURFACE};border:1px solid ${HAIR};border-radius:14px;padding:26px 24px;">
      <h1 style="margin:0 0 14px;font-size:21px;font-weight:normal;color:${INK};">${esc(heading)}</h1>
      ${body}
    </div>
    <p style="text-align:center;font-size:11px;color:${INK_SOFT};margin-top:18px;line-height:1.6;">
      ${esc(brand)}${location ? ` — handmade to order in ${esc(location)}` : ""}
    </p>
  </div>
</body></html>`;
}

const NEWLINE = String.fromCharCode(10);

function esc(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Single quotes too. Every attribute in these templates uses double
    // quotes today, so this changes nothing — it stops the next template
    // from being one single-quoted attribute away from an injection point.
    .replace(/'/g, "&#39;");
}

// Owner-written wording arrives as plain text from a textarea. Blank lines
// become paragraphs and single newlines become breaks, so what she typed is
// what she gets — escaped first, because it lands inside HTML.
// Fills the two placeholders she can use anywhere in a subject, heading or
// message. Deliberately only two: one name, one order number. A larger
// vocabulary would be a syntax she has to remember and can get wrong, and a
// mistyped token would ship to a customer looking like a bug.
//
// An unknown token is left exactly as typed rather than blanked, so a typo
// reads as a typo she can find and fix, not as a mysteriously missing word.
export function fillCopy(
  text: string,
  vars: { name?: string; order?: string; brand?: string }
): string {
  return String(text ?? "")
    .replace(/\{name\}/gi, vars.name ?? "")
    .replace(/\{order\}/gi, vars.order ?? "")
    .replace(/\{brand\}/gi, vars.brand ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

// The same, but for a message body, where paragraph breaks are meaningful
// and must survive.
function fillBody(text: string, vars: { name?: string; order?: string; brand?: string }): string {
  return String(text ?? "")
    .replace(/\{name\}/gi, vars.name ?? "")
    .replace(/\{order\}/gi, vars.order ?? "")
    .replace(/\{brand\}/gi, vars.brand ?? "");
}

function paragraphs(text: string, color: string): string {
  const blocks = String(text ?? '')
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean);

  return blocks
    .map(
      (b) =>
        `<p style="margin:0 0 12px;font-size:14px;line-height:1.65;color:${color};">${esc(b).replace(/\n/g, "<br />")}</p>`
    )
    .join('');
}

// Same text for the plain-text alternate: no escaping, no markup.
function plain(text: string): string {
  return String(text ?? '').trim();
}

function itemsHtml(d: OrderEmailData): string {
  const rows = d.items
    .map(
      (i) => `
      <tr>
        <td style="padding:6px 0;font-size:14px;color:${INK};">
          ${esc(i.name)} <span style="color:${INK_SOFT};">× ${i.qty}</span>
          ${i.color ? `<div style="font-size:12px;color:${SAGE_DEEP};padding-top:2px;">${esc(i.color)}</div>` : ""}
          ${i.note ? `<div style="font-size:12px;color:${SAGE_DEEP};font-style:italic;padding-top:2px;">make it yours: ${esc(i.note)}</div>` : ""}
        </td>
        <td style="padding:6px 0;font-size:14px;text-align:right;white-space:nowrap;color:${INK};">${money(i.lineTotalCents)}</td>
      </tr>`
    )
    .join("");

  return `
    <table role="presentation" width="100%" style="border-collapse:collapse;margin:8px 0 0;">
      ${rows}
      <tr><td colspan="2" style="border-top:1px solid ${HAIR};padding-top:8px;"></td></tr>
      <tr>
        <td style="font-size:13px;color:${INK_SOFT};padding:2px 0;">Subtotal</td>
        <td style="font-size:13px;text-align:right;color:${INK_SOFT};">${money(d.subtotalCents)}</td>
      </tr>
      <tr>
        <td style="font-size:13px;color:${INK_SOFT};padding:2px 0;">Shipping</td>
        <td style="font-size:13px;text-align:right;color:${INK_SOFT};">${d.shippingCents === 0 ? "Free" : money(d.shippingCents)}</td>
      </tr>
      <tr>
        <td style="font-size:15px;padding-top:6px;color:${INK};">Total</td>
        <td style="font-size:15px;text-align:right;padding-top:6px;color:${INK};">${money(d.totalCents)}</td>
      </tr>
    </table>`;
}

function itemsText(d: OrderEmailData): string {
  const lines = d.items.map(
    (i) =>
      `  ${i.name} x${i.qty}  ${money(i.lineTotalCents)}` +
      (i.color ? `\n    color: ${i.color}` : "") +
      (i.note ? `\n    make it yours: ${i.note}` : "")
  );
  return [
    ...lines,
    `  Subtotal: ${money(d.subtotalCents)}`,
    `  Shipping: ${d.shippingCents === 0 ? "Free" : money(d.shippingCents)}`,
    `  Total: ${money(d.totalCents)}`,
  ].join("\n");
}

// ── 1. Order confirmation (to the customer) ─────────────────
export function orderConfirmation(d: OrderEmailData): Mail {
  const firstName = greetingName(d.customerName);

  // The whole point of this email for a Venmo order: they still have to pay.
  const venmoBlock =
    d.paymentMethod === "venmo"
      ? `
      <div style="background:#F4E4C6;border:1px solid #E0C68F;border-radius:10px;padding:16px;margin:18px 0;">
        <div style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#A8701E;padding-bottom:8px;">One last step</div>
        <p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#6B4A12;">
          Your pieces are reserved. Send <strong>${money(d.totalCents)}</strong> on Venmo${
            d.venmoHandle ? ` to <strong>${esc(d.venmoHandle)}</strong>` : ""
          }, and put your order number in the note so we can match it up.
        </p>
        <div style="background:${SURFACE};border:1px dashed #D8B877;border-radius:8px;padding:10px 14px;font-size:17px;letter-spacing:0.08em;text-align:center;color:${INK};">
          ${esc(d.orderNumber)}
        </div>
        <p style="margin:10px 0 0;font-size:12px;color:#8A6A2E;">
          We start making your order as soon as the payment comes through.
        </p>
      </div>`
      : "";

  const vars = { name: firstName, order: d.orderNumber, brand: d.brand };

  const html = shell(
    d.brand,
    fillCopy(d.copy.heading, vars),
    `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.65;color:${INK_SOFT};">
      Your order <strong style="color:${INK};">${esc(d.orderNumber)}</strong> is in.
    </p>
    ${paragraphs(fillBody(d.copy.message, vars), INK_SOFT)}
    ${venmoBlock}
    <div style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:${SAGE_DEEP};padding:16px 0 0;">Your pieces</div>
    ${itemsHtml(d)}
    <div style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:${SAGE_DEEP};padding:20px 0 6px;">Shipping to</div>
    <p style="margin:0;font-size:14px;line-height:1.65;color:${INK};">${d.address.map(esc).join("<br />")}</p>
    ${d.signoff.trim() ? `<div style="border-top:1px solid ${HAIR};margin-top:20px;padding-top:16px;">${paragraphs(d.signoff, INK)}</div>` : ""}
  `
  );

  const text = [
    fillCopy(d.copy.heading, vars),
    ``,
    `Your order ${d.orderNumber} is in.`,
    ...(plain(fillBody(d.copy.message, vars)) ? [``, plain(fillBody(d.copy.message, vars))] : []),
    ...(d.paymentMethod === "venmo"
      ? [
          ``,
          `ONE LAST STEP`,
          `Send ${money(d.totalCents)} on Venmo${d.venmoHandle ? ` to ${d.venmoHandle}` : ""},`,
          `and put ${d.orderNumber} in the note so we can match it up.`,
        ]
      : []),
    ``,
    `YOUR PIECES`,
    itemsText(d),
    ``,
    `SHIPPING TO`,
    ...d.address.map((l) => `  ${l}`),
    ...(plain(d.signoff) ? [``, plain(d.signoff)] : []),
  ].join("\n");

  return {
    to: d.customerEmail ?? "",
    subject: fillCopy(d.copy.subject, vars),
    html,
    text,
  };
}

// ── 2. New order alert (to Polly) ───────────────────────────
// `ownerTo` rather than reading ADMIN_EMAIL here: that variable's job is
// deciding who may log in, and the address she wants shop alerts at is not
// necessarily the one she signs in with.
export function ownerNewOrder(d: OrderEmailData, adminUrl: string, ownerTo: string): Mail {
  const method = d.paymentMethod === "venmo" ? "Venmo — not paid yet" : "Card";

  const html = shell(
    d.brand,
    `New order from ${d.customerName}`,
    `
    <p style="margin:0 0 4px;font-size:14px;color:${INK_SOFT};">
      ${esc(d.orderNumber)} · ${esc(method)}
    </p>
    ${itemsHtml(d)}
    <div style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:${SAGE_DEEP};padding:20px 0 6px;">Ship to</div>
    <p style="margin:0 0 6px;font-size:14px;line-height:1.65;color:${INK};">${d.address.map(esc).join("<br />")}</p>
    ${
      d.customerEmail
        ? `<p style="margin:0;font-size:13px;color:${INK_SOFT};">${esc(d.customerEmail)}</p>`
        : `<p style="margin:0;font-size:13px;color:#B4472F;">No email address — reach out by phone or Instagram.</p>`
    }
    <p style="margin:22px 0 0;">
      <a href="${esc(adminUrl)}" style="display:inline-block;background:${SAGE_DEEP};color:#ffffff;text-decoration:none;border-radius:22px;padding:11px 22px;font-size:13px;">Open your orders</a>
    </p>
  `
  );

  const text = [
    `New order from ${d.customerName}`,
    `${d.orderNumber} · ${method}`,
    ``,
    itemsText(d),
    ``,
    `SHIP TO`,
    ...d.address.map((l) => `  ${l}`),
    d.customerEmail ? `  ${d.customerEmail}` : `  (no email address given)`,
    ``,
    adminUrl,
  ].join("\n");

  return {
    to: ownerTo,
    subject: `New order · ${d.customerName} · ${money(d.totalCents)}`,
    html,
    text,
    // So she can reply straight to the customer from her inbox.
    ...(d.customerEmail ? { replyTo: d.customerEmail } : {}),
  };
}

// ── 3. Payment received (to the customer) ───────────────────
export function paymentReceived(args: {
  copy: EmailCopy;
  signoff: string;
  brand: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  totalCents: number;
}): Mail {
  const firstName = greetingName(args.customerName);
  const vars = { name: firstName, order: args.orderNumber, brand: args.brand };

  const html = shell(
    args.brand,
    fillCopy(args.copy.heading, vars),
    `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.65;color:${INK_SOFT};">
      We've got your <strong style="color:${INK};">${money(args.totalCents)}</strong> for order
      <strong style="color:${INK};">${esc(args.orderNumber)}</strong>.
    </p>
    ${paragraphs(fillBody(args.copy.message, vars), INK_SOFT)}
    ${args.signoff.trim() ? `<div style="border-top:1px solid ${HAIR};margin-top:20px;padding-top:16px;">${paragraphs(args.signoff, INK)}</div>` : ""}
  `
  );

  const text = [
    fillCopy(args.copy.heading, vars),
    ``,
    `We've got your ${money(args.totalCents)} for order ${args.orderNumber}.`,
    ...(plain(fillBody(args.copy.message, vars)) ? [``, plain(fillBody(args.copy.message, vars))] : []),
    ...(plain(args.signoff) ? [``, plain(args.signoff)] : []),
  ].join("\n");

  return {
    to: args.customerEmail,
    subject: fillCopy(args.copy.subject, vars),
    html,
    text,
  };
}

// ── 4. Shipped (to the customer) ────────────────────────────
export function orderShipped(args: {
  copy: EmailCopy;
  signoff: string;
  brand: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  address: string[];
}): Mail {
  const firstName = greetingName(args.customerName);
  const vars = { name: firstName, order: args.orderNumber, brand: args.brand };

  const html = shell(
    args.brand,
    fillCopy(args.copy.heading, vars),
    `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.65;color:${INK_SOFT};">
      Order <strong style="color:${INK};">${esc(args.orderNumber)}</strong> has shipped.
    </p>
    ${paragraphs(fillBody(args.copy.message, vars), INK_SOFT)}
    <div style="font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:${SAGE_DEEP};padding:18px 0 6px;">On its way to</div>
    <p style="margin:0;font-size:14px;line-height:1.65;color:${INK};">${args.address.map(esc).join("<br />")}</p>
    ${args.signoff.trim() ? `<div style="border-top:1px solid ${HAIR};margin-top:20px;padding-top:16px;">${paragraphs(args.signoff, INK)}</div>` : ""}
  `
  );

  const text = [
    fillCopy(args.copy.heading, vars),
    ``,
    `Order ${args.orderNumber} has shipped.`,
    ...(plain(fillBody(args.copy.message, vars)) ? [``, plain(fillBody(args.copy.message, vars))] : []),
    ``,
    `ON ITS WAY TO`,
    ...args.address.map((l) => `  ${l}`),
    ...(plain(args.signoff) ? [``, plain(args.signoff)] : []),
  ].join("\n");

  return {
    to: args.customerEmail,
    subject: fillCopy(args.copy.subject, vars),
    html,
    text,
  };
}

// ── 5. New contact message (to Polly) ───────────────────────
export function ownerNewMessage(args: {
  ownerTo: string;
  brand: string;
  name: string;
  email: string;
  body: string;
  adminUrl: string;
  // The day's last alert: an unusual number of messages came in today, so
  // any more will only show in the admin. Without this note, a flood would
  // stop her alerts without her knowing.
  lastAlertToday?: boolean;
}): Mail {
  const limitNote =
    "You've had an unusual number of messages today, so this is the last email alert for now. " +
    "Any more messages are still saved; you'll find them in your admin.";
  const html = shell(
    args.brand,
    `Message from ${args.name}`,
    `
    ${
      args.lastAlertToday
        ? `<p style="margin:0 0 14px;padding:10px 14px;border:1px solid ${HAIR};border-radius:10px;font-size:13px;color:${INK};">${esc(limitNote)}</p>`
        : ""
    }
    <p style="margin:0 0 14px;font-size:13px;color:${INK_SOFT};">
      <a href="mailto:${esc(args.email)}" style="color:${SAGE_DEEP};">${esc(args.email)}</a>
    </p>
    <div style="background:${CREAM};border:1px solid ${HAIR};border-radius:10px;padding:14px 16px;font-size:14px;line-height:1.65;color:${INK};white-space:pre-wrap;">${esc(args.body)}</div>
    <p style="margin:20px 0 0;">
      <a href="${esc(args.adminUrl)}" style="display:inline-block;background:${SAGE_DEEP};color:#ffffff;text-decoration:none;border-radius:22px;padding:11px 22px;font-size:13px;">Open your messages</a>
    </p>
  `
  );

  const text = [
    ...(args.lastAlertToday ? [limitNote, ""] : []),
    `Message from ${args.name}`,
    args.email,
    "",
    args.body,
    "",
    args.adminUrl,
  ].join(NEWLINE);

  return {
    to: args.ownerTo,
    subject: `Message from ${args.name}`,
    html,
    text,
    replyTo: args.email,
  };
}

// ── 6. Contact form auto-reply (to the customer) ────────────
// Someone asking about a custom piece currently gets an on-screen
// confirmation and then silence. For a shop whose whole pitch is "tell us
// your colours", that first exchange matters — this gives them a receipt.
export function contactReceived(args: {
  brand: string;
  name: string;
  location: string;
  copy: EmailCopy; // her wording, from the site editor
  signoff: string;
}): Mail {
  // This email goes to whatever address a stranger typed, so nothing they
  // typed is repeated in it beyond a plausible first name. Echoing the
  // message (or a "name" like "Claim your prize at evil.example") would let
  // anyone use the form to send their own text, from her domain, to anyone.
  const firstName = greetingName(args.name);
  const vars = { name: firstName, brand: args.brand };

  const html = shell(
    args.brand,
    fillCopy(args.copy.heading, vars),
    `
    ${paragraphs(fillBody(args.copy.message, vars), INK_SOFT)}
    ${args.signoff.trim() ? `<div style="border-top:1px solid ${HAIR};margin-top:20px;padding-top:16px;">${paragraphs(args.signoff, INK)}</div>` : ""}
  `,
    args.location
  );

  const text = [
    fillCopy(args.copy.heading, vars),
    ``,
    plain(fillBody(args.copy.message, vars)),
    ...(plain(args.signoff) ? [``, plain(args.signoff)] : []),
  ].join(NEWLINE);

  return {
    to: "",
    subject: fillCopy(args.copy.subject, vars),
    html,
    text,
  };
}

// ── 7. Venmo payment reminder (to the customer) ─────────────
// Sent by hand from the orders page, not on a timer. An unpaid Venmo order
// holds its stock and represents a sale not yet collected, but only Polly
// can judge whether a nudge is welcome or premature.
export function venmoReminder(args: {
  copy: EmailCopy;
  signoff: string;
  brand: string;
  orderNumber: string;
  customerName: string;
  totalCents: number;
  venmoHandle: string;
  location: string;
}): Mail {
  const firstName = greetingName(args.customerName);
  const vars = { name: firstName, order: args.orderNumber, brand: args.brand };

  const html = shell(
    args.brand,
    fillCopy(args.copy.heading, vars),
    `
    ${paragraphs(fillBody(args.copy.message, vars), INK_SOFT)}
    <div style="background:#F4E4C6;border:1px solid #E0C68F;border-radius:10px;padding:16px;margin:18px 0;">
      <p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#6B4A12;">
        Send <strong>${money(args.totalCents)}</strong> on Venmo${
          args.venmoHandle ? ` to <strong>${esc(args.venmoHandle)}</strong>` : ""
        }, with this in the note:
      </p>
      <div style="background:${SURFACE};border:1px dashed #D8B877;border-radius:8px;padding:10px 14px;font-size:17px;letter-spacing:0.08em;text-align:center;color:${INK};">
        ${esc(args.orderNumber)}
      </div>
    </div>
    <p style="margin:0;font-size:13px;line-height:1.65;color:${INK_SOFT};">
      Already sent it? Then it just hasn't been matched up yet — no need to do
      anything, and apologies for the nudge. Changed your mind? Reply to this
      email and we'll release the pieces.
    </p>
    ${args.signoff.trim() ? `<div style="border-top:1px solid ${HAIR};margin-top:20px;padding-top:16px;">${paragraphs(args.signoff, INK)}</div>` : ""}
  `,
    args.location
  );

  const text = [
    fillCopy(args.copy.heading, vars),
    ``,
    plain(fillBody(args.copy.message, vars)),
    ``,
    `Send ${money(args.totalCents)} on Venmo${args.venmoHandle ? ` to ${args.venmoHandle}` : ""},`,
    `with ${args.orderNumber} in the note.`,
    ``,
    `Already sent it? It just hasn't been matched up yet — nothing to do.`,
    `Changed your mind? Reply and we'll release the pieces.`,
    ...(plain(args.signoff) ? [``, plain(args.signoff)] : []),
  ].join(NEWLINE);

  return {
    to: "",
    subject: fillCopy(args.copy.subject, vars),
    html,
    text,
  };
}

// ── 9. Bank payment failed (to the customer) ─────────────────
// Only possible with a delayed bank payment, which the shop has switched
// off — so this is insurance. Fixed wording on purpose: it's rare, and a
// customer must never get a muddled message about money.
export function bankPaymentFailed(args: {
  brand: string;
  customerName: string;
  orderNumber: string;
  totalCents: number;
}): Mail {
  const firstName = greetingName(args.customerName);
  const html = shell(
    args.brand,
    `Your payment didn't go through, ${firstName}`,
    `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.65;color:${INK};">
      Your bank couldn't complete the ${esc(money(args.totalCents))} payment for order
      ${esc(args.orderNumber)}, so you haven't been charged and the order won't be made.
    </p>
    <p style="margin:0;font-size:14px;line-height:1.65;color:${INK};">
      If you'd still like it, you're welcome to order again — paying by card is quickest.
      Questions? Just reply to this email.
    </p>
  `
  );
  const text = [
    `Your payment didn't go through, ${firstName}`,
    ``,
    `Your bank couldn't complete the ${money(args.totalCents)} payment for order ${args.orderNumber},`,
    `so you haven't been charged and the order won't be made.`,
    ``,
    `If you'd still like it, you're welcome to order again — paying by card is quickest.`,
    `Questions? Just reply to this email.`,
  ].join(NEWLINE);
  return { to: "", subject: `Your ${args.brand} payment didn't go through`, html, text };
}

// ── 10. Bank payment failed (to Polly) ───────────────────────
export function ownerBankPaymentFailed(args: {
  ownerTo: string;
  brand: string;
  customerName: string;
  customerEmail: string | null;
  orderNumber: string;
  totalCents: number;
  customerTold: boolean;
}): Mail {
  const told = args.customerTold
    ? "The customer has been emailed automatically, so there's nothing you need to send."
    : "The customer could NOT be emailed automatically — worth reaching out yourself.";
  const html = shell(
    args.brand,
    "A bank payment didn't go through",
    `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.65;color:${INK};">
      ${esc(args.customerName)}'s ${esc(money(args.totalCents))} bank payment for
      ${esc(args.orderNumber)} bounced. No money arrived, and the pieces are back in stock.
      Don't ship this order.
    </p>
    <p style="margin:0;font-size:14px;line-height:1.65;color:${INK};">
      ${esc(told)}${args.customerEmail ? ` (${esc(args.customerEmail)})` : ""}
    </p>
  `
  );
  const text = [
    `A bank payment didn't go through`,
    ``,
    `${args.customerName}'s ${money(args.totalCents)} bank payment for ${args.orderNumber} bounced.`,
    `No money arrived, and the pieces are back in stock. Don't ship this order.`,
    ``,
    `${told}${args.customerEmail ? ` (${args.customerEmail})` : ""}`,
  ].join(NEWLINE);
  return {
    to: args.ownerTo,
    subject: `Bank payment failed: ${args.orderNumber}`,
    html,
    text,
    ...(args.customerEmail ? { replyTo: args.customerEmail } : {}),
  };
}

// ── 8. Card payment with no order (to Polly) ─────────────────
// Stripe took money for an order that isn't in the database any more —
// in practice, one deleted while its checkout was still open. The admin
// now refuses that delete, so this should never send; it exists so that
// if it ever does happen, the payment can't go unnoticed.
export function ownerOrphanPayment(args: {
  ownerTo: string;
  brand: string;
  orderNumber: string | null;
  amountCents: number | null;
  customerEmail: string | null;
  stripeSessionId: string;
}): Mail {
  const amount = typeof args.amountCents === "number" ? money(args.amountCents) : "an unknown amount";
  const order = args.orderNumber || "an order";
  const who = args.customerEmail || "no email address on the payment";

  const html = shell(
    args.brand,
    "A card payment came in with no order",
    `
    <p style="margin:0 0 12px;font-size:14px;line-height:1.65;color:${INK};">
      Stripe took <strong>${esc(amount)}</strong> for ${esc(order)}, but that order is no
      longer on your orders page, so it wasn't marked paid and no confirmation went out.
    </p>
    <p style="margin:0 0 12px;font-size:14px;line-height:1.65;color:${INK};">
      Customer: ${esc(who)}<br />Stripe reference: ${esc(args.stripeSessionId)}
    </p>
    <p style="margin:0;font-size:14px;line-height:1.65;color:${INK};">
      Find the payment in Stripe under Payments, then either refund it or contact the
      customer and add the order by hand. Check that piece's stock count too.
    </p>
  `
  );

  const text = [
    `A card payment came in with no order`,
    ``,
    `Stripe took ${amount} for ${order}, but that order is no longer on your orders page,`,
    `so it wasn't marked paid and no confirmation went out.`,
    ``,
    `Customer: ${who}`,
    `Stripe reference: ${args.stripeSessionId}`,
    ``,
    `Find the payment in Stripe under Payments, then either refund it or contact the`,
    `customer and add the order by hand. Check that piece's stock count too.`,
  ].join(NEWLINE);

  return {
    to: args.ownerTo,
    subject: `Action needed: ${amount} card payment with no order`,
    html,
    text,
    ...(args.customerEmail ? { replyTo: args.customerEmail } : {}),
  };
}
