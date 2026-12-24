import { renderSiteIcon } from "@/lib/site-icon";

// Browser-tab icon. See lib/site-icon.tsx for what it shows.
export const size = { width: 32, height: 32 };
export const contentType = "image/png";

// Rebuilt at most hourly, so a new collage shows up within the hour
// without every visit fetching the photo again.
export const revalidate = 3600;

export default function Icon() {
  return renderSiteIcon(size.width);
}
