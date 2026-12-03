import { strict as assert } from "node:assert";
import { computeFare } from "../src/lib/fare";
import { applyScheduledFee, pickScheduledRule, type ScheduledRule } from "../src/lib/scheduled-pricing";
import { riderReceipt } from "../src/lib/receipt";

const svc = { base_fare: 500, minimum_fare: 1000, minimum_distance: 1, per_distance: 100, per_minute_drive: 10 };
const rule = (o: Partial<ScheduledRule>): ScheduledRule => ({ id: 1, region_id: 1, service_id: null, percent: 0, flat_fee: 0, ...o });

// Most specific wins, never stacked.
const regionWide = rule({ id: 1, percent: 10 });
const forType = rule({ id: 2, service_id: 7, flat_fee: 200 });
assert.equal(pickScheduledRule([regionWide, forType], 7)?.id, 2);
assert.equal(pickScheduledRule([regionWide, forType], 3)?.id, 1);
assert.equal(pickScheduledRule([forType], 3), null);
assert.equal(pickScheduledRule([], 3), null);

const base = computeFare(svc, 11, 20, 150); // trip 500 + 1000 + 200 = 1700, +150 extras = 1850
assert.equal(base.total, 1850);

// No rule, or a zero rule, leaves the fare untouched.
assert.equal(applyScheduledFee(base, null), base);
assert.equal(applyScheduledFee(base, rule({})), base);

// Percent applies to the trip fare only (not the extras); flat fee is added on top; both combine.
const pct = applyScheduledFee(base, rule({ percent: 10 }));
assert.equal(pct.scheduled_fee, 170);
assert.equal(pct.total, 2020);
const flat = applyScheduledFee(base, rule({ flat_fee: 300 }));
assert.equal(flat.scheduled_fee, 300);
assert.equal(flat.total, 2150);
const both = applyScheduledFee(base, rule({ percent: 10, flat_fee: 300 }));
assert.equal(both.scheduled_fee, 470);
assert.equal(both.total, 2320);

// A discount lowers the fare, but never below the extras.
const disc = applyScheduledFee(base, rule({ percent: -10 }));
assert.equal(disc.scheduled_fee, -170);
assert.equal(disc.total, 1680);
const floor = applyScheduledFee(base, rule({ percent: -90, flat_fee: 0 }));
assert.ok(floor.total >= base.options_total);

// Rounds to 2 decimals.
const rounded = applyScheduledFee(computeFare(svc, 11, 20), rule({ percent: 3.33 }));
assert.equal(rounded.scheduled_fee, Math.round(1700 * 3.33) / 100);

// Receipt shows a separate line and the lines still add up to the stored fare.
const ride = (b: object & { total: number }) => ({ id: 9, fare: b.total, currency: "NGN", status: "completed", distance: 11, distance_unit: "km", duration_minutes: 20, fare_breakdown: b });
const r1 = riderReceipt(ride(both));
assert.equal(r1.lines.find((l) => l.label === "Scheduled booking")?.amount, 470);
assert.equal(r1.lines.reduce((s, l) => s + l.amount, 0), both.total);
const r2 = riderReceipt(ride(disc));
assert.equal(r2.lines.find((l) => l.label === "Scheduled booking discount")?.amount, -170);
assert.equal(r2.lines.reduce((s, l) => s + l.amount, 0), disc.total);
// Minimum-fare trips still reconcile.
const minB = applyScheduledFee(computeFare(svc, 0.5, 1, 0), rule({ flat_fee: 250 }));
assert.equal(minB.minimum_fare_applied, true);
const r3 = riderReceipt(ride(minB));
assert.equal(r3.lines.reduce((s, l) => s + l.amount, 0), minB.total);

console.log("scheduled-pricing ok");
