import { renderSiteIcon } from "@/lib/site-icon";

// The icon an iPhone uses when someone adds the shop to their home screen.
// See lib/site-icon.tsx for what it shows.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export const revalidate = 3600;

export default function AppleIcon() {
  return renderSiteIcon(size.width);
}
