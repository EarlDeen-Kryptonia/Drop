import { z } from "zod";
import type { Client } from "pg";
import type { Bindings } from "../env";
import { issuePickupCode } from "./pickup";
import { notify } from "./push-delivery";
import { pushNearbyDrivers, pushRideEvent } from "./push";
import { getSetting } from "./driver-application";

/**
 * Scheduled rides. A scheduled ride waits in status 'scheduled'. A driver may claim it ahead of time. At pickup time minus the
 * lead time a claimed ride becomes 'accepted' and an unclaimed one starts normal dispatch ('searching'). Payment is unchanged.
 */

export type ScheduledSettings = {
  enabled: boolean;
  min_notice_minutes: number;
  max_days_ahead: number;
  lead_minutes: number;
  release_cutoff_minutes: number;
  reminder_minutes: number;
  max_per_rider: number;
  driver_overlap_minutes: number;
};

const clamp = (x: unknown, d: number, min: number, max: number) => {
  const n = Number(x);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d;
};

export async function scheduledSettings(db: Client): Promise<ScheduledSettings> {
  const v = ((await db.query("select value from app.settings where key = 'scheduled_rides'")).rows[0]?.value ?? {}) as Record<string, unknown>;
  const min_notice = clamp(v.min_notice_minutes, 30, 10, 1440);
  const lead = Math.min(clamp(v.lead_minutes, 15, 5, 120), min_notice - 1);
  return {
    enabled: v.enabled !== false,
    min_notice_minutes: min_notice,
    max_days_ahead: clamp(v.max_days_ahead, 7, 1, 30),
    lead_minutes: lead,
    release_cutoff_minutes: clamp(v.release_cutoff_minutes, 60, 0, 1440),
    reminder_minutes: Math.max(clamp(v.reminder_minutes, 60, 10, 1440), lead + 1),
    max_per_rider: clamp(v.max_per_rider, 3, 1, 10),
    driver_overlap_minutes: clamp(v.driver_overlap_minutes, 90, 30, 360),
  };
}

export const settingsSchema = z
  .object({
    enabled: z.boolean(),
    min_notice_minutes: z.coerce.number().int().min(10, "Use 10 to 1440 minutes.").max(1440, "Use 10 to 1440 minutes."),
    max_days_ahead: z.coerce.number().int().min(1, "Use 1 to 30 days.").max(30, "Use 1 to 30 days."),
    lead_minutes: z.coerce.number().int().min(5, "Use 5 to 120 minutes.").max(120, "Use 5 to 120 minutes."),
    release_cutoff_minutes: z.coerce.number().int().min(0, "Use 0 to 1440 minutes.").max(1440, "Use 0 to 1440 minutes."),
    reminder_minutes: z.coerce.number().int().min(10, "Use 10 to 1440 minutes.").max(1440, "Use 10 to 1440 minutes."),
    max_per_rider: z.coerce.number().int().min(1, "Use 1 to 10.").max(10, "Use 1 to 10."),
    driver_overlap_minutes: z.coerce.number().int().min(30, "Use 30 to 360 minutes.").max(360, "Use 30 to 360 minutes."),
  })
  .refine((s) => s.lead_minutes < s.min_notice_minutes, { message: "The lead time must be shorter than the minimum notice.", path: ["lead_minutes"] })
  .refine((s) => s.reminder_minutes > s.lead_minutes, { message: "The reminder must come before the lead time starts.", path: ["reminder_minutes"] });

/** Is this pickup time allowed to be booked? Returns a message when it is not. Pure, so it is tested without a database. */
export function checkWindow(s: ScheduledSettings, at: Date, now: Date = new Date()): string | null {
  if (!s.enabled) return "Scheduled rides are not available right now.";
  if (!Number.isFinite(at.getTime())) return "Choose a pickup date and time.";
  const mins = (at.getTime() - now.getTime()) / 60000;
  if (mins < s.min_notice_minutes) return `Book at least ${s.min_notice_minutes} minutes ahead.`;
  if (mins > s.max_days_ahead * 24 * 60) return `You can book up to ${s.max_days_ahead} day(s) ahead.`;
  return null;
}

/** A claimed ride may be handed back only until the cutoff before pickup. */
export function canRelease(s: ScheduledSettings, scheduledAt: Date, now: Date = new Date()): boolean {
  return (scheduledAt.getTime() - now.getTime()) / 60000 >= s.release_cutoff_minutes;
}

/** When the sweep wakes a ride up. */
export const activatesAt = (s: ScheduledSettings, scheduledAt: Date) => new Date(scheduledAt.getTime() - s.lead_minutes * 60000);

/** Two claimed rides conflict when their pickups are closer together than the driver-overlap window. */
export function overlaps(s: ScheduledSettings, a: Date, b: Date): boolean {
  return Math.abs(a.getTime() - b.getTime()) < s.driver_overlap_minutes * 60000;
}

const note = (db: Client, rideId: number, actor: number | null, event: string) =>
  db.query("insert into app.scheduled_ride_events (ride_request_id, actor_id, event) values ($1, $2, $3)", [rideId, actor, event]);
export { note as noteScheduled };

const whenText = (d: unknown, tz = "Africa/Lagos") =>
  new Intl.DateTimeFormat("en-NG", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(d as string));

export const rideWhen = whenText;

/** Runs every minute: wake rides at lead time and send reminders. Each ride is handled in its own transaction. */
/** How long a scheduled ride waits for the passenger's other ride to end before it is cancelled as missed. */
export const MISSED_GRACE_MINUTES = 20;

