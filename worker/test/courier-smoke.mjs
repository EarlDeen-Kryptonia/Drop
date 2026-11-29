// DROP Courier: order creation, Admin limits, delivery PIN gate, settlement. Local/test DB only.
// Run: DATABASE_URL=... ADMIN_EMAIL=... ADMIN_PASSWORD=... node test/courier-smoke.mjs
import pg from "pg";
const API = (process.env.BASE ?? "http://127.0.0.1:8787") + "/api";
const { ADMIN_EMAIL, ADMIN_PASSWORD, DATABASE_URL } = process.env;
if (!ADMIN_EMAIL || !ADMIN_PASSWORD || !DATABASE_URL) throw new Error("set ADMIN_EMAIL, ADMIN_PASSWORD and DATABASE_URL");
const db = new pg.Client({ connectionString: DATABASE_URL }); await db.connect();
let fails = 0;
const ok = (n, c, extra = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : extra); if (!c) fails++; };
const call = async (method, path, token, body) => {
  const r = await fetch(API + path, { method, headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: "Bearer " + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const s = Math.random().toString(36).slice(2, 8);
const phone = () => "0803" + Math.floor(1000000 + Math.random() * 8999999);
const reg = async (type, tag) => (await call("POST", "/register", null, { first_name: "C", last_name: tag + s, email: `${tag}${s}@x.com`, username: `${tag}${s}`, password: "secret123", user_type: type, contact_number: phone() })).json.data;
const A = (await call("POST", "/login", null, { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, user_type: "admin" })).json.data?.api_token;
const bal = async (id, kind) => Number((await db.query("select balance from app.wallets where user_id = $1 and kind = $2", [id, kind])).rows[0]?.balance ?? 0);

const was = (await db.query("select id from app.regions where status")).rows.map((r) => r.id);
const oldCourier = (await db.query("select value from app.settings where key = 'courier'")).rows[0]?.value;
const oldMin = (await db.query("select value from app.settings where key = 'driver_min_wallet_balance'")).rows[0]?.value;
let region, svc, car; const ids = [];
try {
  await db.query("update app.regions set status = false where status");
  region = (await db.query("insert into app.regions (name, distance_unit, status, timezone, boundary) values ($1,'km',true,'Africa/Lagos', extensions.st_geogfromtext('POLYGON((7 8.8, 7.8 8.8, 7.8 9.4, 7 9.4, 7 8.8))')) returning id", ["CourierTest" + s])).rows[0].id;
  const mk = async (n, cat) => (await db.query(
    `insert into app.services (name, category, region_id, capacity, base_fare, minimum_fare, minimum_distance, per_distance, per_minute_drive, cancellation_fee, commission_type, admin_commission, status, payment_methods, booking_modes, sort_order)
     values ($1,$2,$3,1,500,800,2,100,10,300,'percentage',10,true,array['cash','wallet'],array['now'],0) returning id`, [n + s, cat, region])).rows[0].id;
  svc = await mk("Courier", "delivery"); car = await mk("Car", "ride");
  await call("PUT", "/admin/wallet-settings", A, { driver_min_wallet_balance: 0 });
  const put = (v) => call("PUT", "/admin/courier-settings", A, { enabled: true, max_declared_value: 20000, max_stops: 1, prohibited_items: ["Live animals", "Cash"], pin_max_attempts: 3, pin_lock_minutes: 5, ...v });
  const saved = await put({});
  ok("admin saves courier limits", saved.status === 200 && saved.json.data?.max_declared_value === 20000, JSON.stringify(saved.json));
  const got = await call("GET", "/admin/courier-settings", A);
  ok("admin reads courier limits back", got.json.data?.max_stops === 1 && got.json.data?.prohibited_items?.length === 2);
  ok("bad limits are rejected", (await put({ max_stops: 50 })).status === 422);
  const audited = (await db.query("select 1 from app.admin_audit where action = 'courier_settings.update' limit 1")).rowCount;
  ok("settings change is audited", audited === 1);

  const P = await reg("rider", "snd"); ids.push(P.id);
  const D = await reg("driver", "drv"); ids.push(D.id);
  await db.query("update app.driver_profiles set status = 'approved', service_id = $2 where user_id = $1", [D.id, svc]);
  await db.query("update app.users set status = 'active' where id = $1", [D.id]);
  const T = (await call("POST", "/login", null, { email: `drv${s}@x.com`, password: "secret123" })).json.data.api_token;
  await call("POST", "/mode", T, { mode: "driver" });
  await call("POST", "/driver/online", T, { online: true, latitude: 9.08, longitude: 7.4 });
  await db.query("insert into app.wallets (user_id, kind, balance, allow_negative) values ($1,'driver',5000,true) on conflict (user_id, kind) do update set balance = 5000", [D.id]);
  await db.query("insert into app.wallets (user_id, kind, balance) values ($1,'rider',100000) on conflict (user_id, kind) do update set balance = 100000", [P.id]);

  const trip = { pickup: { lat: 9.0765, lng: 7.3986, address: "Wuse" }, dropoff: { lat: 9.0579, lng: 7.4951, address: "Gwarinpa" }, payment_method: "wallet" };
  const parcel = { delivery_type: "door", sender_phone: "08031234567", recipient_name: "Ada Obi", recipient_phone: "08091234567", parcel_description: "Envelope of documents", declared_value: 5000 };
  const order = (extra = {}, courier = parcel, service = svc) => call("POST", "/ride/request", P.api_token, { ...trip, service_id: Number(service), courier, ...extra });

  ok("courier order without parcel details is refused", (await call("POST", "/ride/request", P.api_token, { ...trip, service_id: Number(svc) })).status === 422);
  ok("missing recipient is refused", (await order({}, { ...parcel, recipient_name: "" })).status === 422);
  ok("declared value above the cap is refused", (await order({}, { ...parcel, declared_value: 20001 })).status === 422);
  ok("too many stops is refused", (await order({ stops: [{ lat: 9.07, lng: 7.42 }, { lat: 9.06, lng: 7.45 }] })).status === 422);
  ok("parcel details on a normal ride type are refused", (await order({}, parcel, car)).status === 422);
  await put({ enabled: false });
  ok("courier switched off refuses orders", (await order()).status === 422);
  await put({});

  const made = await order();
  const r = made.json.data;
  ok("valid courier order is created", made.status === 201 && r?.id, JSON.stringify(made.json));
  const cur = (await call("GET", "/ride/current", P.api_token)).json.data;
  ok("sender sees a 4-digit delivery PIN and parcel details", /^\d{4}$/.test(cur?.courier?.delivery_pin ?? "") && cur.courier.recipient_name === "Ada Obi", JSON.stringify(cur?.courier));
  const pin = cur.courier.delivery_pin;
  const row = (await db.query("select pin_enc, pin_hash from app.courier_orders where ride_request_id = $1", [r.id])).rows[0];
  ok("PIN is stored encrypted and hashed, not in clear", row && row.pin_enc !== pin && row.pin_hash !== pin && row.pin_enc.length > 8);

  await call("POST", `/driver/requests/${r.id}/accept`, T);
  const sees = (await call("GET", "/driver/requests", T)).json;
  ok("driver responses never contain the PIN", !JSON.stringify(sees).includes(`"${pin}"`));
  await call("POST", `/driver/rides/${r.id}/arrived`, T);
  const pk = (await call("GET", "/ride/current", P.api_token)).json.data?.pickup_code?.code;
  if (pk) await call("POST", `/driver/rides/${r.id}/verify-pickup`, T, { code: pk });
  await call("POST", `/driver/rides/${r.id}/start`, T);
  const act = (await call("GET", "/driver/requests", T)).json;
  ok("driver sees parcel details but no PIN", JSON.stringify(act).includes("Envelope of documents") && !JSON.stringify(act).includes(`"${pin}"`));

  const early = await call("POST", `/driver/rides/${r.id}/complete`, T);
  ok("cannot complete without the delivery PIN", early.status === 409 && early.json.code === "delivery_pin_not_verified", JSON.stringify(early.json));
  ok("PIN must be four digits", (await call("POST", `/driver/rides/${r.id}/verify-delivery`, T, { pin: "12" })).status === 422);
  const wrong = String((Number(pin) + 1) % 10000).padStart(4, "0");
  const w1 = await call("POST", `/driver/rides/${r.id}/verify-delivery`, T, { pin: wrong });
  ok("wrong PIN is rejected with tries left", w1.status === 422 && w1.json.code === "wrong_pin" && w1.json.attempts_left === 2, JSON.stringify(w1.json));
  await call("POST", `/driver/rides/${r.id}/verify-delivery`, T, { pin: wrong });
  const w3 = await call("POST", `/driver/rides/${r.id}/verify-delivery`, T, { pin: wrong });
  ok("PIN locks after the Admin number of wrong tries", w3.json.code === "locked" && w3.json.retry_after_seconds > 0, JSON.stringify(w3.json));
  const lockedTry = await call("POST", `/driver/rides/${r.id}/verify-delivery`, T, { pin });
  ok("even the right PIN is refused while locked", lockedTry.status === 422 && lockedTry.json.code === "locked");
  ok("still cannot complete while locked", (await call("POST", `/driver/rides/${r.id}/complete`, T)).status === 409);
  await db.query("update app.courier_orders set locked_until = null where ride_request_id = $1", [r.id]);
  const good = await call("POST", `/driver/rides/${r.id}/verify-delivery`, T, { pin });
  ok("correct PIN is accepted", good.status === 200, JSON.stringify(good.json));
  const rb = await bal(P.id, "rider"), dbf = await bal(D.id, "driver");
  const done = await call("POST", `/driver/rides/${r.id}/complete`, T);
  ok("delivery completes after the PIN", done.status === 200 && done.json.data?.status === "completed", JSON.stringify(done.json));
  const fare = Number(done.json.data?.fare);
  ok("rider wallet charged the fare once", Math.abs(rb - (await bal(P.id, "rider")) - fare) < 0.011);
  ok("driver wallet gets fare minus commission", Math.abs((await bal(D.id, "driver")) - dbf - fare * 0.9) < 0.011);
  const ledger = (await db.query("select count(*)::int n from app.wallet_ledger where ride_request_id = $1", [r.id])).rows[0].n;
  ok("ledger entries exist for the order and no more than one set", ledger >= 2 && ledger <= 4, String(ledger));
  const ev = (await db.query("select event from app.courier_events where ride_request_id = $1 order by id", [r.id])).rows.map((x) => x.event);
  ok("events recorded", ev.includes("created") && ev.includes("pin_wrong") && ev.includes("pin_locked") && ev.includes("pin_verified"), ev.join(","));

  // Admin override path
  const r2 = (await order()).json.data;
  await call("POST", `/driver/requests/${r2.id}/accept`, T); await call("POST", `/driver/rides/${r2.id}/arrived`, T);
  const pk2 = (await call("GET", "/ride/current", P.api_token)).json.data?.pickup_code?.code;
  if (pk2) await call("POST", `/driver/rides/${r2.id}/verify-pickup`, T, { code: pk2 });
  await call("POST", `/driver/rides/${r2.id}/start`, T);
  const list = await call("GET", "/admin/courier-orders", A);
  ok("admin sees courier orders without the PIN", list.status === 200 && list.json.data.some((x) => x.id === r2.id) && !JSON.stringify(list.json).includes("delivery_pin"));
  const ov = await call("POST", `/admin/courier-orders/${r2.id}/override`, A, {});
  ok("admin can authorise completion, audited", ov.status === 200 && (await db.query("select 1 from app.admin_audit where action = 'courier.pin_override'")).rowCount >= 1, JSON.stringify(ov.json));
  ok("driver completes after the override", (await call("POST", `/driver/rides/${r2.id}/complete`, T)).status === 200);

  // Admin cannot book a courier ride without parcel details
  const adminBook = await call("POST", "/admin/order-ride", A, { passenger_id: P.id, service_id: Number(svc), payment_method: "cash", pickup: { ...trip.pickup }, dropoff: { ...trip.dropoff }, idempotency_key: crypto.randomUUID() });
  ok("admin booking cannot create a courier ride without parcel details", adminBook.status === 422, JSON.stringify(adminBook.json));
} finally {
  if (oldCourier !== undefined) await db.query("update app.settings set value = $1::jsonb where key = 'courier'", [JSON.stringify(oldCourier)]);
  else await db.query("delete from app.settings where key = 'courier'");
  if (oldMin !== undefined) await db.query("update app.settings set value = $1::jsonb where key = 'driver_min_wallet_balance'", [JSON.stringify(oldMin)]);
  for (const id of [svc, car]) if (id !== undefined) { await db.query("delete from app.ride_requests where service_id = $1", [id]); await db.query("delete from app.services where id = $1", [id]); }
  if (region !== undefined) await db.query("delete from app.regions where id = $1", [region]);
  await db.query("update app.regions set status = true where id = any($1)", [was]);
  for (const id of ids) await db.query("delete from app.users where id = $1", [id]).catch(() => {});
}
console.log(fails ? `${fails} FAILED` : "ALL PASSED");
await db.end(); process.exit(fails ? 1 : 0);
