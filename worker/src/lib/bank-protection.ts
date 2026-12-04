import type { Client } from "pg";
import type { Bindings } from "../env";
import { sendEmail } from "./email";
import { sendPushDetailed } from "./push";

/**
 * Bank-change protection for driver payout accounts.
 *
 * A new or changed account waits in app.bank_account_changes for a hold (default 24 hours) before it becomes the
 * saved payout account, and payout requests are refused while one is waiting. Nothing needs a scheduler: a waiting
 * change that is due is applied the next time anything reads or uses the driver's bank account (applyDueBankChange).
 */

export const DEFAULT_HOLD_HOURS = 24;
export const MIN_HOLD_HOURS = 1;
export const MAX_HOLD_HOURS = 168;
export const MAX_PASSWORD_FAILURES = 5;
export const FAILURE_WINDOW_MINUTES = 15;

/** Pure: turns the saved setting into a safe number of hours. Anything unusable falls back to 24. */
export function holdHoursFrom(value: unknown): number {
  const raw = value && typeof value === "object" ? (value as { hold_hours?: unknown }).hold_hours : undefined;
  const n = Number(raw);
  if (raw === undefined || raw === null || raw === "" || !Number.isFinite(n)) return DEFAULT_HOLD_HOURS;
  return Math.min(Math.max(Math.round(n), MIN_HOLD_HOURS), MAX_HOLD_HOURS);
}

/** Pure: has this driver typed the wrong password too many times lately? */
export const isLockedOut = (recentFailures: number) => recentFailures >= MAX_PASSWORD_FAILURES;

/** Pure: "••••1234" style label. Never returns more than the last four digits. */
export function maskAccount(n: unknown): string {
  const s = String(n ?? "").replace(/\D/g, "");
  return s ? `••••${s.slice(-4)}` : "";
}

/** Pure: how long is left, in plain words ("about 5 hours", "about 40 minutes"). */
export function waitText(activatesAt: Date | string, now: Date = new Date()): string {
  const ms = new Date(activatesAt).getTime() - now.getTime();
  if (!(ms > 0)) return "a moment";
  const mins = Math.ceil(ms / 60000);
  if (mins < 60) return `about ${mins} minute${mins === 1 ? "" : "s"}`;
  const hrs = Math.round(mins / 60);
  return `about ${hrs} hour${hrs === 1 ? "" : "s"}`;
}

export async function getHoldHours(db: Client): Promise<number> {
  try {
    const v = (await db.query("select value from app.settings where key = 'bank_change'")).rows[0]?.value;
    return holdHoursFrom(v);
  } catch { return DEFAULT_HOLD_HOURS; } // table or row missing (migration not applied yet): safe default
}

export type PendingChange = {
  id: number; bank_name: string; bank_code: string; account_number: string; account_name: string;
  requested_at: string; activates_at: string;
};

/** The change that is waiting for this driver, if any. Returns null when the migration has not been applied. */
export async function pendingChange(db: Client, userId: number): Promise<PendingChange | null> {
  try {
    const r = (await db.query(
      "select id, bank_name, bank_code, account_number, account_name, requested_at, activates_at from app.bank_account_changes where user_id = $1 and status = 'pending'",
      [userId])).rows[0];
    return r ? { ...r, id: Number(r.id) } : null;
  } catch { return null; }
}

/** What the apps show for a waiting change: the number is masked, the time is when it takes effect. */
export const pendingView = (p: PendingChange | null) =>
  p ? { id: p.id, bank_name: p.bank_name, account_number: maskAccount(p.account_number), account_name: p.account_name, requested_at: p.requested_at, activates_at: p.activates_at } : null;

/**
 * Makes a waiting change the saved payout account once its hold is over. Safe to call on every read: it does nothing
 * when nothing is due. Call it OUTSIDE a transaction (it opens its own). Returns true when a change was applied.
 */
