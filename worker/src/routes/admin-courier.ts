import { Hono } from "hono";
import type { AppEnv } from "../env";
import { guard, audit } from "../lib/permissions";
import { readBody, validationFailed } from "../lib/legacy";
import { courierSettings, normaliseProhibited, overrideDeliveryPin, settingsSchema } from "../lib/courier";

export const adminCourierRoutes = new Hono<AppEnv>();

adminCourierRoutes.get("/admin/courier-settings", ...guard("courier list"), async (c) => c.json({ data: await courierSettings(c.get("db")) }));

adminCourierRoutes.put("/admin/courier-settings", ...guard("courier edit"), async (c) => {
  const body = await readBody(c);
  const p = settingsSchema.safeParse({ ...body, prohibited_items: normaliseProhibited(body.prohibited_items) });
  if (!p.success) return validationFailed(c, { courier: [p.error.issues[0].message] });
  await c.get("db").query("insert into app.settings (key, value) values ('courier', $1::jsonb) on conflict (key) do update set value = excluded.value", [JSON.stringify(p.data)]);
  await audit(c, "courier_settings.update", "courier", {
    enabled: p.data.enabled, max_declared_value: p.data.max_declared_value, max_stops: p.data.max_stops,
    prohibited_items: p.data.prohibited_items.length, pin_max_attempts: p.data.pin_max_attempts, pin_lock_minutes: p.data.pin_lock_minutes,
  });
  return c.json({ status: true, data: p.data });
});

/** Open courier orders and recent ones. The delivery PIN is never shown to admins. */
adminCourierRoutes.get("/admin/courier-orders", ...guard("courier list"), async (c) => {
  const rows = (await c.get("db").query(
    `select r.id, r.status, r.pickup_address, r.dropoff_address, r.fare, r.created_at, p.display_name as sender_name, d.display_name as driver_name,
            o.delivery_type, o.recipient_name, o.parcel_description, o.declared_value, o.verified_at, o.overridden_at, o.locked_until, o.total_failed
       from app.courier_orders o join app.ride_requests r on r.id = o.ride_request_id
       join app.users p on p.id = r.rider_id left join app.users d on d.id = r.driver_id
      order by r.id desc limit 50`)).rows;
  return c.json({ data: rows.map((r) => ({
    id: Number(r.id), status: r.status, pickup: r.pickup_address, dropoff: r.dropoff_address, fare: Number(r.fare), created_at: r.created_at,
    sender: r.sender_name, driver: r.driver_name, delivery_type: r.delivery_type, recipient: r.recipient_name, parcel: r.parcel_description,
    declared_value: Number(r.declared_value), delivered: !!r.verified_at, overridden: !!r.overridden_at,
    locked: !!(r.locked_until && new Date(r.locked_until as string).getTime() > Date.now()), failed: Number(r.total_failed ?? 0),
  })) });
});

adminCourierRoutes.post("/admin/courier-orders/:id/override", ...guard("courier edit"), async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ status: false, message: "Order not found." }, 404);
  const db = c.get("db");
  if (!(await overrideDeliveryPin(db, id, c.get("user").id))) return c.json({ status: false, message: "This order has no pending delivery PIN to override." }, 409);
  await audit(c, "courier.pin_override", `ride:${id}`, {});
  return c.json({ status: true, message: "The driver can now complete the delivery without the PIN." });
});
