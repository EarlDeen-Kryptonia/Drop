// Bank-change protection: pure logic plus checks that the routes and the web page keep the safeguards.
// No database or network. Run: npx tsx test/bank-protection.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_HOLD_HOURS, MAX_HOLD_HOURS, MAX_PASSWORD_FAILURES, MIN_HOLD_HOURS, holdHoursFrom, isLockedOut, maskAccount, waitText,
} from "../src/lib/bank-protection";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// Hold length: a usable setting is honoured, anything else is safe.
assert.equal(holdHoursFrom({ hold_hours: 24 }), 24);
assert.equal(holdHoursFrom({ hold_hours: 48 }), 48);
assert.equal(holdHoursFrom({ hold_hours: "72" }), 72);
assert.equal(holdHoursFrom(undefined), DEFAULT_HOLD_HOURS);
assert.equal(holdHoursFrom(null), DEFAULT_HOLD_HOURS);
assert.equal(holdHoursFrom({}), DEFAULT_HOLD_HOURS);
assert.equal(holdHoursFrom({ hold_hours: "soon" }), DEFAULT_HOLD_HOURS);
assert.equal(holdHoursFrom({ hold_hours: 0 }), MIN_HOLD_HOURS, "zero must not switch the hold off");
assert.equal(holdHoursFrom({ hold_hours: -5 }), MIN_HOLD_HOURS);
assert.equal(holdHoursFrom({ hold_hours: 100000 }), MAX_HOLD_HOURS);

// Password lock: the fifth wrong try locks, four do not.
assert.equal(isLockedOut(MAX_PASSWORD_FAILURES - 1), false);
assert.equal(isLockedOut(MAX_PASSWORD_FAILURES), true);
assert.equal(isLockedOut(0), false);

// Masking never shows more than the last four digits.
assert.equal(maskAccount("0123456789"), "••••6789");
assert.equal(maskAccount(" 0123 4567 89 "), "••••6789");
assert.equal(maskAccount(""), "");
assert.equal(maskAccount(null), "");
assert.ok(!maskAccount("0123456789").includes("012345"));

// Waiting text.
const t0 = new Date("2026-12-04T10:00:00Z");
assert.equal(waitText("2026-12-04T10:40:00Z", t0), "about 40 minutes");
assert.equal(waitText("2026-12-04T10:01:00Z", t0), "about 1 minute");
assert.equal(waitText("2026-12-05T10:00:00Z", t0), "about 24 hours");
assert.equal(waitText("2026-12-04T09:00:00Z", t0), "a moment");

// Routes keep the safeguards.
const banks = read("../src/routes/banks.ts");
assert.ok(/String\(b\.password/.test(banks) && /verifyPassword\(/.test(banks), "bank change must ask for the password");
assert.ok(banks.indexOf("verifyPassword(") < banks.lastIndexOf("resolveAccount(c, code, account)"), "password is checked before the bank lookup in the change route");
assert.ok(banks.includes("insert into app.bank_account_changes"), "a change goes on hold");
assert.ok(!/insert into app\.user_bank_accounts/.test(banks), "the route must never write the saved account directly");
assert.ok(banks.includes("alertBankChange"), "the driver is told");

const payouts = read("../src/routes/payouts.ts");
assert.ok(payouts.includes("pendingChange(db, me.id)") && payouts.includes("Payouts are paused"), "payout requests are refused while a change is on hold");
assert.ok(payouts.indexOf("pendingChange(db, me.id)") < payouts.indexOf("insert into app.withdraw_requests"), "hold is checked before the request is saved");

// Only the protection library may write the saved account.
const lib = read("../src/lib/bank-protection.ts");
assert.ok(lib.includes("insert into app.user_bank_accounts"));
assert.ok(lib.includes("activates_at <= now()"), "a change applies only after its hold is over");

// The migration: one waiting change per driver, hold default 24 hours.
const sql = read("../../supabase/migrations/20261216000001_bank_change_protection.sql");
assert.ok(/unique index[^;]*where status = 'pending'/.test(sql));
assert.ok(sql.includes('"hold_hours": 24'));

// The driver page asks for the password and shows the waiting change.
const app = read("../public/app/app.js");
assert.ok(app.includes("body.password = pw.value"));
assert.ok(app.includes("/bank/account/pending") && app.includes("Cancel this change"));

console.log("bank-protection: all checks passed");
