// Brand settings and the installable web app. No database or network. Run: npx tsx test/brand-pwa.test.ts
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { DEFAULT_BRAND, brandFrom, buildManifest, iconUrl, pngSize, validateBrandInput, SCOPE, START_URL } from "../src/lib/brand";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// Defaults are complete and installable with nothing saved.
for (const v of [undefined, null, {}, "x", 5]) {
  const b = brandFrom(v);
  assert.equal(b.name, "DROP"); assert.equal(b.display, "standalone"); assert.equal(b.install_prompt, true);
}
const m = buildManifest(DEFAULT_BRAND);
assert.equal(m.scope, SCOPE); assert.ok(m.start_url.startsWith(SCOPE) && START_URL.startsWith(SCOPE), "start page inside scope");
assert.ok(m.icons.some((i) => i.sizes === "192x192" && i.purpose === "any"));
assert.ok(m.icons.some((i) => i.sizes === "512x512" && i.purpose === "any"));
assert.ok(m.icons.some((i) => i.sizes === "512x512" && i.purpose === "maskable"));
assert.ok(m.short_name.length <= 12 && m.theme_color === "#DD3315");
for (const i of m.icons) if (i.src.startsWith("/assets/")) assert.ok(existsSync(new URL(`../public${i.src}`, import.meta.url)), `bundled icon exists: ${i.src}`);

// Bad saved values fall back; good ones are kept.
const odd = brandFrom({ theme_color: "red", display: "browser", orientation: "sideways", short_name: "", name: "Xpress Ride", icons: { icon_192: { key: "", version: 2 }, nope: { key: "a" } } });
assert.equal(odd.theme_color, "#DD3315"); assert.equal(odd.display, "standalone"); assert.equal(odd.orientation, "any");
assert.equal(odd.short_name, "Xpress Ride"); assert.deepEqual(odd.icons, {});
assert.equal(iconUrl(brandFrom({ icons: { icon_512: { key: "brand/a.png", version: 3 } } }), "icon_512"), "/api/brand/icons/icon_512?v=3");

// Admin input.
assert.ok("errors" in validateBrandInput({ name: "", short_name: "", theme_color: "x", background_color: "#fff" }));
const tooLong = validateBrandInput({ name: "DROP", short_name: "A very long short name", theme_color: "#dd3315", background_color: "#ffffff" });
assert.ok("errors" in tooLong && tooLong.errors.short_name);
const ok = validateBrandInput({ name: "DROP", short_name: "DROP", theme_color: "#dd3315", background_color: "#ffffff", install_prompt: false });
assert.ok("value" in ok && ok.value.theme_color === "#DD3315" && ok.value.install_prompt === false);

// PNG header reading.
const png = new Uint8Array(24); png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 2, 0, 0, 0, 2, 0]);
assert.deepEqual(pngSize(png), { width: 512, height: 512 });
assert.equal(pngSize(new Uint8Array(30)), null);

// Wiring.
const html = read("../public/app/index.html");
assert.ok(html.includes('rel="manifest" href="/api/brand/manifest.webmanifest"') && html.includes("apple-mobile-web-app-capable") && html.includes("/app/pwa.js"));
assert.equal((html.match(/data-install-card/g) || []).length, 2, "install card on both Help screens");
const sw = read("../public/app/sw.js");
assert.ok(sw.includes('indexOf("/api/") === 0') && sw.includes('req.method !== "GET"'), "service worker never caches live data or writes");
assert.ok(existsSync(new URL("../public/app/offline.html", import.meta.url)));
const routes = read("../src/routes/brand.ts");
assert.ok(routes.includes('guard("brand edit")') && routes.includes("pngSize"), "icon uploads are admin-only and size-checked");
assert.ok(read("../src/lib/permissions.ts").includes('key: "brand"'));
assert.ok(read("../public/admin/admin.js").includes("pageBrand"));

console.log("brand-pwa: all checks passed");
