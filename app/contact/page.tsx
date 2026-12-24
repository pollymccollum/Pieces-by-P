import type { Metadata } from "next";
import { getSiteSettings } from "@/lib/data";
import { shopOpenGraph } from "@/lib/share-meta";
import { SiteChrome } from "@/components/storefront/SiteChrome";
import { ContactPage } from "@/components/storefront/ContactPage";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getSiteSettings();
  return {
    title: `Contact · ${settings.brand}`,
    description: `Get in touch with ${settings.brand} — custom orders, questions, and hellos.`,
    openGraph: { ...shopOpenGraph(settings), url: "/contact" },
  };
}

export default async function Contact() {
  const settings = await getSiteSettings();

  return (
    <SiteChrome settings={settings}>
      <ContactPage contact={settings.contact} fonts={settings.fonts} />
    </SiteChrome>
  );
}
