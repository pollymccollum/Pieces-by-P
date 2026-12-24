import type { FontChoices } from "@/lib/fonts";

// Types mirroring supabase/schema.sql. Keep in sync with the database.

export type ProductImage = {
  id: string;
  url: string;
  sort_order: number;
  // Which part of the photo must stay visible when a tile crops it,
  // in percent. 50/50 is centre. Feeds CSS object-position, so the
  // uploaded file is never altered.
  focal_x: number;
  focal_y: number;
  // Percent. 100 = the photo exactly fills the tile.
  zoom: number;
};

// How a photo sits inside its tile. Kept in one place so the shop grid,
// the product modal, and the admin preview can never drift apart — the
// whole point of the positioner is that what she sees is what ships.
//
// Two mechanisms, because one can't do both jobs:
//
//   objectPosition picks which part survives the tile's own crop. On a
//   portrait photo in a square tile that is the vertical crop only —
//   the photo is already exactly as wide as the frame, so there is
//   nothing hidden left or right to slide into view.
//
//   scale() is what creates room to move on BOTH axes, and anchoring
//   transform-origin to the same focal point means zooming in keeps
//   the chosen spot still instead of drifting toward the middle.
export function focalStyle(img?: {
  focal_x?: number | null;
  focal_y?: number | null;
  zoom?: number | null;
}): React.CSSProperties {
  const x = typeof img?.focal_x === "number" ? img.focal_x : 50;
  const y = typeof img?.focal_y === "number" ? img.focal_y : 50;
  const z = typeof img?.zoom === "number" && img.zoom > 0 ? img.zoom : 100;

  return {
    objectPosition: `${x}% ${y}%`,
    // Omitted at 100 so the overwhelmingly common case creates no
    // compositing layer at all.
    ...(z === 100
      ? {}
      : { transform: `scale(${z / 100})`, transformOrigin: `${x}% ${y}%` }),
  };
}

export type Product = {
  id: string;
  name: string;
  category: string;
  price_cents: number;
  material: string;
  description: string;
  tag: string | null;
  // Colourways this piece comes in, in the order Polly wants them
  // shown, e.g. ['Red/Blue/White', 'Orange/Navy']. Empty means the
  // piece has one look and the picker doesn't appear.
  //
  // Not to be confused with `colors` below, which is hex values for
  // the illustration shown before a piece has photos.
  color_options: string[];
  charm: string | null; // 'heart' | 'star' | 'coin' | 'text' | null
  // Wording on the charm when charm === 'text'. Ignored otherwise.
  charm_text: string | null;
  colors: string[]; // fallback bead colors when no photo
  custom: boolean; // show "make it yours" field
  // null = made to order, unlimited (the default). 0 = sold out. N = N left.
  stock: number | null;
  active: boolean;
  sort_order: number;
  images: ProductImage[]; // first = cover photo
};

// How many pieces left before the storefront starts warning shoppers.
export const LOW_STOCK_THRESHOLD = 5;

export type StockState =
  | { kind: "unlimited" }
  | { kind: "in"; left: number }
  | { kind: "low"; left: number }
  | { kind: "out" };

export function stockState(stock: number | null): StockState {
  if (stock === null || stock === undefined) return { kind: "unlimited" };
  if (stock <= 0) return { kind: "out" };
  if (stock < LOW_STOCK_THRESHOLD) return { kind: "low", left: stock };
  return { kind: "in", left: stock };
}

// How many more of this piece a shopper may add, given what's already
// in their cart. Infinity for made-to-order pieces.
export function remainingFor(stock: number | null, inCart: number): number {
  if (stock === null || stock === undefined) return Infinity;
  return Math.max(0, stock - inCart);
}

export type HeroContent = {
  eyebrow: string;
  eyebrowScript: string;
  title: string;
  titleScript: string;
  lede: string;
  cta: string;
};

export type AboutContent = {
  eyebrowScript: string;
  title: string;
  body: string;
};

// The "make it yours" box on a piece, which is where a customer types
// their colours or an initial. Site-wide wording rather than per-piece:
// it should read the same everywhere, and this way turning the box on
// for a new piece is still one tick with nothing else to fill in.
export type CustomOrderContent = {
  label: string;
  placeholder: string;
};

// The second dropdown under a piece's Add to cart, below Description.
//
// Shop-wide, like the box above: a returns policy is the same sentence on
// every necklace, and writing it per piece would guarantee the day one of
// them disagrees with the others.
//
// An empty body hides the row entirely rather than opening on nothing, so
// the policy appears the moment she writes one and not before.
export type ReturnsContent = {
  label: string;
  body: string;
};

