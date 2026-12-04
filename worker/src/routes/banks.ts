import { Hono } from "hono";
import type { AppEnv } from "../env";
import { withDb } from "../db";
import { requireWebOrBearer } from "../auth/web-or-bearer";
import { verifyPassword } from "../auth/password";
import { loadGateway } from "../lib/gateway-creds";
import { requireApprovedDriver } from "../lib/roles";
import { readBody, validationFailed } from "../lib/legacy";
import {
  alertBankChange, applyDueBankChange, FAILURE_WINDOW_MINUTES, getHoldHours, isLockedOut, pendingChange, pendingView,
  recentPasswordFailures, recordPasswordFailure, waitText,
} from "../lib/bank-protection";

export const bankRoutes = new Hono<AppEnv>();
const KORAPAY = "https://api.korapay.com";

/** Active Nigerian banks, A to Z. */
bankRoutes.get("/banks", withDb, requireWebOrBearer, async (c) => {
  const rows = (await c.get("db").query("select code, name, kind, logo_url from app.banks where active order by name")).rows;
  return c.json({ data: rows });
});

type Resolved = { ok: true; name: string } | { ok: false; reason: "not_configured" | "not_found" };

/** Asks Korapay who owns an account. Uses the key saved in Admin > Payment methods. */
async function resolveAccount(c: any, bankCode: string, account: string): Promise<Resolved> {
  const gw = await loadGateway(c.get("db"), "korapay", c.env.SETTINGS_ENCRYPTION_KEY).catch(() => null);
  const key = gw?.creds.secret_key;
  if (!gw || !key) return { ok: false, reason: "not_configured" };
  try {
    const res = await fetch(`${KORAPAY}/merchant/api/v1/misc/banks/resolve`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ bank: bankCode, account, currency: "NGN" }),
    });
    const j = (await res.json().catch(() => null)) as { status?: boolean; data?: { account_name?: string } } | null;
    const name = j?.data?.account_name;
    return res.ok && j?.status && name ? { ok: true, name: String(name) } : { ok: false, reason: "not_found" };
  } catch {
    return { ok: false, reason: "not_configured" };
  }
}

const validAccount = (n: unknown) => typeof n === "string" && /^\d{10}$/.test(n.trim());

/** Account name lookup. When no gateway key is set the app lets the person type the name instead. */
bankRoutes.post("/bank/resolve", withDb, requireWebOrBearer, async (c) => {
  const b = await readBody(c);
  const code = String(b.bank_code ?? "").trim();
  const account = String(b.account_number ?? "").trim();
  if (!code || !validAccount(account)) return validationFailed(c, { account_number: ["Enter the 10-digit account number."] });
  const r = await resolveAccount(c, code, account);
  return c.json(r.ok ? { resolved: true, account_name: r.name } : { resolved: false, reason: r.reason });
});

/** The saved payout account. A change whose waiting period is over is applied first, so this is always current. */
const mine = async (c: any) => {
  const db = c.get("db");
  await applyDueBankChange(db, c.get("user").id, c.env);
  const row = (await db.query(
    "select bank_code, bank_name, account_number, account_holder_name, verified from app.user_bank_accounts where user_id = $1", [c.get("user").id])).rows[0];
  return row ? { bank_code: row.bank_code, bank_name: row.bank_name, account_number: row.account_number, account_name: row.account_holder_name, verified: row.verified } : null;
};

/** The driver's payout account and, if one is waiting, the change that will replace it. Passengers do not get paid. */
bankRoutes.get("/bank/account", withDb, requireWebOrBearer, requireApprovedDriver, async (c) => {
  const data = await mine(c);
  return c.json({ data, pending: pendingView(await pendingChange(c.get("db"), c.get("user").id)) });
});

/**
 * Ask to add or change the payout account. Needs the driver's password. The new account does not replace the saved
 * one at once: it waits for the hold (24 hours unless Admin changed it), payouts are paused meanwhile, and the driver
 * is told by push and email so a stolen session cannot quietly redirect their money.
 */
