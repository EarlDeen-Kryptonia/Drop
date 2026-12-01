// Pure scheduled-ride rules, no database. Run: npx tsx test/scheduled.test.ts
import assert from "node:assert/strict";
import { activatesAt, canRelease, checkWindow, overlaps, settingsSchema, type ScheduledSettings } from "../src/lib/scheduled";

const S: ScheduledSettings = { enabled: true, min_notice_minutes: 30, max_days_ahead: 7, lead_minutes: 15, release_cutoff_minutes: 60, reminder_minutes: 60, max_per_rider: 3, driver_overlap_minutes: 90 };
const now = new Date("2026-12-01T10:00:00Z");
const inMin = (m: number) => new Date(now.getTime() + m * 60000);

const tests: [string, () => void][] = [
  ["pickup before the minimum notice is refused", () => {
    assert.match(checkWindow(S, inMin(29), now) ?? "", /30 minutes/);
    assert.equal(checkWindow(S, inMin(30), now), null);
  }],
  ["pickup beyond the maximum days is refused", () => {
    assert.equal(checkWindow(S, inMin(7 * 24 * 60), now), null);
    assert.match(checkWindow(S, inMin(7 * 24 * 60 + 1), now) ?? "", /7 day/);
  }],
  ["a past or invalid time is refused", () => {
    assert.ok(checkWindow(S, inMin(-5), now));
    assert.ok(checkWindow(S, new Date("nope"), now));
  }],
  ["booking is refused when scheduled rides are off", () => {
    assert.match(checkWindow({ ...S, enabled: false }, inMin(120), now) ?? "", /not available/);
  }],
  ["a driver can hand back until the cutoff, not after", () => {
    assert.equal(canRelease(S, inMin(61), now), true);
    assert.equal(canRelease(S, inMin(60), now), true);
    assert.equal(canRelease(S, inMin(59), now), false);
    assert.equal(canRelease({ ...S, release_cutoff_minutes: 0 }, inMin(1), now), true);
  }],
  ["a ride wakes up at the lead time", () => {
    assert.equal(activatesAt(S, inMin(120)).getTime(), inMin(105).getTime());
  }],
  ["two rides closer than the gap clash, at the gap they do not", () => {
    assert.equal(overlaps(S, inMin(100), inMin(189)), true);
    assert.equal(overlaps(S, inMin(100), inMin(190)), false);
    assert.equal(overlaps(S, inMin(190), inMin(100)), false);
  }],
  ["settings schema enforces ranges and ordering", () => {
    assert.ok(settingsSchema.safeParse(S).success);
    assert.ok(!settingsSchema.safeParse({ ...S, max_days_ahead: 31 }).success);
    assert.ok(!settingsSchema.safeParse({ ...S, min_notice_minutes: 5 }).success);
    assert.ok(!settingsSchema.safeParse({ ...S, lead_minutes: 30 }).success, "lead must be shorter than min notice");
    assert.ok(!settingsSchema.safeParse({ ...S, reminder_minutes: 15 }).success, "reminder must be before lead");
    assert.ok(!settingsSchema.safeParse({ ...S, max_per_rider: 0 }).success);
    assert.ok(settingsSchema.safeParse({ ...S, release_cutoff_minutes: 0 }).success);
  }],
];
let failed = 0;
for (const [name, fn] of tests) { try { fn(); console.log("ok -", name); } catch (e) { failed++; console.log("FAIL -", name, (e as Error).message); } }
if (failed) process.exit(1);
