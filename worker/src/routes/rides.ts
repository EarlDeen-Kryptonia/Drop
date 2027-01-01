import { cleanNote, holdsFee, logCancellation, reasonByCode, reasonsFor, reasonText } from "../lib/cancel-reasons";
import { viewersOf } from "../lib/request-views";
import { photoUrl } from "../serializers/user";
import { cashExtrasSql, cashView } from "../lib/cash-handover";
import { chatUnread } from "../lib/chat";
import { riderPickupView } from "../lib/pickup";
import { voidExtrasForRide } from "../lib/extras";
import { etaSettings, rideEta } from "../lib/eta";
import { riderReceipt } from "../lib/receipt";
import { iconKeyFor } from "./map-icons";
import { biddingForEstimate } from "./ride-bids";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { withDb } from "../db";
import { requireWebOrBearer } from "../auth/web-or-bearer";
import { currencyInfo, userCurrency } from "../lib/currency";
import { readBody, validationFailed } from "../lib/legacy";
import { quoteRide, listRideTypes } from "../lib/ride-pricing";
import { nearbyCars } from "../lib/nearby-drivers";
import { checkWindow, noteScheduled, rideWhen, scheduledSettings } from "../lib/scheduled";
import { checkCourierLimits, courierInput, courierSettings, createCourierOrder, senderCourierView } from "../lib/courier";
import { AIRPORT_COLS, AIRPORT_JOIN, airportFare, airportView, pickPriceRule } from "../lib/airports";
import { loadFlightConfig, validateFlight } from "../lib/airport-flight";
import { computeFare } from "../lib/fare";
import { scheduledRules, pickScheduledRule, applyScheduledFee } from "../lib/scheduled-pricing";
import { getSetting } from "../lib/driver-application";
import { cancellationFeeDue, chargeCancellationFee } from "../lib/ride-settlement";
import { pushLater, pushNearbyDrivers, pushRideEvent } from "../lib/push";
import { notify } from "../lib/push-delivery";
import { notifyEmail } from "../lib/email-delivery";

export const rideRoutes = new Hono<AppEnv>();
type C = Context<AppEnv>;

/** Passengers only: a rider-type account that is currently in Passenger mode. */
const passengerOnly = async (c: C, next: () => Promise<void>) => {
  const me = c.get("user");
  if (me.user_type !== "rider" && me.user_type !== "driver") return c.json({ message: "Forbidden" }, 403);
  if (me.active_mode !== "rider") return c.json({ status: false, code: "not_in_passenger_mode", message: "Switch to Passenger mode to request a ride." }, 409);
  await next();
};
const mw = [withDb, requireWebOrBearer, passengerOnly] as const;

const point = z.object({
  lat: z.coerce.number({ error: "The latitude is required." }).min(-90).max(90),
  lng: z.coerce.number({ error: "The longitude is required." }).min(-180).max(180),
  address: z.string().trim().max(300).optional(),
});
const airportInput = z.object({ id: z.coerce.number().int().positive(), direction: z.enum(["drop", "pickup"], { error: "Choose Airport Drop or Airport Pickup." }) });
const tripSchema = z.object({ pickup: point, dropoff: point, stops: z.array(point).max(20).default([]), airport: airportInput.optional(), scheduled_at: z.string().datetime({ offset: true, error: "Choose a pickup date and time." }).optional() });
const requestSchema = tripSchema.extend({
  service_id: z.coerce.number().int().positive({ error: "Choose a ride type." }),
  payment_method: z.enum(["cash", "wallet", "card", "virtual_account"], { error: "Choose how you will pay." }),
  option_ids: z.array(z.coerce.number().int().positive()).max(20).default([]),
  flight: z.record(z.string(), z.unknown()).optional(),
  courier: z.unknown().optional(),
});

const OPEN = ["searching", "accepted", "arrived", "in_progress"];

