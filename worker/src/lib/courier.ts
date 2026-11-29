import { z } from "zod";
import type { Client } from "pg";
import { decryptValue, encryptValue } from "./crypto";
import { hashCode, randomCode, sameText } from "./pickup";

/**
 * DROP Courier. A courier order is an ordinary ride request on a delivery-category ride type, plus parcel details
 * and a 4-digit delivery PIN. The recipient gives the PIN to the driver; the driver cannot complete the order without it.
 * Fares, payment and settlement all use the existing ride flow. Nothing here moves money.
 */

export type CourierSettings = {
  enabled: boolean;
  max_declared_value: number;
  max_stops: number;
  prohibited_items: string[];
  pin_max_attempts: number;
  pin_lock_minutes: number;
};

/** Starting points only. An administrator reviews and changes every one of these in Admin > DROP Courier. */
export const DEFAULT_PROHIBITED = [
  "Illegal goods or drugs",
  "Weapons, ammunition or explosives",
  "Flammable, toxic or other hazardous materials",
  "Live animals",
  "Cash, bank cards or negotiable instruments",
];

const clamp = (x: unknown, d: number, min: number, max: number) => {
  const n = Number(x);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
};

export function normaliseProhibited(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((x) => String(x ?? "").trim().slice(0, 120)).filter(Boolean))].slice(0, 40);
}

export async function courierSettings(db: Client): Promise<CourierSettings> {
  const v = ((await db.query("select value from app.settings where key = 'courier'")).rows[0]?.value ?? {}) as Record<string, unknown>;
  return {
    enabled: v.enabled !== false,
    max_declared_value: clamp(v.max_declared_value, 50000, 0, 100000000),
    max_stops: clamp(v.max_stops, 2, 0, 10),
    prohibited_items: Array.isArray(v.prohibited_items) ? normaliseProhibited(v.prohibited_items) : DEFAULT_PROHIBITED,
    pin_max_attempts: clamp(v.pin_max_attempts, 5, 3, 10),
    pin_lock_minutes: clamp(v.pin_lock_minutes, 10, 1, 120),
  };
}

export const settingsSchema = z.object({
  enabled: z.boolean(),
  max_declared_value: z.coerce.number().int().min(0, "Use 0 or more.").max(100000000, "That value is too high."),
  max_stops: z.coerce.number().int().min(0, "Use 0 to 10 stops.").max(10, "Use 0 to 10 stops."),
  prohibited_items: z.array(z.string()).max(40, "Use at most 40 items."),
  pin_max_attempts: z.coerce.number().int().min(3, "Use 3 to 10 tries.").max(10, "Use 3 to 10 tries."),
  pin_lock_minutes: z.coerce.number().int().min(1, "Use 1 to 120 minutes.").max(120, "Use 1 to 120 minutes."),
});

/** Nigerian numbers are accepted as 0803..., 234803... or +234803... and stored as +234803.... Other international numbers keep their digits. */
export function normalisePhone(raw: string): string | null {
  const s = raw.trim().replace(/[\s\-().]/g, "");
  if (!/^\+?\d{7,15}$/.test(s)) return null;
  if (/^0\d{10}$/.test(s)) return "+234" + s.slice(1);
  if (/^234\d{10}$/.test(s)) return "+" + s;
  if (s.startsWith("+")) return s;
  return null;
}

const phoneField = (label: string) =>
  z.string({ error: `${label} is required.` }).transform((v, ctx) => {
    const p = normalisePhone(v);
    if (!p) ctx.addIssue({ code: "custom", message: `Enter a valid phone number for the ${label.toLowerCase()}.` });
    return p ?? "";
  });

