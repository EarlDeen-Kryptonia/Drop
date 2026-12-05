import { Hono } from "hono";
import type { Context } from "hono";
import type { AppEnv } from "../env";
import { connectDb } from "../db";
import { audit, guard } from "../lib/permissions";
import { readBody, validationFailed } from "../lib/legacy";
import { sniff } from "../lib/files";
import {
  BRAND_SLOTS, DEFAULT_BRAND, SLOT_INFO, brandFrom, buildManifest, iconUrl, isSlot, pngSize, readiness, validateBrandInput,
  type BrandSettings,
} from "../lib/brand";

/** Public: what the browser needs to install the web app. Admin: the settings page. */
export const brandRoutes = new Hono<AppEnv>();
export const adminBrandRoutes = new Hono<AppEnv>();

const MAX_ICON_BYTES = 512 * 1024;

/** Reads the saved brand. The web app must still install when the database is slow or down, so any failure means defaults. */
async function loadBrandSafe(c: Context<AppEnv>): Promise<BrandSettings> {
  try {
    const db = await connectDb(c.env.HYPERDRIVE.connectionString);
    try {
      const row = (await db.query("select value, updated_at from app.settings where key = 'brand'")).rows[0];
      return row ? { ...brandFrom(row.value), updated_at: row.updated_at ? new Date(row.updated_at).toISOString() : null } : DEFAULT_BRAND;
    } finally {
      c.executionCtx.waitUntil(db.end().catch(() => undefined));
    }
  } catch {
    return DEFAULT_BRAND;
  }
}

const publicView = (b: BrandSettings) => ({
  name: b.name, short_name: b.short_name, theme_color: b.theme_color, background_color: b.background_color,
  install_prompt: b.install_prompt, display: b.display,
  icons: { icon_192: iconUrl(b, "icon_192"), icon_512: iconUrl(b, "icon_512"), maskable_512: iconUrl(b, "maskable_512"), apple_180: iconUrl(b, "apple_180") },
});

/** Settings the page reads at start-up (theme colour, install invitation on or off). */
brandRoutes.get("/brand", async (c) => {
  const b = await loadBrandSafe(c);
  return c.json({ data: publicView(b) }, 200, { "Cache-Control": "public, max-age=300" });
});

brandRoutes.get("/brand/manifest.webmanifest", async (c) => {
  const b = await loadBrandSafe(c);
  return new Response(JSON.stringify(buildManifest(b)), {
    headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
});

/** An uploaded picture. With none uploaded, send the browser to the bundled default. */
brandRoutes.get("/brand/icons/:slot", async (c) => {
  const slot = c.req.param("slot");
  if (!isSlot(slot)) return c.json({ message: "Not found", status: 404 }, 404);
  const b = await loadBrandSafe(c);
  const custom = b.icons[slot];
  if (custom && c.env.DOCS) {
    const obj = await c.env.DOCS.get(custom.key);
    if (obj) return new Response(obj.body, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
  }
  return c.redirect(SLOT_INFO[slot].fallback, 302);
});

// ---------- Admin ----------

const adminView = (b: BrandSettings, uploads: boolean) => ({
  settings: {
    name: b.name, short_name: b.short_name, description: b.description, theme_color: b.theme_color,
    background_color: b.background_color, display: b.display, orientation: b.orientation, install_prompt: b.install_prompt,
  },
  icons: BRAND_SLOTS.map((slot) => ({ slot, label: SLOT_INFO[slot].label, size: SLOT_INFO[slot].size, custom: !!b.icons[slot], url: iconUrl(b, slot) })),
  readiness: readiness(b, { uploads }),
  manifest_url: "/api/brand/manifest.webmanifest",
  uploads_ready: uploads,
});

async function loadForAdmin(c: Context<AppEnv>): Promise<BrandSettings> {
  const row = (await c.get("db").query("select value from app.settings where key = 'brand'")).rows[0];
  return row ? brandFrom(row.value) : DEFAULT_BRAND;
}

const save = (c: Context<AppEnv>, b: BrandSettings) =>
  c.get("db").query(
    "insert into app.settings (key, value) values ('brand', $1::jsonb) on conflict (key) do update set value = excluded.value",
    [JSON.stringify(b)]);

adminBrandRoutes.get("/admin/brand", ...guard("brand list"), async (c) => c.json(adminView(await loadForAdmin(c), !!c.env.DOCS)));

adminBrandRoutes.put("/admin/brand", ...guard("brand edit"), async (c) => {
  const parsed = validateBrandInput(await readBody(c));
  if ("errors" in parsed) return validationFailed(c, parsed.errors);
  const current = await loadForAdmin(c);
  const next: BrandSettings = { ...current, ...parsed.value };
  await save(c, next);
  await audit(c, "brand_settings", "brand", { name: next.name, theme_color: next.theme_color, display: next.display });
  return c.json({ message: "Saved. Phones pick up the change within a few minutes.", ...adminView(next, !!c.env.DOCS) });
});

/** Upload one icon: raw PNG bytes, exactly the size the slot needs. The admin page makes the four sizes from one picture. */
adminBrandRoutes.put("/admin/brand/icons/:slot", ...guard("brand edit"), async (c) => {
  const slot = c.req.param("slot");
  if (!isSlot(slot)) return c.json({ message: "Unknown icon", status: 404 }, 404);
  if (!c.env.DOCS) return c.json({ message: "File uploads are not set up yet.", status: 503 }, 503);
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.length === 0) return validationFailed(c, { image: ["No file received."] });
  if (bytes.length > MAX_ICON_BYTES) return c.json({ message: "That picture is too large (512 KB maximum).", status: 413 }, 413);
  if (sniff(bytes)?.type !== "image/png") return c.json({ message: "Icons must be PNG pictures.", status: 415 }, 415);
  const dim = pngSize(bytes);
  const want = SLOT_INFO[slot].size;
  if (!dim || dim.width !== want || dim.height !== want)
    return c.json({ message: `${SLOT_INFO[slot].label} must be exactly ${want} x ${want} pixels.`, status: 422 }, 422);
  const current = await loadForAdmin(c);
  const old = current.icons[slot];
  const key = `brand/${slot}-${crypto.randomUUID()}.png`;
  await c.env.DOCS.put(key, bytes, { httpMetadata: { contentType: "image/png" } });
  const next: BrandSettings = { ...current, icons: { ...current.icons, [slot]: { key, version: (old?.version ?? 0) + 1 } } };
  await save(c, next);
  if (old) await c.env.DOCS.delete(old.key).catch(() => undefined);
  await audit(c, "brand_icon_upload", slot, {});
  return c.json({ message: "Icon saved.", ...adminView(next, true) });
});

/** Put every picture back to the built-in DROP icons. */
adminBrandRoutes.delete("/admin/brand/icons", ...guard("brand edit"), async (c) => {
  const current = await loadForAdmin(c);
  const next: BrandSettings = { ...current, icons: {} };
  await save(c, next);
  if (c.env.DOCS) for (const i of Object.values(current.icons)) if (i) await c.env.DOCS.delete(i.key).catch(() => undefined);
  await audit(c, "brand_icons_reset", "brand", {});
  return c.json({ message: "Back to the built-in icons.", ...adminView(next, !!c.env.DOCS) });
});
