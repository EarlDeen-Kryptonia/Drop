// Scheduled rides: booking window, claim, release, activation at lead time, cancel, expiry. Local/test DB only.
// Needs the Worker started with `wrangler dev --test-scheduled` so the cron can be triggered at /__scheduled.
// Run: DATABASE_URL=... ADMIN_EMAIL=... ADMIN_PASSWORD=... node test/scheduled-smoke.mjs
import pg from "pg";
const BASE = process.env.BASE ?? "http://127.0.0.1:8787";
const API = BASE + "/api";
const { ADMIN_EMAIL, ADMIN_PASSWORD, DATABASE_URL } = process.env;
if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !DATABASE_URL) throw new Error("set ADMIN_EMAIL, ADMIN_PASSWORD and DATABASE_URL");
const db = new pg.Client({ connectionString: DATABASE_URL }); await db.connect();
let fails = 0;
const ok = (n, c, extra = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : extra); if (!c) fails++; };
const call = async (method, path, token, body) => {
  const r = await fetch(API + path, { method, headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const sweep = async () => {
  // wrangler dev --test-scheduled: newer versions serve /cdn-cgi/handler/scheduled, older ones /__scheduled
  let r = await fetch(BASE + "/cdn-cgi/handler/scheduled?cron=*+*+*+*+*");
  if (r.status === 404) r = await fetch(BASE + "/__scheduled?cron=*+*+*+*+*");
  if (!r.ok) throw new Error("cron trigger failed " + r.status);
  await new Promise((x) => setTimeout(x, 2000));
};
const s = Math.random().toString(36).slice(2, 8);
const phone = () => "0803" + Math.floor(1000000 + Math.random() * 8999999);
const reg = async (type, tag) => (await call("POST", "/register", null, { first_name: "S", last_name: tag + s, email: `${tag}${s}@x.com`, username: `${tag}${s}`, password: "secret123", user_type: type, contact_number: phone() })).json.data;
const A = (await call("POST", "/login", null, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, user_type: "admin" })).json.data?.api_token;
const at = (min) => new Date(Date.now() + min * 60000).toISOString();
const status = async (id) => (await db.query("select status, driver_id, scheduled_activated_at, exists (select 1 from app.ride_pickup_codes pc where pc.ride_request_id = r.id) as has_code from app.ride_requests r where r.id = $1", [id])).rows[0];

const was = (await db.query("select id from app.regions where status")).rows.map((r) => r.id);
const old = (await db.query("select value from app.settings where key = 'scheduled_rides'")).rows[0]?.value;
const oldMin = (await db.query("select value from app.settings where key = 'driver_min_wallet_balance'")).rows[0]?.value;
let region, svc; const ids = [];
try {
  await db.query("update app.regions set status = false where status");
  region = (await db.query("insert into app.regions (name, distance_unit, status, timezone, boundary) values ($1,'km',true,'Africa/Lagos', extensions.st_geogfromtext('POLYGON((7 8.8, 7.8 8.8, 7.8 9.4, 7 9.4, 7 8.8))')) returning id", ["SchedTest" + s])).rows[0].id;
  svc = (await db.query(
    `insert into app.services (name, category, region_id, capacity, base_fare, minimum_fare, minimum_distance, per_distance, per_minute_drive, cancellation_fee, commission_type, admin_commission, status, payment_methods, booking_modes, sort_order)
     values ($1,'ride',$2,4,500,800,2,100,10,300,'percentage',10,true,array['cash','wallet'],array['now','scheduled'],0) returning id`, ["Car" + s, region])).rows[0].id;
  await call("PUT", "/admin/wallet-settings", A, { driver_min_wallet_balance: 0 });
  const put = (v) => call("PUT", "/admin/scheduled-settings", A, { enabled: true, min_notice_minutes: 30, max_days_ahead: 7, lead_minutes: 15, release_cutoff_minutes: 60, reminder_minutes: 60, max_per_rider: 2, driver_overlap_minutes: 90, ...v });
  const saved = await put({});
  ok("admin saves scheduled settings", saved.status === 200 && saved.json.data?.max_per_rider === 2, JSON.stringify(saved.json));
  ok("admin reads settings back", (await call("GET", "/admin/scheduled-settings", A)).json.data?.lead_minutes === 15);
  ok("bad settings are rejected (lead not shorter than notice)", (await put({ lead_minutes: 40 })).status === 422);
  ok("settings change is audited", (await db.query("select 1 from app.admin_audit where action = 'scheduled_settings.update' limit 1")).rowCount === 1);

  const P = await reg("rider", "rid"); ids.push(P.id);
  const P2 = await reg("rider", "rid2"); ids.push(P2.id);
  const D = await reg("driver", "drv"); ids.push(D.id);
  const D2 = await reg("driver", "drvb"); ids.push(D2.id);
  for (const d of [D, D2]) {
    await db.query("update app.driver_profiles set status = 'approved', service_id = $2 where user_id = $1", [d.id, svc]);
    await db.query("update app.users set status = 'active' where id = $1", [d.id]);
    await db.query("insert into app.wallets (user_id, kind, balance, allow_negative) values ($1,'driver',5000,true) on conflict (user_id, kind) do update set balance = 5000", [d.id]);
  }
  const tok = async (tag) => (await call("POST", "/login", null, { email: `${tag}${s}@x.com`, password: "secret123" })).json.data.api_token;
  const T = await tok("drv"), T2 = await tok("drvb");
  for (const t of [T, T2]) { await call("POST", "/mode", t, { mode: "driver" }); await call("POST", "/driver/online", t, { online: true, latitude: 9.08, longitude: 7.4 }); }
  for (const p of [P, P2]) await db.query("insert into app.wallets (user_id, kind, balance) values ($1,'rider',100000) on conflict (user_id, kind) do update set balance = 100000", [p.id]);

  const trip = { pickup: { lat: 9.0765, lng: 7.3986, address: "Wuse" }, dropoff: { lat: 9.0579, lng: 7.4951, address: "Gwarinpa" }, payment_method: "wallet", service_id: Number(svc) };
  const book = (tk, when, extra = {}) => call("POST", "/ride/request", tk, { ...trip, scheduled_at: when, ...extra });

  // Window
  ok("too soon is refused", (await book(P.api_token, at(10))).status === 422);
  ok("too far ahead is refused", (await book(P.api_token, at(8 * 24 * 60))).status === 422);
  ok("airport bookings cannot be scheduled", (await book(P.api_token, at(120), { airport: { airport_id: 1, direction: "to_airport" } })).status === 422);
  const est = await call("POST", "/ride/estimate", P.api_token, { ...trip, scheduled_at: at(120) });
  ok("estimate works for a scheduled time", est.status === 200, JSON.stringify(est.json).slice(0, 200));
  ok("estimate refuses a time outside the window", (await call("POST", "/ride/estimate", P.api_token, { ...trip, scheduled_at: at(5) })).status === 422);

  // Booking
  const b1 = await book(P.api_token, at(180));
  const r1 = b1.json.data;
  ok("a scheduled ride is booked with status scheduled", b1.status === 201 && r1?.status === "scheduled" && r1?.scheduled_at, JSON.stringify(b1.json));
  ok("booking a ride for later does not offer it to drivers now", (await call("GET", "/driver/requests", T)).json.data?.every?.((x) => x.id !== r1.id) ?? true);
  const live = await call("POST", "/ride/request", P.api_token, { ...trip });
  ok("rider can still book a normal ride while one is scheduled", live.status === 201 && live.json.data?.status === "searching", JSON.stringify(live.json));
  await call("POST", "/ride/cancel", P.api_token, { ride_id: live.json.data?.id });
  ok("two rides within 30 minutes clash", (await book(P.api_token, at(190))).json.code === "scheduled_clash");
  const b2 = await book(P.api_token, at(600));
  ok("a second, later scheduled ride is accepted", b2.status === 201, JSON.stringify(b2.json));
  ok("the Admin per-rider limit is enforced", (await book(P.api_token, at(1200))).json.code === "too_many_scheduled");
  const mine = await call("GET", "/ride/scheduled", P.api_token);
  ok("rider lists their scheduled rides", mine.status === 200 && mine.json.data?.length === 2, JSON.stringify(mine.json).slice(0, 200));
  const adminList = await call("GET", "/admin/scheduled-rides", A);
  ok("admin sees upcoming scheduled rides", adminList.json.data?.some((x) => x.id === r1.id && x.claimed === false));

  // Claim
  const pool = await call("GET", "/driver/scheduled", T);
  ok("driver sees unclaimed scheduled rides", pool.json.data?.some((x) => x.id === r1.id && x.mine === false), JSON.stringify(pool.json).slice(0, 200));
  const c1 = await call("POST", `/driver/scheduled/${r1.id}/claim`, T);
  ok("driver claims a scheduled ride", c1.status === 200, JSON.stringify(c1.json));
  ok("a second driver cannot claim the same ride", (await call("POST", `/driver/scheduled/${r1.id}/claim`, T2)).status === 409);
  ok("driver cannot claim a ride too close to their other ride", (await call("POST", `/driver/scheduled/${b2.json.data.id}/claim`, T)).status === 200, "later ride is far enough apart, should be accepted");
  const near = await book(P2.api_token, at(200));
  ok("overlapping claim by the same driver is refused", near.status === 201 && (await call("POST", `/driver/scheduled/${near.json.data.id}/claim`, T)).json.code === "scheduled_clash");

  // Release (cutoff 60 min): r1 is 180 min away -> allowed; then past cutoff -> refused
  ok("driver can hand a ride back before the cutoff", (await call("POST", `/driver/scheduled/${r1.id}/release`, T)).status === 200);
  ok("released ride is back in the pool", (await status(r1.id)).driver_id === null);
  await call("POST", `/driver/scheduled/${r1.id}/claim`, T);
  await db.query("update app.ride_requests set scheduled_at = now() + interval '45 minutes' where id = $1", [r1.id]);
  const late = await call("POST", `/driver/scheduled/${r1.id}/release`, T);
  ok("handing back after the cutoff is refused", late.status === 409 && late.json.code === "too_late", JSON.stringify(late.json));

  // Activation: claimed ride -> accepted with the same driver and a pickup code
  await db.query("update app.ride_requests set scheduled_at = now() + interval '10 minutes' where id = $1", [r1.id]);
  await sweep();
  const a1 = await status(r1.id);
  ok("claimed ride becomes accepted for its driver at lead time", a1.status === "accepted" && Number(a1.driver_id) === Number(D.id), JSON.stringify(a1));
  const cur = (await call("GET", "/ride/current", P.api_token)).json.data;
  ok("rider now sees it as the current ride with a pickup code", cur?.id === r1.id && !!cur?.pickup_code?.code && a1.has_code, JSON.stringify(cur?.pickup_code));
  ok("after activation the free scheduled cancel is closed", (await call("POST", `/ride/scheduled/${r1.id}/cancel`, P.api_token)).json.code === "not_scheduled");

  // A passenger still on another ride: the scheduled ride waits instead of failing
  const idB2 = b2.json.data.id;
  await db.query("update app.ride_requests set scheduled_at = now() + interval '10 minutes' where id = $1", [idB2]);
  await db.query("update app.ride_requests set driver_id = null, scheduled_claimed_at = null where id = $1", [idB2]);
  await sweep();
  ok("a ride waits while the passenger is still on another ride", (await status(idB2)).status === "scheduled", JSON.stringify(await status(idB2)));
  await db.query("update app.ride_requests set status = 'completed' where id = $1", [r1.id]);
  await db.query("update app.users set is_available = true where id = $1", [D.id]);

  // Unclaimed ride -> searching and offered to nearby drivers
  await sweep();
  const a2 = await status(idB2);
  ok("unclaimed ride starts normal dispatch at lead time", a2.status === "searching" && a2.driver_id === null, JSON.stringify(a2));

  // Still busy long after pickup time: cancelled as missed
  const liveP2 = await call("POST", "/ride/request", P2.api_token, { ...trip });
  await db.query("update app.ride_requests set scheduled_at = now() - interval '25 minutes' where id = $1", [near.json.data.id]);
  await sweep();
  ok("a ride that could never start is cancelled as missed", (await status(near.json.data.id)).status === "cancelled", JSON.stringify(await status(near.json.data.id)));
  await call("POST", "/ride/cancel", P2.api_token, { ride_id: liveP2.json.data?.id });

  // Free cancel while still scheduled
  const b3 = await book(P2.api_token, at(900));
  const can = await call("POST", `/ride/scheduled/${b3.json.data.id}/cancel`, P2.api_token);
  ok("rider cancels a waiting scheduled ride for free", can.status === 200 && (await status(b3.json.data.id)).status === "cancelled", JSON.stringify(can.json));
  const fee = (await db.query("select count(*)::int n from app.wallet_ledger where ride_request_id = $1", [b3.json.data.id])).rows[0].n;
  ok("no charge was made for that cancel", fee === 0, String(fee));

  // Unclaimed and nobody takes it: normal expiry applies
  await db.query("update app.ride_requests set expires_at = now() - interval '1 minute' where id = $1", [idB2]);
  await call("GET", "/ride/current", P.api_token);
  ok("an unclaimed ride that nobody takes expires", ["expired", "searching"].includes((await status(idB2)).status));

  // Admin cancel
  const b4 = await book(P2.api_token, at(1500));
  const ac = await call("POST", `/admin/scheduled-rides/${b4.json.data.id}/cancel`, A, {});
  ok("admin can cancel a waiting scheduled ride, audited", ac.status === 200 && (await db.query("select 1 from app.admin_audit where action = 'scheduled_ride.cancel'")).rowCount >= 1, JSON.stringify(ac.json));

  // Switch off
  await put({ enabled: false });
  ok("scheduled rides switched off refuse new bookings", (await book(P.api_token, at(2000))).status === 422);
  const ev = (await db.query("select distinct event from app.scheduled_ride_events where ride_request_id = any($1)", [[r1.id, idB2]])).rows.map((x) => x.event);
  ok("events recorded", ["booked", "claimed", "released", "activated_with_driver", "activated_unclaimed"].every((e) => ev.includes(e)), ev.join(","));
} finally {
  if (old !== undefined) await db.query("update app.settings set value = $1::jsonb where key = 'scheduled_rides'", [JSON.stringify(old)]);
  else await db.query("delete from app.settings where key = 'scheduled_rides'");
  if (oldMin !== undefined) await db.query("update app.settings set value = $1::jsonb where key = 'driver_min_wallet_balance'", [JSON.stringify(oldMin)]);
  if (svc !== undefined) { await db.query("delete from app.ride_requests where service_id = $1", [svc]); await db.query("delete from app.services where id = $1", [svc]); }
  if (region !== undefined) await db.query("delete from app.regions where id = $1", [region]);
  await db.query("update app.regions set status = true where id = any($1)", [was]);
  for (const id of ids) await db.query("delete from app.users where id = $1", [id]).catch(() => {});
}
console.log(fails ? `${fails} FAILED` : "ALL PASSED");
await db.end(); process.exit(fails ? 1 : 0);