type Row = Record<string, unknown>;
const ride = (r: Row) => ({
  id: Number(r.id),
  status: r.status,
  booking_source: r.booking_source ?? "passenger",
  airport: airportView(r, false),
  service: { id: Number(r.service_id), name: r.service_name ?? null, category: r.service_category ?? null, map_icon: iconKeyFor(r.service_category as string, r.service_map_icon as string) },
  pickup: { lat: r.pickup_lat, lng: r.pickup_lng, address: r.pickup_address },
  dropoff: { lat: r.dropoff_lat, lng: r.dropoff_lng, address: r.dropoff_address },
  stops: Array.isArray(r.stops) ? r.stops : [],
  distance: Number(r.distance),
  distance_unit: r.distance_unit,
  duration_minutes: Number(r.duration_minutes),
  fare: Number(r.fare),
  currency: currencyInfo(r.currency as string),
  fare_breakdown: r.fare_breakdown,
  options: r.options,
  payment_method: r.payment_method,
  cancellation_fee: Number(r.cancellation_fee ?? 0),
  paid_with: r.paid_with ?? null,
  cash: cashView(r),
  cash_due: cashView(r).amount,
  completed_at: r.completed_at ?? null,
  expires_at: r.expires_at,
  scheduled_at: r.scheduled_at ?? null,
  created_at: r.created_at,
  eta: rideEta(r),
  driver: r.driver_id
    ? {
        id: Number(r.driver_id),
        name: [r.driver_first_name, r.driver_last_name].filter(Boolean).join(" "),
        profile_image: photoUrl({ id: r.driver_id, profile_image_key: r.driver_image_key }),
        vehicle: { make: r.vehicle_make, model: r.vehicle_model, colour: r.vehicle_colour, plate: r.vehicle_plate },
        location: r.driver_lat == null ? null : { lat: r.driver_lat, lng: r.driver_lng, updated_at: r.driver_location_at },
      }
    : null,
});

/** One ride with its service name and, once accepted, the driver's details and live position. */
const RIDE_SELECT = `select r.*, ${cashExtrasSql("r")} as cash_extras_due, s.name as service_name, s.category as service_category, s.map_icon_key as service_map_icon, ${AIRPORT_COLS},
       du.first_name as driver_first_name, du.last_name as driver_last_name, du.profile_image_key as driver_image_key,
       du.latitude as driver_lat, du.longitude as driver_lng, du.last_location_update_at as driver_location_at,
       p.vehicle_make, p.vehicle_model, p.vehicle_colour, p.vehicle_plate,
       coalesce((select jsonb_agg(jsonb_build_object('id', st.id, 'sequence', st.sequence, 'lat', st.lat, 'lng', st.lng,
         'address', st.address, 'status', st.status, 'arrived_at', st.arrived_at, 'completed_at', st.completed_at) order by st.sequence)
         from app.ride_request_stops st where st.ride_request_id = r.id), '[]'::jsonb) as stops
  from app.ride_requests r
  join app.services s on s.id = r.service_id
  ${AIRPORT_JOIN}
  left join app.users du on du.id = r.driver_id
  left join app.driver_profiles p on p.user_id = r.driver_id`;

/** A request nobody accepted in time becomes 'expired'. (A scheduled sweep arrives with matching.) */
const expireStale = (c: C) =>
  c.get("db").query("update app.ride_requests set status = 'expired' where rider_id = $1 and status = 'searching' and expires_at < now()", [c.get("user").id]);

const currentOf = async (c: C) =>
  (
    await c.get("db").query(
      `${RIDE_SELECT} where r.rider_id = $1 and r.status = any($2) order by r.id desc limit 1`,
      [c.get("user").id, OPEN],
    )
  ).rows[0] ?? null;

