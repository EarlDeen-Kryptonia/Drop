import type { Client } from "pg";
import { z } from "zod";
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

/* ---------- Scheduled ride price rules ---------- */

const ruleSchema = z.object({
  region_id: z.coerce.number().int().positive(),
  service_id: z.coerce.number().int().positive().nullable().optional(),
  percent: z.coerce.number().min(-90, "A discount cannot be more than 90%.").max(300, "The percentage cannot be more than 300%."),
  flat_fee: z.coerce.number().min(0, "The flat fee cannot be negative.").max(1_000_000),
  status: z.boolean().optional(),
  note: z.string().trim().max(200).nullable().optional(),
});

const ruleSelect = `select r.id, r.region_id, g.name as region_name, g.currency, r.service_id, s.name as service_name, r.percent, r.flat_fee, r.status, r.note, r.updated_at
  from app.scheduled_price_rules r join app.regions g on g.id = r.region_id left join app.services s on s.id = r.service_id`;

const ruleOut = (r: Record<string, unknown>) => ({
  id: Number(r.id), region_id: Number(r.region_id), region: r.region_name, currency: r.currency,
  service_id: r.service_id == null ? null : Number(r.service_id), service: r.service_name ?? null,
  percent: Number(r.percent), flat_fee: Number(r.flat_fee), status: Boolean(r.status), note: r.note ?? null, updated_at: r.updated_at,
});

/** A rule's ride type must belong to the rule's region, and only one rule may exist per region/ride type. */
async function checkRule(db: Client, d: z.infer<typeof ruleSchema>, ignoreId?: number): Promise<string | null> {
  if (d.percent === 0 && d.flat_fee === 0) return "Set a percentage or a flat fee.";
  if (!(await db.query("select 1 from app.regions where id = $1", [d.region_id])).rowCount) return "That region does not exist.";
  if (d.service_id != null && !(await db.query("select 1 from app.services where id = $1 and region_id = $2", [d.service_id, d.region_id])).rowCount) return "That ride type is not in this region.";
  const dup = await db.query("select id from app.scheduled_price_rules where region_id = $1 and service_id is not distinct from $2 and ($3::bigint is null or id <> $3)", [d.region_id, d.service_id ?? null, ignoreId ?? null]);
  if (dup.rowCount) return d.service_id == null ? "This region already has a rule for all ride types. Edit it instead." : "This ride type already has a rule. Edit it instead.";
  return null;
}

adminScheduledRoutes.get("/admin/scheduled-price-rules", ...guard("scheduled_rides list"), async (c) => {
  const rows = (await c.get("db").query(`${ruleSelect} order by g.name, s.name nulls first`)).rows;
  return c.json({ data: rows.map(ruleOut) });
});

adminScheduledRoutes.post("/admin/scheduled-price-rules", ...guard("scheduled_rides edit"), async (c) => {
  const p = ruleSchema.safeParse(await readBody(c));
  if (!p.success) return validationFailed(c, { rule: [p.error.issues[0].message] });
  const db = c.get("db");
  const bad = await checkRule(db, p.data);
  if (bad) return validationFailed(c, { rule: [bad] });
  const id = (await db.query(
    "insert into app.scheduled_price_rules (region_id, service_id, percent, flat_fee, status, note) values ($1,$2,$3,$4,$5,$6) returning id",
    [p.data.region_id, p.data.service_id ?? null, p.data.percent, p.data.flat_fee, p.data.status ?? true, p.data.note || null])).rows[0].id;
  await audit(c, "scheduled_price_rule.create", `rule:${id}`, p.data);
  const row = (await db.query(`${ruleSelect} where r.id = $1`, [id])).rows[0];
  return c.json({ status: true, message: "The price rule was saved.", data: ruleOut(row) });
});

adminScheduledRoutes.put("/admin/scheduled-price-rules/:id", ...guard("scheduled_rides edit"), async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ status: false, message: "Rule not found." }, 404);
  const p = ruleSchema.safeParse(await readBody(c));
  if (!p.success) return validationFailed(c, { rule: [p.error.issues[0].message] });
  const db = c.get("db");
  if (!(await db.query("select 1 from app.scheduled_price_rules where id = $1", [id])).rowCount) return c.json({ status: false, message: "Rule not found." }, 404);
  const bad = await checkRule(db, p.data, id);
  if (bad) return validationFailed(c, { rule: [bad] });
  await db.query(
    "update app.scheduled_price_rules set region_id=$2, service_id=$3, percent=$4, flat_fee=$5, status=$6, note=$7, updated_at=now() where id=$1",
    [id, p.data.region_id, p.data.service_id ?? null, p.data.percent, p.data.flat_fee, p.data.status ?? true, p.data.note || null]);
  await audit(c, "scheduled_price_rule.update", `rule:${id}`, p.data);
  const row = (await db.query(`${ruleSelect} where r.id = $1`, [id])).rows[0];
  return c.json({ status: true, message: "The price rule was updated.", data: ruleOut(row) });
});

adminScheduledRoutes.delete("/admin/scheduled-price-rules/:id", ...guard("scheduled_rides edit"), async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ status: false, message: "Rule not found." }, 404);
  const r = await c.get("db").query("delete from app.scheduled_price_rules where id = $1", [id]);
  if (!r.rowCount) return c.json({ status: false, message: "Rule not found." }, 404);
  await audit(c, "scheduled_price_rule.delete", `rule:${id}`, {});
  return c.json({ status: true, message: "The price rule was removed." });
});
