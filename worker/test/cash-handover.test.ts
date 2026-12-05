// Cash handover: pure logic plus checks that the routes keep their safeguards. No database or network.
// Run: npx tsx test/cash-handover.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cashState, cashView } from "../src/lib/cash-handover";
import { paymentView } from "../src/lib/dispatch";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// State: only a finished cash trip can be pending or collected.
assert.equal(cashState({ status: "completed", paid_with: "cash" }), "pending");
assert.equal(cashState({ status: "completed", paid_with: "cash", cash_collected_at: "2026-12-05T10:00:00Z" }), "collected");
assert.equal(cashState({ status: "completed", paid_with: "wallet" }), "not_cash");
assert.equal(cashState({ status: "in_progress", paid_with: null }), "not_cash");
assert.equal(cashState({ status: "cancelled", paid_with: "cash" }), "not_cash");
assert.equal(cashState({ status: "completed", paid_with: "cash", cash_collected_at: undefined }), "pending", "column missing before the migration = not confirmed");
assert.equal(cashView({ status: "completed", paid_with: "cash" }).collected_at, null);
assert.equal(cashView({ status: "completed", paid_with: "cash", cash_collected_at: "x" }).collected_at, "x");

// Admin sees the same truth.
const pay = (collected: unknown) => paymentView({ status: "completed", payment_method: "cash", paid_with: "cash", cash_collected_at: collected }, null);
assert.equal(pay(null).status, "cash_with_driver");
assert.match(pay(null).note ?? "", /does not record/);
assert.equal(pay("2026-12-05T10:00:00Z").status, "cash_collected");

// Driver route: own finished cash trip only, idempotent, tells the passenger, survives a missing column.
const dr = read("../src/routes/driver-rides.ts");
const i = dr.indexOf("/cash-collected");
assert.ok(i > 0, "route exists");
const route = dr.slice(i, i + 2600);
assert.ok(route.includes("driver_id = $2") && route.includes("paid_with !== \"cash\""), "only the driver of a cash trip");
assert.ok(route.includes("cash_collected_at is null"), "second tap changes nothing");
assert.ok(route.includes("pushRideEvent") && route.includes("cash_collected"), "passenger is told");
assert.ok(route.includes("42703"), "works before the migration is applied");
assert.ok(!/wallet|postToWallet/i.test(route), "no money moves here");

// Passenger route: only their own trip.
const rr = read("../src/routes/rides.ts");
assert.ok(rr.includes('"/ride/:id/payment"') && /rider_id = \$2/.test(rr.slice(rr.indexOf('"/ride/:id/payment"'), rr.indexOf('"/ride/:id/payment"') + 500)));

// Migration is additive and optional.
const sql = read("../../supabase/migrations/20261217000001_cash_handover.sql");
assert.ok(/add column if not exists cash_collected_at/.test(sql) && !/drop |delete |update /i.test(sql));

// The apps.
const driverApp = read("../../apps/drop/lib/driver/screens/DriverHomeScreen.dart");
assert.ok(driverApp.includes("cashCollected") && driverApp.includes("DropCashCollectPanel"), "driver screen has the confirmation");
const pax = read("../../apps/drop/lib/screens/PassengerHomeScreen.dart");
assert.ok(pax.includes("DropCashPaidCard") && pax.includes("ridePayment"), "passenger screen follows the driver");

// The web app (/app) does the same on both sides.
const web = read("../public/app/app.js");
assert.ok(web.includes('"/driver/rides/" + d.id + "/cash-collected"') && web.includes("Cash collected"), "web driver can confirm the cash");
assert.ok(web.includes('"/ride/" + t.id + "/payment"') && web.includes("Cash paid") && web.includes("watchCash(t)"), "web passenger follows the driver");
assert.ok(web.includes('t.paid_with !== "cash"'), "web passenger notice is for cash trips only");
assert.ok(read("../public/app/app.css").includes("prefers-reduced-motion") && read("../public/app/app.css").includes(".cash-toast"));

console.log("cash-handover: all checks passed");