/** Ride types at the passenger's location, for the home strip. Query: lat, lng. */
rideRoutes.get("/ride/types", ...mw, async (c) => {
  const lat = Number(c.req.query("lat")), lng = Number(c.req.query("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return validationFailed(c, { location: ["Location is missing."] });
  const r = await listRideTypes(c.get("db"), { lat, lng });
  const eta = (await etaSettings(c.get("db"))).rider;
  return c.json(r.ok ? { status: true, ride_types: r.ride_types.map((t) => (eta ? t : { ...t, pickup_eta_minutes: null })) } : { status: true, ride_types: [], message: r.message });
});

/** Cars of drivers who are online and free near a point, for the passenger map. Query: lat, lng, optional service_id. */
rideRoutes.get("/ride/nearby-drivers", ...mw, async (c) => {
  const lat = Number(c.req.query("lat")), lng = Number(c.req.query("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return validationFailed(c, { location: ["Location is missing."] });
  const sid = Number(c.req.query("service_id"));
  const r = await nearbyCars(c.get("db"), { lat, lng, serviceId: Number.isInteger(sid) && sid > 0 ? sid : null });
  return c.json({ status: true, enabled: r.enabled, refresh_seconds: 5, radius_m: r.radius_m, drivers: r.cars });
});

/** Passenger-visible route-stop limit. Zero disables additional stops. */
rideRoutes.get("/ride/stop-settings", ...mw, async (c) => {
  const max = Math.max(0, Math.min(20, await getSetting(c.get("db"), "ride_max_additional_stops", 3)));
  return c.json({ status: true, data: { max_additional_stops: max } });
});

/** Prices every leg of the route; the server remains authoritative for distance, time and fare. */
rideRoutes.post("/ride/estimate", ...mw, async (c) => {
  const p = tripSchema.safeParse(await readBody(c));
  if (!p.success) return validationFailed(c, { trip: [p.error.issues[0].message] });
  const maxStops = Math.max(0, Math.min(20, await getSetting(c.get("db"), "ride_max_additional_stops", 3)));
  if (p.data.stops.length > maxStops) return validationFailed(c, { stops: [`You can add up to ${maxStops} additional stop(s) to this trip.`] });
  const sched = p.data.scheduled_at ? new Date(p.data.scheduled_at) : undefined;
  if (sched) {
    if (p.data.airport) return validationFailed(c, { scheduled_at: ["Airport bookings cannot be scheduled yet."] });
    const bad = checkWindow(await scheduledSettings(c.get("db")), sched);
    if (bad) return validationFailed(c, { scheduled_at: [bad] });
  }
  const q = await quoteRide(c.get("db"), c.env, p.data.pickup, p.data.dropoff, p.data.stops, p.data.airport, sched);
  if (!q.ok) return c.json({ status: false, code: q.code, message: q.message }, 422);
  return c.json({
    airport: q.airport ? { id: q.airport.airport.id, name: q.airport.airport.name, iata_code: q.airport.airport.iata_code, direction: q.airport.direction, terminals: q.airport.airport.terminals, pickup_instructions: q.airport.airport.pickup_instructions, flight_tracking: false, flight_fields: (await loadFlightConfig(c.get("db")))[q.airport.direction] } : null,
    status: true,
    region: { id: q.region.id, name: q.region.name },
    currency: currencyInfo(q.region.currency),
    distance: q.distance,
    distance_unit: q.region.distance_unit,
    duration_minutes: q.route.duration_minutes,
    route_source: q.route.source,
    stops: p.data.stops,
    max_additional_stops: maxStops,
    options: q.options,
    ride_types: (await etaSettings(c.get("db"))).rider ? q.ride_types : q.ride_types.map((t) => ({ ...t, pickup_eta_minutes: null })),
    // Optional "Bid for a ride": the allowed offer range per ride type. Standard booking above is unchanged.
    // Bidding never applies to airport rides.
    bidding: q.airport ? { enabled: false, max_rounds: 0, bid_expiry_seconds: 0, per_type: {} } : await biddingForEstimate(c.get("db"), q.region.id, q.ride_types.map((t) => ({ id: t.id, fare: t.fare }))),
  });
});

/** Request a ride. The fare is recomputed here and saved with the request; the phone never sets the price. */
rideRoutes.post("/ride/request", ...mw, async (c) => {
  const p = requestSchema.safeParse(await readBody(c));
  if (!p.success) return validationFailed(c, { request: [p.error.issues[0].message] });
  const db = c.get("db");
  const me = c.get("user");
  await expireStale(c);
  const sched = p.data.scheduled_at ? new Date(p.data.scheduled_at) : undefined;
  if (!sched) {
    if (await currentOf(c)) return c.json({ status: false, code: "already_has_ride", message: "You already have a ride in progress." }, 409);
    // One way of booking at a time: a live bid must be finished or cancelled before a standard request.
    if ((await db.query("select 1 from app.ride_bids where rider_id = $1 and status = 'open' and expires_at > now() limit 1", [me.id])).rowCount)
      return c.json({ status: false, code: "bid_in_progress", message: "You have a bid open. Cancel it first to book a standard ride." }, 409);
  } else {
    // A ride for later: its own window and limits. It does not block a ride the passenger wants right now.
    const ss = await scheduledSettings(db);
    const bad = checkWindow(ss, sched);
    if (bad) return validationFailed(c, { scheduled_at: [bad] });
    if (p.data.airport) return validationFailed(c, { scheduled_at: ["Airport bookings cannot be scheduled yet."] });
    const held = Number((await db.query("select count(*)::int n from app.ride_requests where rider_id = $1 and status = 'scheduled'", [me.id])).rows[0].n);
    if (held >= ss.max_per_rider) return c.json({ status: false, code: "too_many_scheduled", message: `You can have up to ${ss.max_per_rider} scheduled rides at a time.` }, 409);
    const clash = (await db.query(
      "select 1 from app.ride_requests where rider_id = $1 and status = 'scheduled' and abs(extract(epoch from (scheduled_at - $2::timestamptz))) < 1800 limit 1", [me.id, sched.toISOString()])).rowCount;
    if (clash) return c.json({ status: false, code: "scheduled_clash", message: "You already have a ride scheduled within 30 minutes of that time." }, 409);
  }

  const maxStops = Math.max(0, Math.min(20, await getSetting(db, "ride_max_additional_stops", 3)));
  if (p.data.stops.length > maxStops) return validationFailed(c, { stops: [`You can add up to ${maxStops} additional stop(s) to this trip.`] });
  const q = await quoteRide(db, c.env, p.data.pickup, p.data.dropoff, p.data.stops, p.data.airport, sched);
  if (!q.ok) return c.json({ status: false, code: q.code, message: q.message }, 422);
  const type = q.ride_types.find((t) => t.id === p.data.service_id);
  if (!type) return c.json({ status: false, code: "ride_type_unavailable", message: "That ride type is not available for this trip right now." }, 422);

  // DROP Courier: a delivery-category ride type needs the parcel details; other ride types must not carry them.
  const isCourier = (await db.query("select category from app.services where id = $1", [type.id])).rows[0]?.category === "delivery";
  let courier: ReturnType<typeof courierInput.parse> | null = null;
  if (isCourier) {
    if (sched) return validationFailed(c, { scheduled_at: ["Courier orders cannot be scheduled yet."] });
    if (p.data.airport) return validationFailed(c, { courier: ["Courier orders cannot be airport bookings."] });
    const cp = courierInput.safeParse(p.data.courier ?? {});
    if (!cp.success) return validationFailed(c, { courier: [cp.error.issues[0].message] });
    const bad = checkCourierLimits(await courierSettings(db), cp.data, p.data.stops.length);
    if (bad) return validationFailed(c, { [bad.field]: [bad.message] });
    courier = cp.data;
  } else if (p.data.courier !== undefined && p.data.courier !== null) {
    return validationFailed(c, { courier: ["Parcel details only apply to DROP Courier."] });
  }
  if (!type.payment_methods.includes(p.data.payment_method)) return validationFailed(c, { payment_method: ["That payment method is not available for this ride type."] });

  const chosen = [...new Set(p.data.option_ids)].map((id) => q.options.find((o) => o.id === id));
  if (chosen.some((o) => !o)) return validationFailed(c, { option_ids: ["One of the extras is not available."] });
  const options = chosen as { id: number; name: string; price: number }[];
  const optionsTotal = options.reduce((s, o) => s + o.price, 0);

  const svc = (await db.query("select base_fare, minimum_fare, minimum_distance, per_distance, per_minute_drive from app.services where id = $1", [type.id])).rows[0];
  const fare = q.airport
    ? airportFare(svc, q.distance, q.route.duration_minutes, optionsTotal, pickPriceRule(q.airport.rules, type.id, q.airport.direction), q.airport.airport.default_surcharge)
    : applyScheduledFee(computeFare(svc, q.distance, q.route.duration_minutes, optionsTotal), sched ? pickScheduledRule(await scheduledRules(db, q.region.id), type.id) : null);

  if (p.data.payment_method === "wallet") {
    if ((await userCurrency(db, me.id)) !== q.region.currency) return c.json({ status: false, code: "wallet_currency", message: `Your wallet is in ${await userCurrency(db, me.id)}, but this ride is priced in ${q.region.currency}. Choose cash.` }, 422);
    const bal = Number((await db.query("select balance from app.wallets where user_id = $1 and kind = 'rider'", [me.id])).rows[0]?.balance ?? 0);
    if (!sched && bal < fare.total) return c.json({ status: false, code: "insufficient_wallet", message: `Your wallet balance is too low for this ride. Fare ${fare.total}, balance ${bal}.`, fare: fare.total, balance: bal }, 422);
  }

  // Airport bookings carry flight/meeting details; the admin decides which fields are required.
  let flight: Record<string, unknown> | null = null;
  if (q.airport) {
    const v = validateFlight(await loadFlightConfig(db), q.airport.direction, p.data.flight, q.airport.airport.terminals);
    if (!v.ok) return c.json({ status: false, code: "flight_details_invalid", message: Object.values(v.errors)[0], errors: v.errors }, 422);
    flight = v.flight;
  }

  const expiry = await getSetting(db, "ride_request_expiry_seconds", 120);
  try {
    await db.query("begin");
    const ins = await db.query(
      `insert into app.ride_requests (rider_id, service_id, region_id, pickup_lat, pickup_lng, pickup_address, dropoff_lat, dropoff_lng, dropoff_address,
              distance, distance_unit, duration_minutes, route_source, fare, fare_breakdown, options, payment_method, expires_at, currency, airport_id, airport_direction, flight, status, scheduled_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17, now() + make_interval(secs => $18), $19, $20, $21, $22::jsonb, $23, $24)
       returning id`,
      [me.id, type.id, q.region.id, p.data.pickup.lat, p.data.pickup.lng, p.data.pickup.address ?? null, p.data.dropoff.lat, p.data.dropoff.lng, p.data.dropoff.address ?? null,
        q.distance, q.region.distance_unit, q.route.duration_minutes, q.route.source, fare.total, JSON.stringify(fare), JSON.stringify(options), p.data.payment_method, expiry, q.region.currency, q.airport?.airport.id ?? null, q.airport?.direction ?? null, flight ? JSON.stringify(flight) : null, sched ? "scheduled" : "searching", sched ? sched.toISOString() : null],
    );
    const rideId = Number(ins.rows[0].id);
    for (let i = 0; i < p.data.stops.length; i++) {
      const stop = p.data.stops[i];
      await db.query("insert into app.ride_request_stops (ride_request_id, sequence, lat, lng, address) values ($1,$2,$3,$4,$5)",
        [rideId, i + 1, stop.lat, stop.lng, stop.address ?? null]);
    }
    if (courier) await createCourierOrder(db, c.env.SETTINGS_ENCRYPTION_KEY, rideId, courier);
    if (sched) await noteScheduled(db, rideId, me.id, "booked");
    await db.query("commit");
    const row = (await db.query(`${RIDE_SELECT} where r.id = $1`, [rideId])).rows[0];
    if (sched) {
      // Nothing is dispatched yet: drivers see it in their Scheduled list and the sweep wakes it up at lead time.
      pushLater(c, notify(db, c.env, { key: "passenger.scheduled_booked", userIds: [me.id], rideId, vars: { when: rideWhen(sched, q.region.timezone), pickup_location: p.data.pickup.address ?? "" }, data: { type: "ride", event: "scheduled", ride_id: String(rideId) } }));
      return c.json({ status: true, data: ride(row) }, 201);
    }
    pushLater(c, pushNearbyDrivers(db, c.env, rideId));
    // Confirmation to the passenger. Airport bookings have their own templates. Both start switched off (see ensureSystemTemplates).
    pushLater(c, notify(db, c.env, {
      key: !q.airport ? "passenger.ride_requested" : q.airport.direction === "pickup" ? "passenger.airport_pickup_confirmed" : "passenger.airport_drop_confirmed",
      userIds: [me.id], rideId, data: { type: "ride", event: "requested", ride_id: String(rideId) },
    }));
    // The same confirmation by email (the template is switched off until an admin enables it).
    pushLater(c, notifyEmail(db, c.env, { key: q.airport ? "email.passenger.airport_confirmed" : "email.passenger.ride_confirmed", userIds: [me.id], rideId }));
    return c.json({ status: true, data: ride(row) }, 201);
  } catch (e) {
    await db.query("rollback").catch(() => undefined);
    if ((e as { code?: string }).code === "23505") return c.json({ status: false, code: "already_has_ride", message: "You already have a ride in progress." }, 409);
    throw e;
  }
});

/** The passenger's rides booked for later. */
rideRoutes.get("/ride/scheduled", ...mw, async (c) => {
  const db = c.get("db");
  const rows = (await db.query(`${RIDE_SELECT} where r.rider_id = $1 and r.status = 'scheduled' order by r.scheduled_at`, [c.get("user").id])).rows;
  const ss = await scheduledSettings(db);
  return c.json({ status: true, data: rows.map((r) => ({ ...ride(r), driver_claimed: !!r.driver_id })), settings: { enabled: ss.enabled, min_notice_minutes: ss.min_notice_minutes, max_days_ahead: ss.max_days_ahead, lead_minutes: ss.lead_minutes } });
});

/** Cancel a ride that is still waiting for its time. Free: it has not started. Once it starts, the normal cancel and its fee rules apply. */
rideRoutes.post("/ride/scheduled/:id/cancel", ...mw, async (c) => {
  const db = c.get("db");
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ status: false, code: "not_found", message: "That ride was not found." }, 404);
  const r = await db.query(
    `update app.ride_requests set status = 'cancelled', cancelled_by = 'rider', cancelled_at = now(), cancel_reason = 'Scheduled ride cancelled'
      where id = $1 and rider_id = $2 and status = 'scheduled' returning id, driver_id, scheduled_at, pickup_address`, [id, c.get("user").id]);
  if (!r.rowCount) return c.json({ status: false, code: "not_scheduled", message: "That ride has already started or was cancelled. Use Cancel ride on the home screen." }, 409);
  await noteScheduled(db, id, c.get("user").id, "cancelled");
  const row = r.rows[0];
  if (row.driver_id) pushLater(c, notify(db, c.env, { key: "driver.scheduled_cancelled_by_passenger", userIds: [Number(row.driver_id)], rideId: id, vars: { when: rideWhen(row.scheduled_at) } }));
  return c.json({ status: true, id });
});

/** What the sender needs before booking a courier order: the Admin limits and the prohibited-items list. */
rideRoutes.get("/ride/courier-info", ...mw, async (c) => {
  const s = await courierSettings(c.get("db"));
  return c.json({ status: true, data: { enabled: s.enabled, max_declared_value: s.max_declared_value, max_stops: s.max_stops, prohibited_items: s.prohibited_items } });
});

/** The passenger's open ride request, if any. */
rideRoutes.get("/ride/current", ...mw, async (c) => {
  await expireStale(c);
  const row = await currentOf(c);
  const data = row ? ride(row) : null;
  if (data && !(await etaSettings(c.get("db"))).rider) data.eta = null;
  const pickup = data ? await riderPickupView(c.get("db"), c.env.SETTINGS_ENCRYPTION_KEY, data.id, String(data.status)) : null;
  const unread = data ? await chatUnread(c.get("db"), data.id, data.driver ? Number(data.driver.id) : null, c.get("user").id) : 0;
  const courier = data ? await senderCourierView(c.get("db"), c.env.SETTINGS_ENCRYPTION_KEY, data.id, String(data.status)) : null;
  const viewers = data && data.status === "searching" ? await viewersOf(c.get("db"), Number(data.id)) : null;
  return c.json({ status: true, data: data ? { ...data, pickup_code: pickup, courier, chat_unread: unread, viewers } : null });
});

/** What cancelling would cost right now, and the reasons to pick from. Read-only; the app shows this before the passenger confirms. */
rideRoutes.get("/ride/cancel-info", ...mw, async (c) => {
  const db = c.get("db");
  const before = (await db.query("select * from app.ride_requests where rider_id = $1 and status in ('searching', 'accepted', 'arrived') order by id desc limit 1", [c.get("user").id])).rows[0];
  if (!before) return c.json({ status: false, code: "nothing_to_cancel", message: "There is no ride you can cancel right now." }, 409);
  const stage = before.status === "searching" ? "searching" : "accepted";
  const grace = await getSetting(db, "ride_cancel_grace_seconds", 120);
  const svc = before.driver_id ? (await db.query("select cancellation_fee from app.services where id = $1", [before.service_id])).rows[0] : null;
  const fee = Number(svc?.cancellation_fee ?? 0);
  const appliesNow = (await cancellationFeeDue(db, { ...before, status_before: before.status }, grace)) > 0;
  const waited = before.accepted_at ? (Date.now() - new Date(before.accepted_at as string).getTime()) / 1000 : 0;
  const freeLeft = fee > 0 && !appliesNow && before.status === "accepted" ? Math.max(0, Math.ceil(grace - waited)) : null;
  // The reasons only: which of them hold the fee for review is not shown, so a reason cannot be picked to dodge the fee.
  const reasons = (await reasonsFor(db, "rider", stage)).map((r) => ({ code: r.code, label: r.label }));
  return c.json({ status: true, stage, fee, fee_applies_now: appliesNow, free_seconds_left: freeLeft, currency: before.currency, reasons });
});

/** Cancel the open request. After a driver has accepted, a late cancellation can cost the ride type's cancellation fee. */
rideRoutes.post("/ride/cancel", ...mw, async (c) => {
  const db = c.get("db");
  const body = await readBody(c);
  const typed = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) || null : null;
  const note = cleanNote(body.note);
  const before = (await db.query("select * from app.ride_requests where rider_id = $1 and status in ('searching', 'accepted', 'arrived') order by id desc limit 1", [c.get("user").id])).rows[0];
  if (!before) {
    const trip = (await db.query("select 1 from app.ride_requests where rider_id = $1 and status = 'in_progress'", [c.get("user").id])).rowCount;
    if (trip) return c.json({ status: false, code: "trip_in_progress", message: "Your trip has started. Ask the driver to end it." }, 409);
    return c.json({ status: false, code: "nothing_to_cancel", message: "There is no ride you can cancel right now." }, 409);
  }
  const stage = before.status === "searching" ? "searching" : "accepted";
  const picked = await reasonByCode(db, "rider", stage, body.reason_code);
  const reason = reasonText(picked, note, typed);
  const r = await db.query(
    `update app.ride_requests set status = 'cancelled', cancelled_by = 'rider', cancel_reason = $3, cancelled_at = now()
      where id = $1 and rider_id = $2 and status = $4 returning id, driver_id`,
    [before.id, c.get("user").id, reason, before.status],
  );
  if (!r.rowCount) return c.json({ status: false, code: "nothing_to_cancel", message: "That ride just changed. Please check again." }, 409);
  let fee = 0;
  let held = false;
  let due = 0;
  await db.query("begin");
  try { await voidExtrasForRide(db, Number(r.rows[0].id)); await db.query("commit"); } catch (e) { await db.query("rollback").catch(() => {}); throw e; }
  if (r.rows[0].driver_id) {
    const grace = await getSetting(db, "ride_cancel_grace_seconds", 120);
    const ride = { ...before, status_before: before.status };
    due = await cancellationFeeDue(db, ride, grace);
    // A reason that points at the driver (or at safety) holds the fee: an admin decides whether to charge it or waive it.
    if (due > 0 && holdsFee(picked)) held = true;
    else fee = await chargeCancellationFee(db, ride, grace);
    // The driver who had accepted is free to take other requests again.
    await db.query("update app.users set is_available = true where id = $1 and is_online", [r.rows[0].driver_id]);
    pushLater(c, pushRideEvent(db, c.env, Number(r.rows[0].driver_id), "rider_cancelled", Number(r.rows[0].id)));
  }
  await logCancellation(db, {
    rideId: Number(r.rows[0].id), actor: "rider", userId: c.get("user").id, picked, note, stage,
    feeDue: due, feeCharged: fee, feeUnpaid: held ? 0 : Math.max(0, due - fee), hold: held,
  });
  return c.json({ status: true, id: Number(r.rows[0].id), cancellation_fee: fee, fee_under_review: held });
});

/** The passenger's finished and cancelled rides, newest first. */
rideRoutes.get("/ride/history", ...mw, async (c) => {
  const rows = (await c.get("db").query(
    `${RIDE_SELECT} where r.rider_id = $1 and r.status in ('completed', 'cancelled', 'expired') order by r.id desc limit 50`, [c.get("user").id])).rows;
  return c.json({ status: true, data: rows.map(ride) });
});

/** The passenger's receipt for one finished trip. */
/** Has the driver confirmed the cash for this finished trip? The passenger screen asks every few seconds while it waits. */
rideRoutes.get("/ride/:id/payment", ...mw, async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ status: false, message: "Trip not found." }, 404);
  const row = (await c.get("db").query(`select r.*, ${cashExtrasSql("r")} as cash_extras_due from app.ride_requests r where r.id = $1 and r.rider_id = $2`, [id, c.get("user").id])).rows[0];
  if (!row) return c.json({ status: false, message: "Trip not found." }, 404);
  return c.json({ status: true, data: { ride_id: id, status: row.status, paid_with: row.paid_with ?? null, fare: Number(row.fare), cash: cashView(row), cash_due: cashView(row).amount } });
});

rideRoutes.get("/ride/:id/receipt", ...mw, async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ status: false, message: "Trip not found." }, 404);
  const row = (await c.get("db").query(`${RIDE_SELECT} where r.id = $1 and r.rider_id = $2 and r.status = 'completed'`, [id, c.get("user").id])).rows[0];
  if (!row) return c.json({ status: false, message: "No receipt for this trip yet." }, 404);
  const extras = (await c.get("db").query("select * from app.ride_extras where ride_request_id = $1 order by id", [id])).rows;
  return c.json({ status: true, data: riderReceipt(row, extras) });
});
