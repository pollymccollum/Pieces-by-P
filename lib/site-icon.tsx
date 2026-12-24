import { ImageResponse } from "next/og";
import { getSiteSettings } from "@/lib/data";

// The browser-tab icon and the phone home-screen icon, drawn from the
// collage at the top of the shop (Site content → hero image).
//
// An icon is a small square and the collage is a wide strip, so this shows
// a centred square slice of it, scaled to fill. It follows whatever collage
// Polly uploads. With no usable collage, it tries her logo, then falls back
// to a plain sage "P".
//
// Built to never fail: the photo is downloaded and checked here first
// (reachable, a PNG or JPEG the image renderer can actually draw, not
// absurdly large), and the drawing itself is finished before anything is
// sent — so a missing file, an unusual format, or a Supabase hiccup gives
// the "P" icon instead of a broken one.

const DRAWABLE = ["image/png", "image/jpeg"];
const MAX_BYTES = 12 * 1024 * 1024;

// Browsers and the CDN may keep an icon for an hour, so a new collage shows
// up within the hour without every page view redrawing it.
const CACHE = "public, max-age=3600, s-maxage=3600";

function looksDrawable(buf: Buffer, type: string): boolean {
  // Trust the file's own first bytes, not just the label it was stored with.
  if (type === "image/png") return buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (type === "image/jpeg") return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return false;
}

async function loadAsDataUrl(url: string | null): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!DRAWABLE.includes(type)) return null;
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_BYTES || !looksDrawable(buf, type)) return null;
    return `data:${type};base64,${buf.toString("base64")}`;
  } catch {
    return null;
  }
}

function photoIcon(src: string, px: number) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      width={px}
      height={px}
      style={{ width: px, height: px, objectFit: "cover", objectPosition: "center" }}
    />
  );
}

// The image renderer only has its own built-in sans-serif font, so this
// doesn't pretend to match the header's serif badge.
function letterIcon(px: number) {
  return (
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
        borderRadius: px / 2,
      }}
    >
      P
    </div>
  );
}

// Draws to a finished PNG, so any drawing error is caught here rather than
// halfway through sending the response.
async function draw(element: React.ReactElement, px: number): Promise<ArrayBuffer> {
  return new ImageResponse(element, { width: px, height: px }).arrayBuffer();
}

export async function renderSiteIcon(px: number): Promise<Response> {
  let png: ArrayBuffer | null = null;

  try {
    const settings = await getSiteSettings();
    const src =
      (await loadAsDataUrl(settings.heroImageUrl)) ?? (await loadAsDataUrl(settings.logoUrl));
    if (src) png = await draw(photoIcon(src, px), px);
  } catch (err) {
    console.error("[icon] couldn't draw the photo icon, using the letter instead:", err);
  }

  if (!png) png = await draw(letterIcon(px), px);

  return new Response(png, {
    headers: { "Content-Type": "image/png", "Cache-Control": CACHE },
  });
}
