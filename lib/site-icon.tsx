import { ImageResponse } from "next/og";
import { getSiteSettings } from "@/lib/data";

// The browser-tab icon and the phone home-screen icon, drawn from the
// collage at the top of the shop (Site content → hero image).
//
// An icon is a small square and the collage is a wide strip, so this shows
// a centred square slice of it, scaled to fill. It follows whatever collage
// Polly uploads. If the collage can't be used it tries her logo, and if
// neither works it draws a plain sage "P".
//
// Built to never fail:
//   - Each photo is downloaded and checked first (reachable, a PNG or JPEG,
//     not absurdly large) and then actually drawn, one candidate at a time,
//     so a photo that downloads but won't draw still falls through to the
//     next one.
//   - The whole photo attempt shares one short deadline, so a slow or
//     hanging Supabase can only delay the icon by a few seconds before the
//     letter is drawn — never long enough to time the request out.

const DRAWABLE = ["image/png", "image/jpeg"];
const MAX_BYTES = 12 * 1024 * 1024;
const PHOTO_DEADLINE_MS = 4000;

// Browsers and the CDN may keep an icon for an hour, so a new collage shows
// up within the hour without every page view redrawing it.
const CACHE = "public, max-age=3600, s-maxage=3600";

function looksDrawable(buf: Buffer, type: string): boolean {
  // Trust the file's own first bytes, not just the label it was stored with.
  if (type === "image/png") return buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (type === "image/jpeg") return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return false;
}

async function loadAsDataUrl(url: string | null, deadline: number): Promise<string | null> {
  const remaining = deadline - Date.now();
  if (!url || remaining <= 0) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(remaining), cache: "no-store" });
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

// Tries the collage, then the logo, each one downloaded AND drawn before
// moving on. Returns null if neither works.
async function drawPhotoIcon(px: number, deadline: number): Promise<ArrayBuffer | null> {
  const settings = await getSiteSettings();
  for (const url of [settings.heroImageUrl, settings.logoUrl]) {
    const src = await loadAsDataUrl(url, deadline);
    if (!src) continue;
    try {
      return await draw(photoIcon(src, px), px);
    } catch (err) {
      console.error("[icon] a photo downloaded but wouldn't draw, trying the next:", err);
    }
  }
  return null;
}

export async function renderSiteIcon(px: number): Promise<Response> {
  const deadline = Date.now() + PHOTO_DEADLINE_MS;

  // The photo attempt races a timer, so a hang anywhere in it — the settings
  // read included — still leaves time to draw the letter.
  let png: ArrayBuffer | null = null;
  try {
    png = await Promise.race([
      drawPhotoIcon(px, deadline),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), PHOTO_DEADLINE_MS + 500)),
    ]);
  } catch (err) {
    console.error("[icon] couldn't draw the photo icon, using the letter instead:", err);
  }

  if (!png) png = await draw(letterIcon(px), px);

  return new Response(png, {
    headers: { "Content-Type": "image/png", "Cache-Control": CACHE },
  });
}
