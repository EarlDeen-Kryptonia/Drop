// Cancellation reasons: which reasons are offered, which hold the fee for an admin, the fee-due rule, and the
// "table not applied yet" fallback. No database or network. Run: npx tsx test/cancel-reasons.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanNote, holdsFee, logCancellation, reasonByCode, reasonText, reasonsFor, type Reason } from "../src/lib/cancel-reasons";
import { cancellationFeeDue } from "../src/lib/ride-settlement";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const R = (code: string, fault: Reason["fault"], stage: Reason["stage"] = "any", audience: Reason["audience"] = "rider"): Reason =>
  ({ id: 1, audience, stage, code, label: code.replace(/_/g, " "), fault, sort: 0, active: true });

// A fake database that answers the reasons query from a list, honouring audience and stage like the SQL does.
function fakeDb(all: Reason[], opts: { fee?: number; throwCode?: string } = {}) {
  const inserts: unknown[][] = [];
  return {
    inserts,
    query: async (sql: string, args: unknown[] = []) => {
      if (opts.throwCode) throw Object.assign(new Error("boom"), { code: opts.throwCode });
      if (sql.includes("from app.cancel_reasons")) return { rows: all.filter((r) => r.active && r.audience === args[0] && (r.stage === args[1] || r.stage === "any")) };
      if (sql.includes("from app.services")) return { rows: [{ cancellation_fee: opts.fee ?? 0 }] };
      if (sql.includes("insert into app.ride_cancellations")) { inserts.push(args); return { rows: [] }; }
      return { rows: [] };
    },
  } as never;
}

const all = [
  R("wait_too_long", "none", "searching"),
  R("driver_asked_money", "driver", "accepted"),
  R("unsafe", "safety", "accepted"),
  R("plans_changed", "rider"),
  R("rider_not_there", "rider", "accepted", "driver"),
];

// Stage and audience decide what is offered.
assert.deepEqual((await reasonsFor(fakeDb(all), "rider", "searching")).map((r) => r.code), ["wait_too_long", "plans_changed"]);
assert.deepEqual((await reasonsFor(fakeDb(all), "rider", "accepted")).map((r) => r.code), ["driver_asked_money", "unsafe", "plans_changed"]);
assert.deepEqual((await reasonsFor(fakeDb(all), "driver", "accepted")).map((r) => r.code), ["rider_not_there"]);

// A code that is hidden, from the other audience, at the wrong stage, or malformed counts as "no reason picked".
assert.equal(await reasonByCode(fakeDb(all), "rider", "searching", "unsafe"), null);
assert.equal(await reasonByCode(fakeDb(all), "rider", "accepted", "rider_not_there"), null);
assert.equal(await reasonByCode(fakeDb(all), "rider", "accepted", "x; drop table"), null);
assert.equal(await reasonByCode(fakeDb(all), "rider", "accepted", 5), null);
assert.equal((await reasonByCode(fakeDb(all), "rider", "accepted", "unsafe"))?.code, "unsafe");

// Only driver-fault and safety reasons hold the fee; the passenger's own reasons are charged as normal.
assert.equal(holdsFee(R("a", "driver")), true);
assert.equal(holdsFee(R("a", "safety")), true);
assert.equal(holdsFee(R("a", "rider")), false);
assert.equal(holdsFee(R("a", "none")), false);
assert.equal(holdsFee(null), false);

// Notes are tidied and capped; the stored text keeps the label.
assert.equal(cleanNote("  too   slow \n"), "too slow");
assert.equal(cleanNote("x".repeat(500))?.length, 200);
assert.equal(cleanNote("   "), null);
assert.equal(cleanNote(7), null);
assert.equal(reasonText(R("plans_changed", "rider"), "later", null), "plans changed: later");
assert.equal(reasonText(null, null, "Cancelled by passenger"), "Cancelled by passenger");

// Fee due: nothing before a driver, nothing inside the free window, the fee once past it or once the driver arrived.
const longAgo = new Date(Date.now() - 600_000).toISOString(), justNow = new Date().toISOString();
assert.equal(await cancellationFeeDue(fakeDb([], { fee: 500 }), { service_id: 1, driver_id: null, accepted_at: null }, 120), 0);
assert.equal(await cancellationFeeDue(fakeDb([], { fee: 500 }), { service_id: 1, driver_id: 9, accepted_at: justNow }, 120), 0);
assert.equal(await cancellationFeeDue(fakeDb([], { fee: 500 }), { service_id: 1, driver_id: 9, accepted_at: longAgo }, 120), 500);
assert.equal(await cancellationFeeDue(fakeDb([], { fee: 500 }), { service_id: 1, driver_id: 9, accepted_at: justNow, status_before: "arrived" }, 120), 500);
assert.equal(await cancellationFeeDue(fakeDb([], { fee: 0 }), { service_id: 1, driver_id: 9, accepted_at: longAgo }, 120), 0);

// Table not applied yet: reasons come back empty and logging never throws, so cancelling still works.
assert.deepEqual(await reasonsFor(fakeDb(all, { throwCode: "42P01" }), "rider", "searching"), []);
await logCancellation(fakeDb(all, { throwCode: "42P01" }), { rideId: 1, actor: "rider", userId: 2, picked: null, note: null, stage: "searching" });

// A held fee is logged as pending review and nothing is recorded as unpaid.
const db = fakeDb(all);
await logCancellation(db, { rideId: 7, actor: "rider", userId: 3, picked: R("unsafe", "safety", "accepted"), note: null, stage: "accepted", feeDue: 500, hold: true });
const row = (db as never as { inserts: unknown[][] }).inserts[0];
assert.equal(row[11], "pending");
assert.equal(row[8], 500);
assert.equal(row[10], 0);

// Wiring: the routes use the helpers, the passenger never receives the fault flag, and the admin can review fees.
const rides = read("../src/routes/rides.ts"), drv = read("../src/routes/driver-rides.ts"), adm = read("../src/routes/admin-catalog.ts");
assert.match(rides, /\/ride\/cancel-info/);
assert.match(rides, /holdsFee\(/);
assert.doesNotMatch(rides.slice(rides.indexOf("/ride/cancel-info"), rides.indexOf("/ride/cancel-info") + 1500), /fault/);
assert.match(drv, /\/driver\/cancel-reasons/);
assert.match(drv, /logIt\(\)/);
assert.match(adm, /\/admin\/cancellations\/:id\/fee/);
assert.match(read("../../supabase/migrations/20261231000001_cancel_reasons.sql"), /enable row level security/i);

console.log("cancel-reasons: all checks passed");