export const courierInput = z.object({
  delivery_type: z.enum(["building", "door"], { error: "Choose To building or To door." }),
  sender_phone: phoneField("Sender phone"),
  recipient_name: z.string({ error: "The recipient's name is required." }).trim().min(2, "The recipient's name is required.").max(80),
  recipient_phone: phoneField("Recipient phone"),
  parcel_description: z.string({ error: "Say what you are sending." }).trim().min(3, "Say what you are sending.").max(300),
  declared_value: z.coerce.number({ error: "Enter the value of the parcel." }).min(0, "The value cannot be negative.").max(100000000).default(0),
});
export type CourierInput = z.infer<typeof courierInput>;

/** Checks everything the Admin limits decide. Returns the first problem as a field and message, or null. */
export function checkCourierLimits(s: CourierSettings, input: CourierInput, stopCount: number): { field: string; message: string } | null {
  if (!s.enabled) return { field: "courier", message: "DROP Courier is not available right now." };
  if (input.declared_value > s.max_declared_value)
    return { field: "declared_value", message: `Parcels worth more than ${s.max_declared_value.toLocaleString("en-NG")} cannot be sent with DROP Courier.` };
  if (stopCount > s.max_stops) return { field: "stops", message: `A courier order can have up to ${s.max_stops} extra stop(s).` };
  return null;
}

const note = (db: Client, rideId: number, actor: number | null, event: string) =>
  db.query("insert into app.courier_events (ride_request_id, actor_id, event) values ($1, $2, $3)", [rideId, actor, event]);

