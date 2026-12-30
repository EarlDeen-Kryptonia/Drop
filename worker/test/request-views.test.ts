// Drivers viewing a ride request: what the passenger is told. No database or network.
// Run: npx tsx test/request-views.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MAX_VIEWER_PHOTOS, recordViews, viewersOf, viewingEnabled } from "../src/lib/request-views";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

function fakeDb(settings: Record<string, unknown>, rows: Record<string, unknown>[] = [], failViews = false) {
  const calls: { sql: string; args: unknown[] }[] = [];
  return {
    calls,
    query: async (sql: string, args: unknown[] = []) => {
      calls.push({ sql, args });
      if (sql.includes("from app.settings")) return { rows: settings[String(args[0])] === undefined ? [] : [{ value: settings[String(args[0])] }] };
      if (failViews && sql.includes("ride_request_views")) throw new Error('relation "app.ride_request_views" does not exist');
      return { rows };
    },
  } as never;
}
const calls = (d: unknown) => (d as { calls: { sql: string; args: unknown[] }[] }).calls;

// Switch: on by default, off when set to 0.
assert.equal(await viewingEnabled(fakeDb({})), true);
assert.equal(await viewingEnabled(fakeDb({ drivers_viewing_enabled: 0 })), false);

// Off: the passenger is told nothing and no viewer query runs.
const off = fakeDb({ drivers_viewing_enabled: 0 }, [{ id: 1 }]);
assert.equal(await viewersOf(off, 5), null);
assert.equal(calls(off).some((c) => c.sql.includes("ride_request_views")), false);

// On: count is every viewer, photos are capped at three, and a driver without a photo is null.
const key = (n: number) => `drivers/${n}/photo-12345678-1234-1234-1234-123456789abc.jpg`;
const rows = [1, 2, 3, 4, 5].map((n) => ({ id: n, profile_image_key: n === 2 ? null : key(n) }));
const v = await viewersOf(fakeDb({}, rows), 9);
assert.ok(v);
assert.equal(v.count, 5);
assert.equal(v.photos.length, MAX_VIEWER_PHOTOS);
assert.equal(v.photos[1], null);
assert.match(String(v.photos[0]), /\/api\/users\/1\/profile-photo\?v=/);

// Nobody yet.
assert.deepEqual(await viewersOf(fakeDb({}, []), 9), { count: 0, photos: [] });

// The result carries only a count and photo links: no names, ratings or positions leak through.
assert.deepEqual(Object.keys(v).sort(), ["count", "photos"]);
const q = calls(fakeDb({}, rows)); void q;
const sqlOf = async () => { const d = fakeDb({}, rows); await viewersOf(d, 9); return calls(d).find((c) => c.sql.includes("ride_request_views"))!.sql; };
const sql = await sqlOf();
assert.ok(/is_online/.test(sql) && /make_interval/.test(sql), "only online drivers seen recently count");
assert.ok(!/first_name|last_name|latitude|longitude|rating/.test(sql), "the query does not even read names or positions");

// A failing table (migration not applied yet) never breaks the passenger's screen or the driver's list.
assert.equal(await viewersOf(fakeDb({}, rows, true), 9), null);
await recordViews(fakeDb({}, [], true), 3, [1, 2]);

// Recording: one batched write, only real ids, nothing when empty, bound parameters.
const rec = fakeDb({});
await recordViews(rec, 7, [4, 4, 5, -1, 0, Number.NaN]);
const w = calls(rec).filter((c) => c.sql.includes("insert into app.ride_request_views"));
assert.equal(w.length, 1);
assert.deepEqual(w[0].args, [7, [4, 5]]);
const none = fakeDb({});
await recordViews(none, 7, []);
assert.equal(calls(none).length, 0);

// Wiring: the driver poll stamps what it returns (only for drivers taking standard requests), the passenger status carries it,
// and the admin page can switch it.
const dr = read("../src/routes/driver-rides.ts");
assert.ok(/if \(preferences\.accepts_standard\) await recordViews\(db, me\.id/.test(dr));
assert.ok(/viewersOf\(c\.get\("db"\)/.test(read("../src/routes/rides.ts")));
assert.ok(/viewing_enabled/.test(read("../src/routes/admin-catalog.ts")) && /viewing_enabled/.test(read("../public/admin/admin.js")));
assert.match(read("../../supabase/migrations/20261230000001_ride_request_views.sql"), /enable row level security/);

console.log("request-views: all checks passed");