export async function applyDueBankChange(db: Client, userId: number, env?: Bindings): Promise<boolean> {
  try {
    const due = (await db.query("select 1 from app.bank_account_changes where user_id = $1 and status = 'pending' and activates_at <= now()", [userId])).rowCount;
    if (!due) return false;
  } catch { return false; } // migration not applied yet
  await db.query("begin");
  try {
    const ch = (await db.query(
      "select id, bank_code, bank_name, account_number, account_name, verified from app.bank_account_changes where user_id = $1 and status = 'pending' and activates_at <= now() for update",
      [userId])).rows[0];
    if (!ch) { await db.query("rollback"); return false; }
    await db.query(
      `insert into app.user_bank_accounts (user_id, bank_name, bank_code, account_holder_name, account_number, verified)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (user_id) do update set bank_name = $2, bank_code = $3, account_holder_name = $4, account_number = $5,
         verified = $6, routing_number = null, bank_iban = null, bank_swift = null, updated_at = now()`,
      [userId, ch.bank_name, ch.bank_code, ch.account_name, ch.account_number, ch.verified]);
    await db.query("update app.bank_account_changes set status = 'applied', applied_at = now() where id = $1", [ch.id]);
    await db.query("commit");
    // Tell the driver it is live now. Sent once, by whichever request applied it.
    if (env) await alertBankChange(db, env, userId, { kind: "applied", bankName: String(ch.bank_name), accountNumber: String(ch.account_number) });
    return true;
  } catch (e) {
    await db.query("rollback").catch(() => undefined);
    console.error("apply bank change", (e as Error).message);
    return false;
  }
}

export async function recentPasswordFailures(db: Client, userId: number): Promise<number> {
  try {
    return (await db.query(
      `select count(*)::int n from app.bank_change_failures where user_id = $1 and created_at > now() - make_interval(mins => ${FAILURE_WINDOW_MINUTES})`,
      [userId])).rows[0].n;
  } catch { return 0; }
}

export async function recordPasswordFailure(db: Client, userId: number, ip: string | null): Promise<void> {
  try { await db.query("insert into app.bank_change_failures (user_id, ip) values ($1, $2)", [userId, ip]); }
  catch (e) { console.error("bank failure log", (e as Error).message); }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch] as string));

export type BankAlertKind = "requested" | "cancelled" | "applied";

/**
 * Tells the driver by push and by email. This is a security notice, so it does not depend on an admin-editable
 * template. Never throws: a failed notice must not undo or block the bank change itself.
 */
export async function alertBankChange(db: Client, env: Bindings, userId: number,
  o: { kind: BankAlertKind; bankName: string; accountNumber: string; activatesAt?: Date | string | null }): Promise<void> {
  try {
    const acct = `${o.bankName} ${maskAccount(o.accountNumber)}`;
    let title: string, body: string, para: string;
    if (o.kind === "requested") {
      const wait = o.activatesAt ? waitText(o.activatesAt) : "a day";
      title = "Payout account change requested";
      body = `${acct} will become your payout account in ${wait}. Payouts are paused until then. Not you? Open DROP > Payout account and cancel it.`;
      para = `A request was made to change your payout account to ${esc(acct)}. It takes effect in ${esc(wait)}, and payout requests are paused until then. If this was not you, open DROP, go to Payout account and cancel the change, then change your password and contact support.`;
    } else if (o.kind === "cancelled") {
      title = "Payout account change cancelled";
      body = `The change to ${acct} was cancelled. Your payout account is unchanged.`;
      para = `The pending change of your payout account to ${esc(acct)} was cancelled. Your saved payout account is unchanged. If you did not cancel it, change your password and contact support.`;
    } else {
      title = "Payout account updated";
      body = `${acct} is now your payout account. You can request payouts again.`;
      para = `${esc(acct)} is now your payout account. If you did not expect this, contact support straight away.`;
    }
    const u = (await db.query("select email, first_name from app.users where id = $1", [userId])).rows[0];
    await sendPushDetailed(db, env, [userId], { title, body, data: { type: "bank_change", kind: o.kind } });
    if (u?.email) {
      const name = esc(String(u.first_name ?? "").trim() || "there");
      await sendEmail(db, env.SETTINGS_ENCRYPTION_KEY, {
        to: String(u.email), subject: `DROP security alert: ${title.toLowerCase()}`,
        html: `<p>Hi ${name},</p><p>${para}</p><p>The DROP team</p>`,
      });
    }
  } catch (e) { console.error("bank alert", (e as Error).message); }
}