/** Called inside the ride request transaction. Saves the parcel details and makes the delivery PIN. */
export async function createCourierOrder(db: Client, secret: string | undefined, rideId: number, input: CourierInput): Promise<void> {
  const pin = randomCode();
  const salt = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, "0")).join("");
  await db.query(
    `insert into app.courier_orders (ride_request_id, delivery_type, sender_phone, recipient_name, recipient_phone, parcel_description, declared_value, pin_enc, pin_hash, pin_salt)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [rideId, input.delivery_type, input.sender_phone, input.recipient_name, input.recipient_phone, input.parcel_description, input.declared_value,
      await encryptValue(pin, secret), await hashCode(pin, salt, rideId), salt],
  );
  await note(db, rideId, null, "created");
}

/** What the sender's app shows. The PIN is visible until the parcel is delivered (verified) and never leaves the Worker otherwise. */
export async function senderCourierView(db: Client, secret: string | undefined, rideId: number, status: string) {
  const row = (await db.query("select * from app.courier_orders where ride_request_id = $1", [rideId])).rows[0];
  if (!row) return null;
  const done = !!(row.verified_at || row.overridden_at);
  let pin: string | null = null;
  if (!done && ["searching", "accepted", "arrived", "in_progress"].includes(status)) {
    try { pin = await decryptValue(String(row.pin_enc), secret); } catch { pin = null; }
  }
  return {
    delivery_type: row.delivery_type, sender_phone: row.sender_phone, recipient_name: row.recipient_name, recipient_phone: row.recipient_phone,
    parcel_description: row.parcel_description, declared_value: Number(row.declared_value), delivery_pin: pin, delivered: done,
  };
}

/** The driver sees what they need to deliver. Never the PIN. The recipient is not always an app user, so the driver gets their name and number. */
export async function driverCourierView(db: Client, rideId: number) {
  const row = (await db.query("select * from app.courier_orders where ride_request_id = $1", [rideId])).rows[0];
  if (!row) return null;
  const done = !!(row.verified_at || row.overridden_at);
  return {
    delivery_type: row.delivery_type, recipient_name: row.recipient_name, recipient_phone: row.recipient_phone,
    parcel_description: row.parcel_description, declared_value: Number(row.declared_value),
    pin_required: !done, pin_verified: done,
    pin_locked: !!(row.locked_until && new Date(row.locked_until as string).getTime() > Date.now()),
  };
}

export type CourierVerify = { ok: true } | { ok: false; code: string; message: string; attempts_left?: number; retry_after_seconds?: number };

/** The driver types the recipient's PIN. One transaction with the row locked so two requests cannot both succeed. */
export async function verifyDeliveryPin(db: Client, rideId: number, driverId: number, entered: string): Promise<CourierVerify> {
  const s = await courierSettings(db);
  await db.query("begin");
  try {
    const ride = (await db.query("select status from app.ride_requests where id = $1 and driver_id = $2 for update", [rideId, driverId])).rows[0];
    if (!ride || ride.status !== "in_progress") { await db.query("rollback"); return { ok: false, code: "wrong_state", message: "Start the trip first, then ask the recipient for the PIN." }; }
    const row = (await db.query("select * from app.courier_orders where ride_request_id = $1 for update", [rideId])).rows[0];
    if (!row) { await db.query("rollback"); return { ok: false, code: "not_courier", message: "This is not a courier order." }; }
    if (row.verified_at || row.overridden_at) { await db.query("commit"); return { ok: true }; }
    const now = Date.now();
    if (row.locked_until && new Date(row.locked_until as string).getTime() > now) {
      await db.query("rollback");
      return { ok: false, code: "locked", message: "Too many wrong PINs. Try again shortly, or ask DROP support to authorise the delivery.", retry_after_seconds: Math.ceil((new Date(row.locked_until as string).getTime() - now) / 1000) };
    }
    if (Number(row.total_failed) >= s.pin_max_attempts * 3) {
      await db.query("rollback");
      return { ok: false, code: "locked_out", message: "This PIN is locked. Ask DROP support to authorise the delivery." };
    }
    if (sameText(await hashCode(entered, String(row.pin_salt), rideId), String(row.pin_hash))) {
      await db.query("update app.courier_orders set verified_at = now(), verified_by = $2, failed_attempts = 0 where ride_request_id = $1", [rideId, driverId]);
      await note(db, rideId, driverId, "pin_verified");
      await db.query("commit");
      return { ok: true };
    }
    const failed = Number(row.failed_attempts) + 1;
    const lock = failed >= s.pin_max_attempts;
    await db.query(
      `update app.courier_orders set failed_attempts = $2, total_failed = total_failed + 1,
              locked_until = case when $3 then now() + make_interval(mins => $4::int) else locked_until end where ride_request_id = $1`,
      [rideId, lock ? 0 : failed, lock, s.pin_lock_minutes],
    );
    await note(db, rideId, driverId, lock ? "pin_locked" : "pin_wrong");
    await db.query("commit");
    if (lock) return { ok: false, code: "locked", message: `Too many wrong PINs. Try again in ${s.pin_lock_minutes} minutes.`, retry_after_seconds: s.pin_lock_minutes * 60 };
    return { ok: false, code: "wrong_pin", message: "That PIN is not right. Check it with the recipient.", attempts_left: s.pin_max_attempts - failed };
  } catch (e) {
    await db.query("rollback").catch(() => {});
    throw e;
  }
}

/** True when this ride is a courier order whose PIN has not been verified or overridden. Used to block completion. */
export async function deliveryPinPending(db: Client, rideId: number, driverId: number): Promise<boolean> {
  const row = (await db.query(
    `select o.verified_at, o.overridden_at from app.courier_orders o join app.ride_requests r on r.id = o.ride_request_id
      where o.ride_request_id = $1 and r.driver_id = $2`, [rideId, driverId])).rows[0];
  return !!row && !row.verified_at && !row.overridden_at;
}

/** Admin authorises completion without the PIN (recipient unreachable, driver locked out). Logged by the caller too. */
export async function overrideDeliveryPin(db: Client, rideId: number, adminId: number): Promise<boolean> {
  const r = await db.query(
    `update app.courier_orders set overridden_at = now(), overridden_by = $2
      where ride_request_id = $1 and verified_at is null and overridden_at is null
        and exists (select 1 from app.ride_requests q where q.id = $1 and q.status in ('accepted', 'arrived', 'in_progress'))`,
    [rideId, adminId],
  );
  if (!r.rowCount) return false;
  await note(db, rideId, adminId, "override");
  return true;
}
