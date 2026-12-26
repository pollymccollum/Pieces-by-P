"use server";

import { getSupabaseServiceClient, isServiceRoleConfigured } from "@/lib/supabase/service";
import { getSiteSettings } from "@/lib/data";
import { notifyOwnerOfMessage, sendContactAutoReply } from "@/lib/email";
import {
  BUSY_MESSAGE,
  contactEmailBudget,
  isContactFormBusy,
  isRateLimited,
  RATE_LIMIT_MESSAGE,
  shouldSendContactReply,
} from "@/lib/rate-limit";

export type SendMessageResult = { ok: true } | { ok: false; error: string };

// Public — anyone can send. The message is saved here, on the server, with
// the service-role key. The public key has no access to messages at all
// (see supabase/lock-public-inserts.sql), so it can't be used to go around
// the limits below, or to read anyone else's message.
export async function sendContactMessage(input: {
  name: string;
  email: string;
  body: string;
  // Hidden field. A person never sees it, so anything in it came from
  // a bot filling every input on the page.
  website?: string;
}): Promise<SendMessageResult> {
  // Answered like a success on purpose: telling a bot it was caught
  // just invites a second attempt that works around the trap.
  if ((input.website ?? "").trim()) return { ok: true };

  const name = (input.name ?? "").trim().slice(0, 200);
  const email = (input.email ?? "").trim().slice(0, 200);
  const body = (input.body ?? "").trim().slice(0, 4000);

  if (!name) return { ok: false, error: "Please add your name." };
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "Please add a valid email address." };
  }
  if (!body) return { ok: false, error: "Please write a message." };

  if (await isRateLimited("messages", email)) {
    return { ok: false, error: RATE_LIMIT_MESSAGE };
  }

  // Site-wide ceiling. The per-email limit above caps one address; this
  // is what stops someone cycling addresses to send mail from her
  // domain to people who never asked for it, and burning the daily
  // Brevo allowance that her real customers depend on.
  if (await isContactFormBusy()) {
    return { ok: false, error: BUSY_MESSAGE };
  }

  if (!isServiceRoleConfigured()) {
    console.error("[contact] SUPABASE_SERVICE_ROLE_KEY missing — cannot save message");
    return { ok: false, error: "Something went wrong sending that. Please try again." };
  }
  // Decided before saving, so the counts don't include this message.
  const [firstToday, budget] = await Promise.all([
    shouldSendContactReply(email),
    contactEmailBudget(),
  ]);
  const replyToSender = firstToday && budget.reply;

  const { error } = await getSupabaseServiceClient()
    .from("messages")
    .insert({ name, email, body });

  if (error) {
    console.error("[contact] insert failed:", error.message);
    return { ok: false, error: "Something went wrong sending that. Please try again." };
  }

  // Saved first, emailed second: the message is safe even if email fails.
  // Each email has its own daily budget (see lib/rate-limit.ts): the
  // sender's reply runs out first, Polly's alert last, and her final alert
  // of the day tells her the rest are waiting in the admin.
  if (!budget.ownerAlert && !replyToSender) {
    console.warn("[contact] daily email budget spent — message saved, no emails sent");
    return { ok: true };
  }
  try {
    const settings = await getSiteSettings();
    await Promise.allSettled([
      // Her alert is hers to switch off. The sender's receipt below is not —
      // they wrote in and deserve to know it arrived. It goes at most once a
      // day per address, so the form can't be used to fill someone's inbox.
      settings.emails.notifyOnMessage && budget.ownerAlert
        ? notifyOwnerOfMessage({
            name,
            email,
            body,
            brand: settings.brand,
            contactEmail: settings.contact.email,
            lastAlertToday: budget.lastOwnerAlert,
          })
        : Promise.resolve(),
      replyToSender
        ? sendContactAutoReply({
            to: email,
            name,
            brand: settings.brand,
            location: settings.contact.location,
            copy: settings.emails.contactReply,
            signoff: settings.emails.signoff,
            contactEmail: settings.contact.email,
          })
        : Promise.resolve(),
    ]);
  } catch (err) {
    console.error("[contact] saved but email failed:", err);
  }

  return { ok: true };
}