export async function sweepScheduled(db: Client, env: Bindings) {
  const s = await scheduledSettings(db);
  const out = { activated_with_driver: 0, activated_unclaimed: 0, fell_through: 0, reminders: 0, missed: 0 };
  const expiry = await getSetting(db, "ride_request_expiry_seconds", 120);

  const due = (await db.query(
    `select id from app.ride_requests where status = 'scheduled' and scheduled_at - make_interval(mins => $1::int) <= now() order by scheduled_at limit 50`,
    [s.lead_minutes])).rows;
  for (const { id } of due) {
    const rideId = Number(id);
    let outcome: "driver" | "unclaimed" | "fell" | null = null;
    let riderId = 0, driverId = 0;
    try {
      await db.query("begin");
      const r = (await db.query("select * from app.ride_requests where id = $1 and status = 'scheduled' for update skip locked", [rideId])).rows[0];
      if (!r) { await db.query("rollback"); continue; }
      riderId = Number(r.rider_id);
      // A passenger can only be on one ride at a time. If they are still on another ride, wait; if the pickup time passed long ago, give up.
      const busy = (await db.query("select 1 from app.ride_requests where rider_id = $1 and status in ('searching','accepted','arrived','in_progress') limit 1", [riderId])).rowCount;
      if (busy) {
        if (new Date(r.scheduled_at as string).getTime() > Date.now() - MISSED_GRACE_MINUTES * 60000) { await db.query("rollback"); continue; }
        await db.query("update app.ride_requests set status = 'cancelled', cancelled_by = 'system', cancelled_at = now(), cancel_reason = 'Passenger was still on another ride' where id = $1", [rideId]);
        await note(db, rideId, null, "cancelled");
        await db.query("commit");
        out.missed++;
        const vars = { when: whenText(r.scheduled_at) };
        await notify(db, env, { key: "passenger.scheduled_missed", userIds: [riderId], rideId, vars }).catch(() => {});
        if (r.driver_id) await notify(db, env, { key: "driver.scheduled_missed", userIds: [Number(r.driver_id)], rideId, vars }).catch(() => {});
        continue;
      }
      let assign = r.driver_id ? Number(r.driver_id) : 0;
      if (assign) {
        // The claiming driver must still be free: not on another ride, still allowed to drive.
        await db.query("savepoint claim");
        try {
          const ok = (await db.query(
            `update app.ride_requests set status = 'accepted', accepted_at = now(), scheduled_activated_at = now() where id = $1 and status = 'scheduled'
               and exists (select 1 from app.driver_profiles p join app.users u on u.id = p.user_id where p.user_id = $2 and p.status = 'approved' and u.status = 'active')
             returning id`, [rideId, assign])).rowCount;
          if (!ok) { await db.query("rollback to savepoint claim"); assign = 0; outcome = "fell"; }
        } catch (e) {
          if ((e as { code?: string }).code === "23505") { await db.query("rollback to savepoint claim"); assign = 0; outcome = "fell"; } else throw e;
        }
      }
      if (assign) {
        await db.query("update app.users set is_available = false where id = $1", [assign]);
        await issuePickupCode(db, env.SETTINGS_ENCRYPTION_KEY, rideId);
        await note(db, rideId, null, "activated_with_driver");
        outcome = "driver"; driverId = assign;
      } else {
        if (r.driver_id) { driverId = Number(r.driver_id); await note(db, rideId, null, "driver_fell_through"); }
        await db.query(
          `update app.ride_requests set status = 'searching', driver_id = null, scheduled_claimed_at = null, scheduled_activated_at = now(),
                  expires_at = now() + make_interval(secs => $2) where id = $1`, [rideId, expiry]);
        await note(db, rideId, null, "activated_unclaimed");
        outcome ??= "unclaimed";
      }
      await db.query("commit");
    } catch (e) {
      await db.query("rollback").catch(() => {});
      console.error("scheduled activation", rideId, (e as Error).message);
      continue;
    }
    if (outcome === "driver") {
      out.activated_with_driver++;
      await pushRideEvent(db, env, riderId, "accepted", rideId).catch(() => {});
      await notify(db, env, { key: "driver.scheduled_starting", userIds: [driverId], rideId, data: { type: "ride", event: "scheduled_starting", ride_id: String(rideId) } }).catch(() => {});
    } else {
      out.activated_unclaimed++;
      if (outcome === "fell") {
        out.fell_through++;
        await notify(db, env, { key: "driver.scheduled_cancelled_by_system", userIds: [driverId], rideId }).catch(() => {});
      }
      await pushNearbyDrivers(db, env, rideId);
    }
  }

  const remind = (await db.query(
    `update app.ride_requests set schedule_reminder_sent_at = now()
      where status = 'scheduled' and schedule_reminder_sent_at is null and scheduled_at - make_interval(mins => $1::int) <= now()
      returning id, rider_id, driver_id, scheduled_at, pickup_address`, [s.reminder_minutes])).rows;
  for (const r of remind) {
    out.reminders++;
    const vars = { when: whenText(r.scheduled_at), pickup_location: String(r.pickup_address ?? "") };
    await notify(db, env, { key: "passenger.scheduled_reminder", userIds: [Number(r.rider_id)], rideId: Number(r.id), vars, data: { type: "ride", event: "scheduled_reminder", ride_id: String(r.id) } }).catch(() => {});
    if (r.driver_id) await notify(db, env, { key: "driver.scheduled_reminder", userIds: [Number(r.driver_id)], rideId: Number(r.id), vars, data: { type: "ride", event: "scheduled_reminder", ride_id: String(r.id) } }).catch(() => {});
    await note(db, Number(r.id), null, "reminder");
  }
  return out;
}
