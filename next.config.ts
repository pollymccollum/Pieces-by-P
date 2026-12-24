import type { NextConfig } from "next";

// Sent with every page. Each one closes a door the shop never uses:
//   frame-ancestors / X-Frame-Options — no other site may load these pages
//     inside its own. Otherwise someone could hide her admin in an invisible
//     frame and trick her into clicking a button ("clickjacking"). Stripe's
//     checkout is a normal page visit, not a frame, so it's unaffected.
//   Referrer-Policy — other sites see only "came from piecesbyp.com", never
//     the full address, which can carry an order number.
//   Permissions-Policy — the shop never needs the camera, microphone or
//     location, so nothing on its pages can ask for them.
// HSTS and nosniff are already added by Netlify.
const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Don't advertise which framework the site runs on.
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  experimental: {
    serverActions: {
      // Photo uploads go through server actions, and those cap the request
      // body at 1MB by default. Every photo Polly takes on her phone is
      // bigger than that, so uploading one failed with a framework error
      // while the code's own check cheerfully allowed up to 10MB — the app
      // said 10MB was fine and the framework refused at 1MB.
      //
      // 12mb, not 10: the limit counts the raw HTTP body, which for a
      // multipart upload includes boundaries and part headers on top of the
      // file itself. A 10MB photo is a slightly-over-10MB request, so a 10mb
      // ceiling would reject the exact size the admin says is allowed.
      bodySizeLimit: "12mb",
    },
  },
};

export default nextConfig;