// The two lines above the shop grid. Hardcoded until now, which made
// them the only headings on the storefront she couldn't reach.
export type ShopContent = {
  eyebrowScript: string;
  title: string;
};

export type ContactContent = {
  heading: string;
  instagram: string;
  email: string;
  maker: string;
  location: string;
  findus: string;
};

// Wording Polly can rewrite in the site editor. The facts around it —
// order number, items, totals, address, the Venmo instructions — stay
// generated, so editing the friendly part can't break the useful part.
// One customer email, in the three parts she can actually write: what the
// inbox shows, the line at the top, and what it says.
//
// Everything factual stays generated — order number, the pieces, totals, the
// address, the Venmo instructions. She can change the voice without being
// able to leave a customer without the details.
//
// `{name}` anywhere in any of the three becomes the customer's first name,
// and `{order}` the order number. Two placeholders, because two are
// learnable and a dozen would be a syntax she has to get right.
export type EmailCopy = {
  subject: string;
  heading: string;
  message: string;
};

export type EmailContent = {
  // Which of the two emails addressed to HER actually get sent. The three
  // sent to customers are not optional: someone who gets no confirmation
  // assumes their order failed.
  //
  // Whether an order emails her as well as appearing on her board.
  //
  // Genuinely arguable both ways: the order is already in the admin, so the
  // email is a duplicate — and a duplicate that buries the contact messages
  // that actually need her to write back. Against that, without it she has
  // no signal at all until she next opens the admin, which on a Friday night
  // order means Monday. Hers to settle, not ours.
  notifyOnOrder: boolean;
  // Whether a contact-form message emails her. Riskier to switch off than
  // the order one: an order is already recorded and waiting, where an
  // unanswered enquiry is a customer who thinks she ignored them.
  notifyOnMessage: boolean;
  // The five emails her customers receive, each in the three parts she can
  // actually write.
  confirmation: EmailCopy;
  paymentReceived: EmailCopy;
  shipped: EmailCopy;
  venmoReminder: EmailCopy;
  contactReply: EmailCopy;
  // Shared closing line across all five, so her sign-off is written once.
  signoff: string;
};

// Client-side cart state. `product` is resolved live from the loaded
// products list (not stored), so edits to price/name during a session stay
// in sync — mirrors how pieces-by-p-store.jsx joins cart lines to products.
export type CartItem = {
  lineId: string;
  productId: string;
  qty: number;
  note: string;
  // The colourway chosen, or "" for a piece that offers none. Two of
  // the same piece in different colours are two lines, the same way
  // two different notes already are.
  color: string;
};

export type CartLine = CartItem & { product: Product };

// ── contact messages ────────────────────────────────────────
// Enquiries from the contact form. Stored rather than only emailed, so a
// message survives email being misconfigured or a provider outage.

export type Message = {
  id: string;
  name: string;
  email: string;
  body: string;
  handled: boolean;
  created_at: string;
  dateLabel: string; // preformatted server-side, like orders
};

// ── orders ──────────────────────────────────────────────────
// Mirrors the orders / order_items tables. Line items snapshot the name
// and price at purchase time, so an order stays correct even if the piece
// is later renamed, repriced, or deleted.

export type PaymentStatus = "pending" | "paid" | "refunded";
export type FulfillmentStatus = "new" | "making" | "shipped";
export const FULFILLMENT_STATUSES: FulfillmentStatus[] = ["new", "making", "shipped"];

// 'card' is confirmed automatically by the Stripe webhook. Anything else is
// settled outside the site (Venmo, cash at a pop-up), so only Polly can say
// whether the money arrived — see MANUAL_PAYMENT_METHODS below.
export type PaymentMethod = "card" | "venmo";
export const MANUAL_PAYMENT_METHODS: PaymentMethod[] = ["venmo"];

export function isManuallyPaid(method: PaymentMethod): boolean {
  return MANUAL_PAYMENT_METHODS.includes(method);
}

// Whether checkout should offer Venmo. Both conditions matter: she can
// switch it off, and a handle that's blank or still the setup placeholder
// means there's no real account to send the money to — offering Venmo
// then would tell a customer to pay a stranger. Used by the checkout page
// and re-checked on the server before a Venmo order is saved.
const VENMO_PLACEHOLDERS = ["your-venmo", "yourvenmo"];

