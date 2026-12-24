import { ImageResponse } from "next/og";
import { getSiteSettings } from "@/lib/data";

// The browser-tab icon and the phone home-screen icon, drawn from the
// collage at the top of the shop (Site content → hero image).
//
// An icon is a small square and the collage is a wide strip, so this shows
// a centred square slice of it, scaled to fill. It follows whatever collage
// Polly uploads. With no collage yet, it falls back to her logo, then to
// the sage "P" badge the header uses.
export async function renderSiteIcon(px: number): Promise<ImageResponse> {
  const settings = await getSiteSettings();
  const src = settings.heroImageUrl || settings.logoUrl;

  return new ImageResponse(
    src ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt=""
        width={px}
        height={px}
        style={{ width: px, height: px, objectFit: "cover", objectPosition: "center" }}
      />
    ) : (
      <div
        style={{
          width: px,
          height: px,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#a8bf83",
          color: "#ffffff",
          fontSize: Math.round(px * 0.62),
          fontFamily: "Georgia, serif",
          borderRadius: px / 2,
        }}
      >
        P
      </div>
    ),
    { width: px, height: px }
  );
}
