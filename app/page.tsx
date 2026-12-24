import { isSupabaseConfigured } from "@/lib/supabase/server";
import { getProducts, getSiteSettings } from "@/lib/data";
import type { Metadata } from "next";
import { Storefront } from "@/components/storefront/Storefront";
import { shopOpenGraph } from "@/lib/share-meta";

// Always render fresh from the database.
//
// Without this Next prerenders this page at build time, which is wrong for a
// live shop in two ways: a piece added in /admin would not appear until the
// next deploy, and — worse — the stock count shown to shoppers would be the
// count at build time. Someone could be offered the last piece minutes after
// it sold. (reserve_stock still refuses to oversell at checkout, but the
// shopper would only find out after filling in the whole form.)
//
// Cost is one Supabase read per page view, which is nothing at this scale.
export const dynamic = "force-dynamic";

// The shop's own address in its share preview, so a link shared with
// tracking bits on the end still counts as the one home page. Set here,
// not in the layout, where every page would inherit it.
export async function generateMetadata(): Promise<Metadata> {
  if (!isSupabaseConfigured()) return {};
  const settings = await getSiteSettings();
  return { openGraph: { ...shopOpenGraph(settings), url: "/" } };
}

export default async function Home() {
  if (!isSupabaseConfigured()) {
    return <SetupNotice />;
  }

  const [settings, products] = await Promise.all([getSiteSettings(), getProducts()]);

  // Card checkout lights up once Stripe is configured (phase 3). Until then
  // the option is shown but disabled, rather than pretending to work.
  const cardAvailable = Boolean(process.env.STRIPE_SECRET_KEY);

  return <Storefront settings={settings} products={products} cardAvailable={cardAvailable} />;
}

function SetupNotice() {
  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#FFFEFA",
        color: "#2B2A24",
        fontFamily: "system-ui, sans-serif",
        padding: 24,
      }}
    >
      <div style={{ maxWidth: 480, textAlign: "center" }}>
        <h1 style={{ fontSize: 22, marginBottom: 12 }}>Pieces by P — not connected yet</h1>
        <p style={{ color: "#6E6A5C", lineHeight: 1.6 }}>
          Add <code>NEXT_PUBLIC_SUPABASE_URL</code> and <code>NEXT_PUBLIC_SUPABASE_ANON_KEY</code> to{" "}
          <code>.env.local</code>, then restart the dev server.
        </p>
      </div>
    </div>
  );
}
