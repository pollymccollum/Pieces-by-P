import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Service-role client: bypasses RLS entirely.
//
// Used ONLY where a trusted server context must write something the public
// role deliberately cannot. RLS gives anon no INSERT, UPDATE or DELETE on
// any table, so everything a visitor can cause to be written goes through
// here, on the server, after the server has checked it:
//   - checkout (app/actions/place-order.ts, card-checkout.ts): saves the
//     order with prices the server recomputed, and reserves stock;
//   - the contact form (app/actions/send-message.ts);
//   - the Stripe webhook, which marks an order paid — safe to trust because
//     Stripe signs every request and the signature is verified first;
//   - rate limiting (lib/rate-limit.ts), which counts recent rows.
// Never "fix" one of these by giving anon an INSERT policy instead: that
// lets anyone with the public key create an order already marked paid.
//
// NEVER import this into a Client Component or any browser-reachable code.
// The "server-only" import above turns that mistake into a build error.
export function getSupabaseServiceClient(): SupabaseClient {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY is not set — required for checkout, the contact form and the Stripe webhook."
    );
  }

  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function isServiceRoleConfigured(): boolean {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
}
