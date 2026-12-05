/**
 * Brand settings for the DROP web app (/app) and its "install to Home Screen" experience.
 *
 * Everything has a default in code, so the web app installs correctly before anyone opens Admin and without any
 * database row. Admin > Brand & web app saves overrides in app.settings (key "brand") and uploaded pictures in R2.
 */

export const BRAND_SLOTS = ["icon_192", "icon_512", "maskable_512", "apple_180"] as const;
export type BrandSlot = (typeof BRAND_SLOTS)[number];

export const SLOT_INFO: Record<BrandSlot, { size: number; label: string; fallback: string }> = {
  icon_192: { size: 192, label: "App icon 192", fallback: "/assets/favicon-192.png" },
  icon_512: { size: 512, label: "App icon 512", fallback: "/assets/icon-512.png" },
  maskable_512: { size: 512, label: "Adaptive icon 512 (Android)", fallback: "/assets/icon-maskable-512.png" },
  apple_180: { size: 180, label: "iPhone Home Screen icon", fallback: "/assets/apple-touch-icon.png" },
};

export const isSlot = (s: string): s is BrandSlot => (BRAND_SLOTS as readonly string[]).includes(s);

export const DISPLAY_MODES = ["standalone", "minimal-ui", "fullscreen"] as const;
export const ORIENTATIONS = ["any", "portrait"] as const;

export type BrandSettings = {
  name: string;
  short_name: string;
  description: string;
  theme_color: string;
  background_color: string;
  display: (typeof DISPLAY_MODES)[number];
  orientation: (typeof ORIENTATIONS)[number];
  install_prompt: boolean; // show our own "Install DROP" invitation
  /** slot -> { key (R2 object), version } for pictures an admin uploaded */
  icons: Partial<Record<BrandSlot, { key: string; version: number }>>;
  updated_at?: string | null;
};

export const DEFAULT_BRAND: BrandSettings = {
  name: "DROP",
  short_name: "DROP",
  description: "Book rides, send parcels and drive with DROP, right from your Home Screen.",
  theme_color: "#DD3315",
  background_color: "#FFFFFF",
  display: "standalone",
  orientation: "any",
  install_prompt: true,
  icons: {},
};

export const SCOPE = "/app/";
export const START_URL = "/app/?source=pwa";
export const APP_ID = "/app/";

const HEX = /^#[0-9a-fA-F]{6}$/;
const clean = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, max);

/** Turns whatever is saved into a complete, safe settings object. Anything unusable falls back to the default. */
export function brandFrom(value: unknown): BrandSettings {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const icons: BrandSettings["icons"] = {};
  const raw = (v.icons && typeof v.icons === "object" ? v.icons : {}) as Record<string, unknown>;
  for (const slot of BRAND_SLOTS) {
    const i = raw[slot] as { key?: unknown; version?: unknown } | undefined;
    if (i && typeof i.key === "string" && i.key) icons[slot] = { key: i.key, version: Math.max(1, Math.trunc(Number(i.version)) || 1) };
  }
  const name = clean(v.name, 45) || DEFAULT_BRAND.name;
  return {
    name,
    short_name: clean(v.short_name, 12) || (name.length <= 12 ? name : DEFAULT_BRAND.short_name),
    description: clean(v.description, 300) || DEFAULT_BRAND.description,
    theme_color: HEX.test(String(v.theme_color)) ? String(v.theme_color).toUpperCase() : DEFAULT_BRAND.theme_color,
    background_color: HEX.test(String(v.background_color)) ? String(v.background_color).toUpperCase() : DEFAULT_BRAND.background_color,
    display: (DISPLAY_MODES as readonly string[]).includes(String(v.display)) ? (v.display as BrandSettings["display"]) : DEFAULT_BRAND.display,
    orientation: (ORIENTATIONS as readonly string[]).includes(String(v.orientation)) ? (v.orientation as BrandSettings["orientation"]) : DEFAULT_BRAND.orientation,
    install_prompt: v.install_prompt !== false,
    icons,
  };
}

