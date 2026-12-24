import { renderSiteIcon } from "@/lib/site-icon";

// Browser-tab icon. See lib/site-icon.tsx for what it shows.
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

// Drawn when requested, not at build time: the build doesn't need to reach
// Supabase, and a build that couldn't would otherwise bake in the fallback
// icon. Caching is handled by the response's Cache-Control (one hour).
export const dynamic = "force-dynamic";

export default function Icon() {
  return renderSiteIcon(size.width);
}
