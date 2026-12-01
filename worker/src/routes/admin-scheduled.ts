import { Hono } from "hono";
import type { AppEnv } from "../env";
import { guard, audit } from "../lib/permissions";
import { readBody, validationFailed } from "../lib/legacy";
import { scheduledSettings, settingsSchema, noteScheduled } from "../lib/scheduled";

export const adminScheduledRoutes = new Hono<AppEnv>();

adminScheduledRoutes.get("/admin/scheduled-settings", ...guard("scheduled_rides list"), async (c) => c.json({ data: await scheduledSettings(c.get("db")) }));

adminScheduledRoutes.put("/admin/scheduled-settings", ...guard("scheduled_rides edit"), async (c) => {
  const p = settingsSchema.safeParse(await readBody(c));
  if (!p.success) return validationFailed(c, { scheduled_rides: [p.error.issues[0].message] });
  await c.get("db").query("insert into app.settings (key, value) values ('scheduled_rides', $1::jsonb) on conflict (key) do update set value = excluded.value", [JSON.stringify(p.data)]);
  await audit(c, "scheduled_settings.update", "scheduled_rides", p.data);
  return c.json({ status: true, data: p.data });
});

/** Upcoming scheduled rides. "At risk" = nobody has claimed it and it starts dispatching soon. */
adminScheduledRoutes.get("/admin/scheduled-rides", ...guard("scheduled_rides list"), async (c) => {
  const db = c.get("db");
  const ss = await scheduledSettings(db);
  const rows = (await db.query(
    `select r.id, r.scheduled_at, r.pickup_address, r.dropoff_address, r.fare, r.currency, r.driver_id, r.scheduled_claimed_at,
            p.display_name as rider_name, d.display_name as driver_name, s.name as service_name
       from app.ride_requests r join app.users p on p.id = r.rider_id left join app.users d on d.id = r.driver_id
       left join app.services s on s.id = r.service_id
      where r.status = 'scheduled' order by r.scheduled_at limit 200`)).rows;
  const now = Date.now();
  return c.json({
    data: rows.map((r) => {
      const at = new Date(r.scheduled_at as string).getTime();
      return {
        id: Number(r.id), scheduled_at: r.scheduled_at, pickup: r.pickup_address, dropoff: r.dropoff_address, fare: Number(r.fare), currency: r.currency,
        rider: r.rider_name, driver: r.driver_name, service: r.service_name, claimed: r.driver_id != null,
        at_risk: r.driver_id == null && at - now < (ss.lead_minutes + 60) * 60000,
      };
    }),
    settings: ss,
  });
});

/** Cancel a waiting scheduled ride (support action). Free for the rider. */
adminScheduledRoutes.post("/admin/scheduled-rides/:id/cancel", ...guard("scheduled_rides edit"), async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ status: false, message: "Ride not found." }, 404);
  const db = c.get("db");
  const r = await db.query("update app.ride_requests set status = 'cancelled', cancelled_by = 'admin', cancelled_at = now() where id = $1 and status = 'scheduled'", [id]);
  if (!r.rowCount) return c.json({ status: false, message: "This ride is not waiting any more." }, 409);
  await noteScheduled(db, id, c.get("user").id, "cancelled");
  await audit(c, "scheduled_ride.cancel", `ride:${id}`, {});
  return c.json({ status: true, message: "The scheduled ride was cancelled." });
});