export function venmoIsOffered(s: { acceptVenmo?: boolean; venmoHandle?: string }): boolean {
  if (s.acceptVenmo === false) return false;
  const handle = (s.venmoHandle ?? "").trim().replace(/^@/, "").toLowerCase();
  return handle.length > 0 && !VENMO_PLACEHOLDERS.includes(handle);
}

export type OrderItem = {
  id: string;
  product_name: string;
  unit_price_cents: number;
  quantity: number;
  customization: string | null; // the customer's "make it yours" note
  // The colourway chosen at checkout. Copied onto the order rather
  // than referenced, so renaming a colourway can't rewrite history.
  color: string | null;
  line_total_cents: number;
};

export type Order = {
  id: string;
  order_number: string;
  created_at: string;
  dateLabel: string; // preformatted in the shop's timezone (avoids hydration drift)
  customer_name: string;
  // At least one of these three is present; none is guaranteed.
  customer_email: string | null;
  customer_phone: string | null;
  customer_instagram: string | null; // bare handle, no @
  address1: string;
  address2: string | null;
  city: string;
  state: string;
  zip: string;
  country: string;
  notes: string | null;
  subtotal_cents: number;
  shipping_cents: number;
  total_cents: number;
  payment_method: PaymentMethod;
  payment_status: PaymentStatus;
  paid_at: string | null;
  fulfillment_status: FulfillmentStatus;
  // Set when Polly clears a finished order off the board. The order keeps
  // every detail; it just stops competing for attention. null = on the board.
  archived_at: string | null;
  // Whether the customer's confirmation actually went out. null = email
  // isn't switched on, which is a setting rather than a fault.
  confirmation_email: "sent" | "failed" | "skipped" | null;
  // Only set on website card checkouts — see supabase/add-checkout-state.sql.
  // null for Venmo, manual orders, and anything created before it existed.
  checkout_state: CheckoutState | null;
  items: OrderItem[];
};

//   open       — on, or abandoned at, Stripe's payment page. Not a sale yet.
//   processing — checkout done, a bank payment still on its way. Don't ship.
//   failed     — that bank payment bounced. Stock already returned.
export type CheckoutState = "open" | "processing" | "failed";

// Page sections Polly can show/hide and reorder from the site editor.
// 'shop' is deliberately not hideable (it's a store) but can be moved.
//
// About and Contact used to be here. They are their own routes now, so
// there is nothing to order or hide — every page always has them in the
// nav. resolveSections filters unknown ids, so a settings row still
// listing them is harmless.
export const SECTION_IDS = ["hero", "shop"] as const;
export type SectionId = (typeof SECTION_IDS)[number];

export type SectionSetting = {
  id: SectionId;
  show: boolean;
};

// ── photo display presets ───────────────────────────────────
// These drive CSS custom properties on the storefront root, so the admin
// and the shop always read the same source of truth. Keys are what land
// in site_settings; never store the raw CSS values.

// Shape of every product photo tile.
export const PHOTO_SHAPES = {
  square: { label: "Square", ratio: "1 / 1" },
  tall: { label: "Tall", ratio: "4 / 5" },
  wide: { label: "Wide", ratio: "4 / 3" },
} as const;
export type PhotoShape = keyof typeof PHOTO_SHAPES;

// cover = fill the tile, cropping the edges if the photo isn't that shape.
// contain = show the whole photo, with background around it.
export const PHOTO_FITS = {
  cover: { label: "Fill the frame", help: "Photos fill the tile. Edges may be trimmed." },
  contain: { label: "Show the whole photo", help: "Nothing is cut off. Leaves space around odd shapes." },
} as const;
export type PhotoFit = keyof typeof PHOTO_FITS;

// How many tiles per row, at phone / tablet / desktop. Fewer = bigger photos.
export const GRID_SIZES = {
  large: { label: "Large", cols: [1, 2, 3], help: "Fewer, bigger photos" },
  medium: { label: "Medium", cols: [2, 3, 4], help: "The original layout" },
  small: { label: "Small", cols: [2, 4, 5], help: "More pieces on screen at once" },
} as const;
export type GridSize = keyof typeof GRID_SIZES;

// How the hero image sits against the hero text. A collage wants width —
// squeezed into the side panel its individual pieces get too small to read.
export const HERO_LAYOUTS = {
  image: {
    label: "Just the collage",
    help: "No hero text at all — the collage leads straight into the collection.",
  },
  top: {
    label: "Full width, above the text",
    help: "The image is the first thing on the page. Best for a collage.",
  },
  side: {
    label: "Beside the text",
    help: "The original design. Good for one strong photo.",
  },
  band: {
    label: "Full width, under the text",
    help: "Best for a collage — it gets the whole width.",
  },
  background: {
    label: "Full width, text on top",
    help: "Boldest. Needs an image that isn't busy behind the words.",
  },
} as const;
export type HeroLayout = keyof typeof HERO_LAYOUTS;

