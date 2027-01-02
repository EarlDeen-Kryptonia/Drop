// DROP Places: plus codes, reading a pin, a known place replacing a provider's wrong pin, and the wiring. No database or network.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decodePlusCode, dropOverridden, isKind, normName, parseLocation, recoverPlusCode, searchText, type KnownPlace } from "../src/lib/known-places";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const near = (a: number, b: number, tol = 0.0002) => Math.abs(a - b) < tol;
const LOKOJA = { lat: 7.8, lng: 6.74 };

// The plus code on the passenger's screenshot is where Qube luxury lifestyle really is.
const qube = decodePlusCode("6FV8QPVG+8QM")!;
assert.ok(near(qube.lat, 7.793338) && near(qube.lng, 6.726922), JSON.stringify(qube));
const short = recoverPlusCode("QPVG+8QM, Lokoja", LOKOJA)!;
assert.ok(near(short.lat, qube.lat) && near(short.lng, qube.lng));
assert.equal(decodePlusCode("not a code"), null);

// What an admin may type.
assert.deepEqual(parseLocation("7.7933, 6.7269", LOKOJA), { lat: 7.7933, lng: 6.7269 });
assert.deepEqual(parseLocation("(7.7933 6.7269)", LOKOJA), { lat: 7.7933, lng: 6.7269 });
assert.ok(near(parseLocation("QPVG+8QM", LOKOJA)!.lat, 7.793338));
assert.ok(near(parseLocation("https://www.google.com/maps/place/Qube/@7.793338,6.726922,17z", LOKOJA)!.lng, 6.726922));
assert.equal(parseLocation("0,0", LOKOJA), null);
assert.equal(parseLocation("999, 6.7", LOKOJA), null);
assert.equal(parseLocation("", LOKOJA), null);

// Names and kinds.
assert.equal(normName("  Qube   Luxury-Lifestyle! "), "qube luxury lifestyle");
assert.equal(searchText("Qube luxury lifestyle", ["Qube"], "Lokoja"), "qube luxury lifestyle qube lokoja");
assert.ok(isKind("lounge") && !isKind("spaceship"));

// A provider's pin for a place DROP knows is dropped, so the wrong one (Mapbox put Qube 7.5 km away) never shows.
const known: KnownPlace[] = [{ id: 1, name: "Qube luxury lifestyle", kind: "lounge", aliases: ["Qube"], address: "Ibb Way", area: "Lokoja", lat: 7.793338, lng: 6.726922 }];
const mapbox = [
  { title: "Qube luxury lifestyle", subtitle: "Kogi State", lat: 7.8076, lng: 6.6599, distance_km: null },
  { title: "Qube Luxury Lifestyle Lokoja", subtitle: "", lat: 7.8, lng: 6.7, distance_km: null },
  { title: "Ibb Way", subtitle: "Lokoja", lat: 7.79, lng: 6.73, distance_km: null },
  { title: "Cube Hotel", subtitle: "", lat: 7.8, lng: 6.7, distance_km: null },
];
assert.deepEqual(dropOverridden(known, mapbox).map((h) => h.title), ["Ibb Way", "Cube Hotel"]);
assert.equal(dropOverridden([], mapbox).length, 4);

// Wiring.
const places = read("../src/routes/places.ts");
assert.match(places, /searchKnownPlaces\(c\.get\("db"\), q, near\)/);
assert.match(places, /dropOverridden\(known, l\)/);
assert.match(places, /Number\(!!b\.known\) - Number\(!!a\.known\)/);
assert.match(places, /places\/suggest/);
assert.match(places, /status, source, submitted_by\)\s+values \(\$1, \$2, '\{\}', \$3, \$4, \$5, \$6, 'pending'/);
const admin = read("../src/routes/admin-places.ts");
for (const r of ['"/admin/known-places"', '"/admin/known-places/:id"', '"/admin/known-places/import"']) assert.ok(admin.includes(r), r);
assert.match(read("../src/index.ts"), /adminPlacesRoutes/);
assert.match(read("../src/lib/permissions.ts"), /key: "known_places"/);
const mig = read("../../supabase/migrations/20270101000001_known_places.sql");
assert.match(mig, /enable row level security/);
assert.match(mig, /'Qube luxury lifestyle'.*7\.793338, 6\.726922/s);

const webApp = read("../public/app/app.js");
assert.match(webApp, /placeTitle\(hit\)/);
assert.match(webApp, /"\/places\/suggest"/);
assert.match(read("../public/admin/admin.js"), /perm: "known_places list"/);
assert.match(read("../../apps/drop/lib/screens/PassengerHomeScreen.dart"), /DriverApplicationApi\.suggestPlace\(/);
assert.match(read("../../apps/drop/lib/drop/screens/drop_route_screen.dart"), /dropPlaceIcon\(p\['kind'\]\)/);

console.log("known-places: all checks passed");
