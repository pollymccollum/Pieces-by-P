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
// The rules:
//   - It always answers. The whole photo attempt runs against one stopwatch
//     (PHOTO_DEADLINE_MS); when time is up the downloads are cancelled and
//     the letter is drawn instead.
//   - Each photo is checked (reachable, a PNG or JPEG, sensible size) and
//     actually drawn before it counts, collage first, then logo — so a photo
//     that downloads but won't draw falls through to the next one.
//   - Nothing is left running: the stopwatch is cleared when the attempt
//     finishes, and anything still in flight after the deadline is cancelled
//     or ignored without logging.
//   - The real icon is cached for an hour. The letter is cached for only a
//     minute, so a one-off slow moment can't hide her collage for long.

const DRAWABLE = ["image/png", "image/jpeg"];
const MAX_BYTES = 12 * 1024 * 1024;
const PHOTO_DEADLINE_MS = 4000;

const CACHE_PHOTO = "public, max-age=3600, s-maxage=3600";
const CACHE_LETTER = "public, max-age=60, s-maxage=60";

// Settles with the promise, or rejects as soon as the signal fires —
// whichever comes first. A promise that loses is left to finish on its own
// with its outcome ignored (that's what the empty handlers are for), so it
// can't produce an unhandled rejection or a late log line.
function beforeDeadline<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    promise.then(
      () => {},
      () => {}
    );
    return Promise.reject(new Error("deadline"));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error("deadline"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      }
    );
  });
}

function looksDrawable(buf: Buffer, type: string): boolean {
  // Trust the file's own first bytes, not just the label it was stored with.
  if (type === "image/png") return buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (type === "image/jpeg") return buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return false;
}

async function loadAsDataUrl(url: string | null, signal: AbortSignal): Promise<string | null> {
  if (!url || signal.aborted) return null;
  try {
    const res = await fetch(url, { signal, cache: "no-store" });
    if (!res.ok) return null;
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (!DRAWABLE.includes(type)) return null;
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_BYTES || !looksDrawable(buf, type)) return null;
    return `data:${type};base64,${buf.toString("base64")}`;
  } catch {
    return null; // includes being cancelled at the deadline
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

// Draws to a finished PNG, so a drawing error surfaces here rather than
// halfway through sending the response.
function draw(element: React.ReactElement, px: number): Promise<ArrayBuffer> {
  return new ImageResponse(element, { width: px, height: px }).arrayBuffer();
}

// Collage, then logo: each downloaded and drawn before it counts. Returns
// null if neither works or the deadline passes first.
async function drawPhotoIcon(px: number, signal: AbortSignal): Promise<ArrayBuffer | null> {
  const settings = await beforeDeadline(getSiteSettings(), signal);
  for (const url of [settings.heroImageUrl, settings.logoUrl]) {
    const src = await loadAsDataUrl(url, signal);
    if (!src) continue;
    try {
      return await beforeDeadline(draw(photoIcon(src, px), px), signal);
    } catch (err) {
      if (signal.aborted) return null;
      console.error("[icon] a photo downloaded but wouldn't draw, trying the next:", err);
    }
  }
  return null;
}

export async function renderSiteIcon(px: number): Promise<Response> {
  const stopwatch = new AbortController();
  const timer = setTimeout(() => stopwatch.abort(), PHOTO_DEADLINE_MS);

  let png: ArrayBuffer | null = null;
  try {
    png = await drawPhotoIcon(px, stopwatch.signal);
  } catch (err) {
    if (!stopwatch.signal.aborted) {
      console.error("[icon] couldn't draw the photo icon, using the letter instead:", err);
    }
  } finally {
    clearTimeout(timer);
  }

  if (png) {
    return new Response(png, { headers: { "Content-Type": "image/png", "Cache-Control": CACHE_PHOTO } });
  }

  const letter = await draw(letterIcon(px), px);
  return new Response(letter, { headers: { "Content-Type": "image/png", "Cache-Control": CACHE_LETTER } });
}