/** Validates what an admin sends. Returns the problems per field, or the clean settings. */
export function validateBrandInput(b: Record<string, unknown>): { errors: Record<string, string[]> } | { value: Omit<BrandSettings, "icons" | "updated_at"> } {
  const errors: Record<string, string[]> = {};
  const name = clean(b.name, 45);
  if (!name) errors.name = ["Enter the app name."];
  const short = clean(b.short_name, 12);
  if (!short) errors.short_name = ["Enter a short name (12 letters or fewer). It sits under the Home Screen icon."];
  else if (clean(b.short_name, 200).length > 12) errors.short_name = ["Keep the short name to 12 letters or fewer, or it gets cut off under the icon."];
  if (!HEX.test(String(b.theme_color ?? ""))) errors.theme_color = ["Choose the theme colour."];
  if (!HEX.test(String(b.background_color ?? ""))) errors.background_color = ["Choose the splash background colour."];
  const display = String(b.display ?? "standalone");
  if (!(DISPLAY_MODES as readonly string[]).includes(display)) errors.display = ["Choose how the app opens."];
  const orientation = String(b.orientation ?? "any");
  if (!(ORIENTATIONS as readonly string[]).includes(orientation)) errors.orientation = ["Choose the screen direction."];
  if (Object.keys(errors).length) return { errors };
  return {
    value: {
      name, short_name: short, description: clean(b.description, 300) || DEFAULT_BRAND.description,
      theme_color: String(b.theme_color).toUpperCase(), background_color: String(b.background_color).toUpperCase(),
      display: display as BrandSettings["display"], orientation: orientation as BrandSettings["orientation"],
      install_prompt: b.install_prompt !== false && b.install_prompt !== "false" && b.install_prompt !== 0,
    },
  };
}

/** Where the picture for a slot is served from: the uploaded one (cache-busted by version) or the bundled default. */
export function iconUrl(b: BrandSettings, slot: BrandSlot): string {
  const custom = b.icons[slot];
  return custom ? `/api/brand/icons/${slot}?v=${custom.version}` : SLOT_INFO[slot].fallback;
}

/** The web app manifest. start_url and scope stay inside /app/, which is what lets the browser offer installation. */
export function buildManifest(b: BrandSettings) {
  return {
    id: APP_ID,
    name: b.name,
    short_name: b.short_name,
    description: b.description,
    lang: "en-NG",
    dir: "ltr",
    start_url: START_URL,
    scope: SCOPE,
    display: b.display,
    display_override: b.display === "standalone" ? ["standalone", "minimal-ui"] : [b.display],
    orientation: b.orientation,
    theme_color: b.theme_color,
    background_color: b.background_color,
    categories: ["travel", "navigation", "transportation"],
    icons: [
      { src: iconUrl(b, "icon_192"), sizes: "192x192", type: "image/png", purpose: "any" },
      { src: iconUrl(b, "icon_512"), sizes: "512x512", type: "image/png", purpose: "any" },
      { src: iconUrl(b, "maskable_512"), sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Book a ride", short_name: "Book", url: "/app/?source=shortcut", icons: [{ src: iconUrl(b, "icon_192"), sizes: "192x192", type: "image/png" }] },
      { name: "Sign in", short_name: "Sign in", url: "/app/?source=shortcut&tab=login", icons: [{ src: iconUrl(b, "icon_192"), sizes: "192x192", type: "image/png" }] },
    ],
    prefer_related_applications: false,
  };
}

/** Pure: reads width and height from a PNG header. Returns null when it is not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || !sig.every((v, i) => bytes[i] === v)) return null;
  if (!(bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52)) return null; // IHDR
  const u32 = (o: number) => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
  return { width: u32(16), height: u32(20) };
}

export type ReadinessCheck = { ok: boolean; label: string; fix?: string };

/** What an installable web app needs, in plain words, for the checklist in Admin. */
export function readiness(b: BrandSettings, opts: { uploads: boolean }): ReadinessCheck[] {
  return [
    { ok: !!b.name && !!b.short_name, label: "App name and short name are set" },
    { ok: b.short_name.length <= 12, label: "Short name fits under the Home Screen icon", fix: "Use 12 letters or fewer." },
    { ok: true, label: "Opens inside /app/ (start page and scope match)" },
    { ok: true, label: "Icons for Android, iPhone and the install dialog are available" },
    { ok: true, label: b.icons.maskable_512 ? "Your own adaptive icon is set" : "Using the built-in adaptive icon" },
    { ok: opts.uploads || Object.keys(b.icons).length === 0, label: "Picture storage is ready for uploads", fix: "File uploads are not set up yet, so custom icons cannot be saved." },
  ];
}