// How much of the collage a phone shows.
//
// A wide collage on a narrow screen can only do one of two things: shrink
// until every bead is a speck, or show a taller slice of its middle. This
// picks which, and only below 640px — the desktop band is wide enough
// that nothing has to be given up there.
//
// Shapes rather than pixel heights, so the band scales with the phone and
// so a new collage of any shape still fills it exactly — no letterbox
// bars, no leftover gap, nothing to re-measure when she swaps the picture.
export const HERO_MOBILE_CROPS = {
  whole: {
    label: "Show all of it",
    help: "The band is exactly as tall as the picture. Make it skinnier or taller in Canva and the website follows.",
    ratio: null,
  },
  short: {
    label: "Short band",
    help: "A wide strip from the middle. Reaches the pieces fastest.",
    ratio: "3 / 2",
  },
  square: {
    label: "Square",
    help: "An even crop from the middle.",
    ratio: "1 / 1",
  },
  tall: {
    label: "Tall band",
    help: "Fills most of the screen. Trims the left and right edges.",
    ratio: "4 / 5",
  },
} as const;
export type HeroMobileCrop = keyof typeof HERO_MOBILE_CROPS;

// Hero banner height, phone / desktop.
// Two heights each: the first applies on phones, the second from tablet up.
// Nudged up ~10% in Aug 2026 — the owner wanted her collage a little taller
// without jumping a whole preset, since the gap between these is wide.
export const HERO_SIZES = {
  short: { label: "Short", heights: ["220px", "285px"] },
  medium: { label: "Medium", heights: ["300px", "375px"] },
  tall: { label: "Tall", heights: ["375px", "500px"] },
} as const;
export type HeroSize = keyof typeof HERO_SIZES;

// Accent colour presets. Keys are stored in site_settings; the hex
// values drive --coral at render time (hero script, tag pills, cart count).
export const ACCENTS = {
  coral: { label: "Coral", hex: "#E4573B" },
  pink: { label: "Pink", hex: "#E15E92" },
  sage: { label: "Sage", hex: "#6E7F49" },
  gold: { label: "Gold", hex: "#C79A3E" },
  blue: { label: "Blue", hex: "#3E9DB0" },
} as const;
export type AccentKey = keyof typeof ACCENTS;

// Shape of the JSONB `data` column on the single site_settings row.
export type SiteSettingsData = {
  brand: string;
  announce: string;
  freeShipOver: number; // dollars
  flatShip: number; // dollars
  venmoHandle: string; // shown on the orders page when chasing a Venmo payment
  // Whether checkout offers Venmo at all. Off means card only. Missing from
  // older settings rows, which read as on (see FALLBACK_SETTINGS).
  acceptVenmo: boolean;
  categories: string[];
  heroImageUrl: string | null; // Supabase Storage URL; null = beaded-strand illustration
  // An optional second collage for phones. A wide collage can only ever be
  // cropped or reduced to a thin strip on a narrow screen, so the real fix
  // is a differently-shaped picture rather than a cleverer rule.
  //
  // null means phones get heroImageUrl, exactly as before.
  heroImageMobileUrl: string | null;
  // Photo of the owner on the About page. null = the shop's illustration
  // and a nudge in the admin to upload one.
  aboutImageUrl: string | null;
  // Header logo. null = the sage "P" badge + letterspaced wordmark.
  // A logo usually already contains the shop name, so it replaces both.
  logoUrl: string | null;
  logoHeight: number; // px tall in the header; width scales to match
  // Per-field font overrides chosen in the site editor. Absent or
  // 'inherit' means the field keeps the design's own font.
  fonts: FontChoices;
  photoShape: PhotoShape;
  photoFit: PhotoFit;
  gridSize: GridSize;
  heroSize: HeroSize;
  heroLayout: HeroLayout;
  // 'contain' shows the whole image — what a collage needs. 'cover' fills
  // the frame and crops, which suits a single photo.
  heroFit: PhotoFit;
  // Phones only — see HERO_MOBILE_CROPS.
  heroMobileCrop: HeroMobileCrop;
  accent: AccentKey;
  sections: SectionSetting[];
  hero: HeroContent;
  shop: ShopContent;
  about: AboutContent;
  contact: ContactContent;
  customBox: CustomOrderContent;
  returns: ReturnsContent;
  emails: EmailContent;
};
