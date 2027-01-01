// Nearby cars on the passenger map: privacy and switch behaviour. No database or network.
// Run: npx tsx test/nearby-drivers.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { blur, carLabel, nearbyCars, nearbyMapSettings } from "../src/lib/nearby-drivers";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// A fake database: settings by key, and the rows the nearby query would return.
function fakeDb(settings: Record<string, unknown>, rows: Record<string, unknown>[] = []) {
  const calls: { sql: string; args: unknown[] }[] = [];
  return {
    calls,
    query: async (sql: string, args: unknown[] = []) => {
      calls.push({ sql, args });
      if (sql.includes("from app.settings")) return { rows: settings[String(args[0])] === undefined ? [] : [{ value: settings[String(args[0])] }] };
      return { rows };
    },
  } as never;
}

// Positions are blurred to about 11 m.
assert.equal(blur(6.524379123), 6.5244);
assert.equal(blur(3.379206999), 3.3792);

// Labels hold steady within a day, differ between drivers and between days, and never carry the user id.
const a = await carLabel(41, "2026-12-09"), b = await carLabel(41, "2026-12-09");
assert.equal(a, b);
assert.notEqual(a, await carLabel(42, "2026-12-09"));
assert.notEqual(a, await carLabel(41, "2026-12-10"));
assert.match(a, /^[0-9a-f]{12}$/);

// Settings: on by default, capped at 50.
assert.deepEqual(await nearbyMapSettings(fakeDb({})), { enabled: true, max: 20 });
assert.deepEqual(await nearbyMapSettings(fakeDb({ nearby_drivers_map_enabled: 0, nearby_drivers_map_max: 999 })), { enabled: false, max: 50 });

// Switched off, or max 0: no query for cars at all.
const off = fakeDb({ nearby_drivers_map_enabled: 0 }, [{ id: 1 }]);
assert.deepEqual(await nearbyCars(off, { lat: 6.5, lng: 3.3 }), { enabled: false, cars: [], radius_m: 5000 });
assert.equal((off as never as { calls: { sql: string }[] }).calls.some((c) => c.sql.includes("app.users")), false);
assert.deepEqual(await nearbyCars(fakeDb({ nearby_drivers_map_max: 0 }, [{ id: 1 }]), { lat: 6.5, lng: 3.3 }), { enabled: true, cars: [], radius_m: 5000 });

// On: only the safe fields come back, positions blurred, heading cleaned.
const on = fakeDb({}, [
  { id: 7, latitude: 6.524379, longitude: 3.379206, current_heading: 90.4, service_id: 3, category: "car", map_icon_key: null },
  { id: 8, latitude: 6.5, longitude: 3.3, current_heading: 0, service_id: 4, category: "bike", map_icon_key: "bike" },
]);
const r = await nearbyCars(on, { lat: 6.5, lng: 3.3, serviceId: 3 });
assert.equal(r.cars.length, 2);
assert.deepEqual(Object.keys(r.cars[0]).sort(), ["heading", "id", "lat", "lng", "map_icon", "service_id"]);
assert.equal(r.cars[0].lat, 6.5244);
assert.equal(r.cars[0].heading, 90);
assert.equal(r.cars[0].map_icon, "car");
assert.equal(r.cars[1].heading, null);
assert.equal(JSON.stringify(r).includes('"id":7'), false);
const q = (on as never as { calls: { sql: string; args: unknown[] }[] }).calls.find((c) => c.sql.includes("app.users"))!;
assert.equal(q.args[4], 3);
for (const must of ["u.is_online", "u.is_available", "p.status = 'approved'", "interval '2 minutes'", "st_dwithin"]) assert.ok(q.sql.includes(must), must);

// Route and admin wiring keep their safeguards.
const rides = read("../src/routes/rides.ts"), admin = read("../src/routes/admin-catalog.ts");
assert.ok(rides.includes('"/ride/nearby-drivers"') && rides.includes("...mw"));
assert.ok(admin.includes("nearby-drivers-settings") && admin.includes('guard("ride_order edit")'));
assert.equal(admin.includes("z.coerce.boolean()"), false, "the string 'false' would read as true");

// Cars stay on the map while "Finding your driver" is showing, on the web app and in the mobile app.
assert.match(read("../public/app/app.js"), /activeTrip\.status === "searching"/);
assert.match(read("../../apps/drop/lib/screens/PassengerHomeScreen.dart"), /bool get _searchingNow/);

// The search area ring: the backend says how wide the area is, and both apps draw it while searching.
assert.match(read("../src/routes/rides.ts"), /radius_m: r\.radius_m/);
assert.match(read("../public/app/app.js"), /drawSearchRing\(from/);
assert.match(read("../../apps/drop/lib/screens/PassengerHomeScreen.dart"), /ring: _searchRing/);

console.log("nearby-drivers: all checks passed");