/**
 * Cash handover after a cash trip. The driver confirms the money was collected; the passenger's screen follows.
 * Pure helpers only, so they are easy to test. The column may not exist until its migration is applied, so every
 * reader treats a missing value as "not confirmed".
 */

export type CashState = "not_cash" | "pending" | "collected";

type RideLike = { status?: unknown; paid_with?: unknown; fare?: unknown; cash_collected_at?: unknown; cash_extras_due?: unknown };

const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
const round2 = (n: number) => Math.round(n * 100) / 100;

/** SQL for "what extras on this trip were paid in cash" (add as a column named cash_extras_due). */
export const cashExtrasSql = (alias = "r") =>
  `coalesce((select sum(e.amount) from app.ride_extras e where e.ride_request_id = ${alias}.id and e.status = 'paid' and e.paid_with = 'cash'), 0)`;

/** Pure: the cash the driver should have received: the trip fare when it was a cash trip, plus any extras paid in cash. */
export function cashDue(r: RideLike): number {
  if (r.status !== "completed") return 0;
  return round2((r.paid_with === "cash" ? num(r.fare) : 0) + num(r.cash_extras_due));
}

/** not_cash: nothing to collect or not finished. pending: cash is due and the driver has not confirmed. collected: confirmed. */
export function cashState(r: RideLike): CashState {
  if (cashDue(r) <= 0) return "not_cash";
  return r.cash_collected_at ? "collected" : "pending";
}

/** The shape both apps read. */
export const cashView = (r: RideLike) => {
  const state = cashState(r);
  return { state, amount: cashDue(r), collected_at: state === "collected" ? r.cash_collected_at ?? null : null };
};

/** What the passenger is told while waiting and once it is confirmed. */
export const CASH_TEXT = {
  pending: "Pay your driver in cash. Your driver will confirm when it is received.",
  collected: "Your driver confirmed the cash payment. Thank you!",
};
