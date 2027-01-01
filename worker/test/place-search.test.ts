// Place search: the Mapbox response parser, the merge across providers, and the request it builds. No network.
// Run: npx tsx test/place-search.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mapboxHits, mapboxSearchUrl, mergeHits, type Hit } from "../src/lib/place-search";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const H = (title: string, lat: number, lng: number, subtitle = ""): Hit => ({ title, subtitle, lat, lng, distance_km: null });

// A street, a business with a full address, and two rows that cannot be used.
const sample = {
  features: [
    { geometry: { coordinates: [6.736439, 7.795428] }, properties: { name: "Ibb Way", feature_type: "street", place_formatted: "Lokoja 26, Kogi, Nigeria", coordinates: { latitude: 7.795428, longitude: 6.736439 } } },
    { geometry: { coordinates: [6.7331, 7.7812] }, properties: { name: "Big J's Lieu", name_preferred: "Big J's Lieu", feature_type: "poi", full_address: "Ibb Way, Lokoja, Kogi, Nigeria", place_formatted: "Lokoja, Kogi, Nigeria" } },
    { geometry: { coordinates: [0, 0] }, properties: { name: "Nowhere" } },
    { properties: { name: "No position" } },
    { geometry: { coordinates: [6.7, 7.7] }, properties: { name: "  ", feature_type: "poi" } },
  ],
};
const hits = mapboxHits(sample);
assert.equal(hits.length, 2);
assert.deepEqual(hits[0], { title: "Ibb Way", subtitle: "Lokoja 26, Kogi, Nigeria", lat: 7.795428, lng: 6.736439, distance_km: null });
assert.equal(hits[1].subtitle, "Ibb Way, Lokoja, Kogi, Nigeria"); // a business shows its full address
assert.deepEqual(mapboxHits(null), []);
assert.deepEqual(mapboxHits({ features: "x" }), []);

// Merge: priority order, same name or same spot dropped, capped.
const merged = mergeHits([[H("Ibb Way", 7.7954, 6.7364)], [H("IBB way", 7.8, 6.8), H("Ibb Way Junction", 7.79541, 6.73641), H("Philips Computers", 7.78, 6.73)]]);
assert.deepEqual(merged.map((h) => h.title), ["Ibb Way", "Philips Computers"]); // "IBB way" is the same name; "Ibb Way Junction" is the same spot
assert.equal(merged[0].title, "Ibb Way");
assert.equal(merged.some((h) => h.title === "IBB way"), false); // same name as the first
assert.equal(merged.some((h) => h.title === "Philips Computers"), true);
assert.equal(mergeHits([Array.from({ length: 20 }, (_, i) => H("Place " + i, 7 + i, 6))]).length, 8);

// The request: biased to the passenger, limited to one country, plain first and autocomplete as a second try, token last.
const u = new URL(mapboxSearchUrl("pk.test", "kingdom heirs", { lat: 7.78, lng: 6.73 }, "ng"));
assert.equal(u.pathname, "/search/searchbox/v1/forward");
assert.equal(u.searchParams.get("q"), "kingdom heirs");
assert.equal(u.searchParams.get("proximity"), "6.73,7.78");
assert.equal(u.searchParams.get("country"), "ng");
assert.equal(u.searchParams.has("auto_complete"), false);
assert.equal(new URL(mapboxSearchUrl("pk.test", "kin", null, "ng", true)).searchParams.get("auto_complete"), "true");
assert.match(route0(), /mapboxSearchUrl\(token, q, near, country, true\)/);
assert.equal(new URL(mapboxSearchUrl("pk.test", "x", null, "ng")).searchParams.has("proximity"), false);

function route0() { return read("../src/routes/places.ts"); }

// Wiring: Mapbox is tried first when it is the active provider, and the others still fill gaps.
const route = read("../src/routes/places.ts");
assert.match(route, /s\.active === "mapbox"/);
assert.match(route, /mapboxSearchToken/);
assert.match(route, /nominatim\.openstreetmap\.org/);
assert.match(route, /mergeHits\(lists\)/);

// The route says which provider answered, the admin connection test checks place search, and the map's own search box
// uses DROP's place search instead of the phone's street-address geocoder.
assert.match(route, /sources\.mapbox = "http_"/);
assert.match(read("../src/routes/maps.ts"), /Place search is NOT working/);
const home = read("../../apps/drop/lib/screens/PassengerHomeScreen.dart");
assert.match(home, /DriverApplicationApi\.searchPlaces\(q, latitude: bias\.latitude/);
assert.doesNotMatch(home, /locationFromAddress/);
assert.match(read("../../apps/drop/lib/components/DropMap.dart"), /setStyleImportConfigProperty\('basemap', key, true\)/);

console.log("place-search: all checks passed");
