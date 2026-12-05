/**
 * Cash handover after a cash trip. The driver confirms the money was collected; the passenger's screen follows.
 * Pure helpers only, so they are easy to test. The column may not exist until its migration is applied, so every
 * reader treats a missing value as "not confirmed".
 */

export type CashState = "not_cash" | "pending" | "collected";

type RideLike = { status?: unknown; paid_with?: unknown; cash_collected_at?: unknown };

/** not_cash: wallet/card or not finished. pending: finished cash trip, driver has not confirmed. collected: confirmed. */
export function cashState(r: RideLike): CashState {
  if (r.status !== "completed" || r.paid_with !== "cash") return "not_cash";
  return r.cash_collected_at ? "collected" : "pending";
}

/** The shape both apps read. */
export const cashView = (r: RideLike) => {
  const state = cashState(r);
  return { state, collected_at: state === "collected" ? r.cash_collected_at ?? null : null };
};

/** What the passenger is told while waiting and once it is confirmed. */
export const CASH_TEXT = {
  pending: "Pay your driver in cash. Your driver will confirm when it is received.",
  collected: "Your driver confirmed the cash payment. Thank you!",
};