bankRoutes.on(["PUT", "POST"], "/bank/account", withDb, requireWebOrBearer, requireApprovedDriver, async (c) => {
  const db = c.get("db");
  const me = c.get("user");
  const b = await readBody(c);
  const ip = c.req.header("cf-connecting-ip") ?? null;

  // 1. Prove it is the driver and not just a signed-in phone. Wrong tries are counted and lock the form for a while.
  if (isLockedOut(await recentPasswordFailures(db, me.id)))
    return c.json({ status: false, message: `Too many wrong passwords. Try again in ${FAILURE_WINDOW_MINUTES} minutes.` }, 429);
  const password = String(b.password ?? "");
  if (!password) return validationFailed(c, { password: ["Enter your password to change your payout account."] });
  const row = (await db.query("select password_hash from app.users where id = $1", [me.id])).rows[0];
  if (!(await verifyPassword(db, password, row?.password_hash ?? null))) {
    await recordPasswordFailure(db, me.id, ip);
    return validationFailed(c, { password: ["Your password is not correct."] });
  }

  // 2. The account itself.
  const code = String(b.bank_code ?? "").trim();
  const account = String(b.account_number ?? "").trim();
  const bank = (await db.query("select name from app.banks where code = $1 and active", [code])).rows[0];
  if (!bank) return validationFailed(c, { bank_code: ["Choose your bank from the list."] });
  if (!validAccount(account)) return validationFailed(c, { account_number: ["Enter the 10-digit account number."] });

  // The bank's own answer wins; a typed name is only accepted when lookup is not set up.
  const r = await resolveAccount(c, code, account);
  let name: string, verified = false;
  if (r.ok) { name = r.name; verified = true; }
  else if (r.reason === "not_found") return validationFailed(c, { account_number: ["We could not find this account. Check the bank and number."] });
  else {
    name = String(b.account_name ?? "").trim().slice(0, 120);
    if (!name) return validationFailed(c, { account_name: ["Enter the account name."] });
  }

  // 3. Nothing to do when it is already the saved account (and if a different change was waiting, that is cancelled).
  const current = await mine(c);
  const waiting = await pendingChange(db, me.id);
  if (current && current.bank_code === code && current.account_number === account) {
    if (waiting) {
      await db.query("update app.bank_account_changes set status = 'cancelled', cancelled_at = now(), cancel_reason = 'changed back to the saved account' where id = $1 and status = 'pending'", [waiting.id]);
      try { c.executionCtx.waitUntil(alertBankChange(db, c.env, me.id, { kind: "cancelled", bankName: waiting.bank_name, accountNumber: waiting.account_number })); } catch { /* no execution context */ }
      return c.json({ message: "The waiting change was cancelled. Your payout account is unchanged.", data: current, pending: null });
    }
    return c.json({ message: "This is already your payout account.", data: current, pending: null });
  }
  // Asking again for the very same waiting account must not restart (or stretch) its hold.
  if (waiting && waiting.bank_code === code && waiting.account_number === account)
    return c.json({ message: `This change is already waiting. It takes effect in ${waitText(waiting.activates_at)}.`, data: current, pending: pendingView(waiting) });

  // 4. Put it on hold. A different waiting change is replaced; the hold starts again from now.
  const hours = await getHoldHours(db);
  let created: { id: number; activates_at: string };
  await db.query("begin");
  try {
    await db.query("update app.bank_account_changes set status = 'replaced', cancelled_at = now(), cancel_reason = 'replaced by a newer request' where user_id = $1 and status = 'pending'", [me.id]);
    created = (await db.query(
      `insert into app.bank_account_changes (user_id, bank_code, bank_name, account_number, account_name, verified, previous_last4, activates_at, ip, user_agent)
       values ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(hours => $8), $9, $10) returning id, activates_at`,
      [me.id, code, bank.name, account, name, verified, current ? String(current.account_number).slice(-4) : null, hours, ip, (c.req.header("user-agent") ?? "").slice(0, 200) || null])).rows[0];
    await db.query("commit");
  } catch (e) {
    await db.query("rollback").catch(() => undefined);
    if ((e as { code?: string }).code === "23505") return c.json({ status: false, message: "Another change was just saved. Reload and try again." }, 409);
    throw e;
  }
  try { c.executionCtx.waitUntil(alertBankChange(db, c.env, me.id, { kind: "requested", bankName: bank.name, accountNumber: account, activatesAt: created.activates_at })); } catch { /* no execution context */ }
  const view = pendingView(await pendingChange(db, me.id));
  return c.json({ message: `Change requested. It takes effect in ${waitText(created.activates_at)}. Payouts are paused until then.`, data: current, pending: view });
});

/** Cancel a waiting change ("this was not me"). Needs no password: it can only put things back the safe way. */
bankRoutes.on(["POST", "DELETE"], "/bank/account/pending", withDb, requireWebOrBearer, requireApprovedDriver, async (c) => {
  const db = c.get("db");
  const me = c.get("user");
  const waiting = await pendingChange(db, me.id);
  if (!waiting) return c.json({ message: "There is no change waiting.", data: await mine(c), pending: null });
  await db.query("update app.bank_account_changes set status = 'cancelled', cancelled_at = now(), cancel_reason = 'cancelled by the driver' where id = $1 and status = 'pending'", [waiting.id]);
  try { c.executionCtx.waitUntil(alertBankChange(db, c.env, me.id, { kind: "cancelled", bankName: waiting.bank_name, accountNumber: waiting.account_number })); } catch { /* no execution context */ }
  return c.json({ message: "Change cancelled. Your payout account is unchanged.", data: await mine(c), pending: null });
});
