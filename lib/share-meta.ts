import type { Metadata } from "next";
import type { SiteSettingsData } from "@/lib/types";

// The parts of a page's share preview that every page has in common: the
// shop's name, and its picture (her collage, or her logo if there's no
// collage). Pages spread this into their own openGraph and add their own
// url — a page's openGraph replaces the layout's rather than merging with
// it, so anything a page leaves out would otherwise disappear.
//
// Titles and descriptions are left to each page: Next fills them in from
// the page's own title and description, so a shared About link says
// "About", not the home page's title.
export function shopShareImage(settings: SiteSettingsData): string | null {
  return settings.heroImageUrl || settings.logoUrl || null;
}

export function shopOpenGraph(settings: SiteSettingsData): NonNullable<Metadata["openGraph"]> {
  const image = shopShareImage(settings);
  return {
    type: "website",
    siteName: settings.brand,
    ...(image ? { images: [{ url: image, alt: settings.brand }] } : {}),
  };
}
