// Pure courier rules, no database. Run: npx tsx test/courier.test.ts
import assert from "node:assert/strict";
import { checkCourierLimits, courierInput, DEFAULT_PROHIBITED, normalisePhone, normaliseProhibited, settingsSchema, type CourierSettings } from "../src/lib/courier";

const S: CourierSettings = { enabled: true, max_declared_value: 50000, max_stops: 2, prohibited_items: DEFAULT_PROHIBITED, pin_max_attempts: 5, pin_lock_minutes: 10 };
const good = { delivery_type: "door", sender_phone: "08031234567", recipient_name: "Ada Obi", recipient_phone: "+2348091234567", parcel_description: "Documents in an envelope", declared_value: 10000 };

const tests: [string, () => void][] = [
  ["Nigerian phone formats are normalised", () => {
    assert.equal(normalisePhone("0803 123 4567"), "+2348031234567");
    assert.equal(normalisePhone("2348031234567"), "+2348031234567");
    assert.equal(normalisePhone("+2348031234567"), "+2348031234567");
    assert.equal(normalisePhone("abc"), null);
    assert.equal(normalisePhone("123"), null);
  }],
  ["a complete order is accepted", () => {
    const p = courierInput.safeParse(good);
    assert.ok(p.success);
    assert.equal(p.data.sender_phone, "+2348031234567");
  }],
  ["missing parcel description, recipient or bad phone is rejected", () => {
    assert.ok(!courierInput.safeParse({ ...good, parcel_description: "" }).success);
    assert.ok(!courierInput.safeParse({ ...good, recipient_name: "" }).success);
    assert.ok(!courierInput.safeParse({ ...good, recipient_phone: "12" }).success);
    assert.ok(!courierInput.safeParse({ ...good, delivery_type: "roof" }).success);
    assert.ok(!courierInput.safeParse({ ...good, declared_value: -1 }).success);
  }],
  ["declared value above the Admin cap is refused, at the cap is fine", () => {
    const over = courierInput.parse({ ...good, declared_value: 50001 });
    assert.equal(checkCourierLimits(S, over, 0)?.field, "declared_value");
    assert.equal(checkCourierLimits(S, courierInput.parse({ ...good, declared_value: 50000 }), 0), null);
  }],
  ["extra stops above the Admin maximum are refused", () => {
    const o = courierInput.parse(good);
    assert.equal(checkCourierLimits(S, o, 3)?.field, "stops");
    assert.equal(checkCourierLimits(S, o, 2), null);
  }],
  ["courier switched off refuses every order", () => {
    assert.equal(checkCourierLimits({ ...S, enabled: false }, courierInput.parse(good), 0)?.field, "courier");
  }],
  ["prohibited list is trimmed, de-duplicated and capped", () => {
    assert.deepEqual(normaliseProhibited([" Live animals ", "Live animals", "", "Cash"]), ["Live animals", "Cash"]);
    assert.equal(normaliseProhibited(Array.from({ length: 100 }, (_, i) => "x" + i)).length, 40);
    assert.deepEqual(normaliseProhibited("nope"), []);
  }],
  ["settings schema enforces ranges", () => {
    const ok = { enabled: true, max_declared_value: 1000, max_stops: 2, prohibited_items: [], pin_max_attempts: 5, pin_lock_minutes: 10 };
    assert.ok(settingsSchema.safeParse(ok).success);
    assert.ok(!settingsSchema.safeParse({ ...ok, max_stops: 11 }).success);
    assert.ok(!settingsSchema.safeParse({ ...ok, pin_max_attempts: 2 }).success);
    assert.ok(!settingsSchema.safeParse({ ...ok, max_declared_value: -5 }).success);
  }],
];
let failed = 0;
for (const [name, fn] of tests) { try { fn(); console.log("ok -", name); } catch (e) { failed++; console.log("FAIL -", name, (e as Error).message); } }
if (failed) process.exit(1);
