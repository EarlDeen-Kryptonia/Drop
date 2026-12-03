import type { Client } from "pg";
import type { FareBreakdown } from "./fare";

/** A scheduled-ride price rule: percent of the trip fare plus a flat amount. Negative percent is a discount. */
export type ScheduledRule = { id: number; region_id: number; service_id: number | null; percent: number; flat_fee: number };
export type PricedBreakdown = FareBreakdown & { scheduled_fee?: number };

const money = (v: number) => Math.round(v * 100) / 100;

export async function scheduledRules(db: Client, regionId: number): Promise<ScheduledRule[]> {
  const rows = (await db.query("select id, region_id, service_id, percent, flat_fee from app.scheduled_price_rules where region_id = $1 and status", [regionId])).rows;
  return rows.map((r) => ({ id: Number(r.id), region_id: Number(r.region_id), service_id: r.service_id == null ? null : Number(r.service_id), percent: Number(r.percent), flat_fee: Number(r.flat_fee) }));
}

/** The most specific rule wins: this ride type's own rule, else the region-wide one. Never both. */
export function pickScheduledRule(rules: ScheduledRule[], serviceId: number): ScheduledRule | null {
  return rules.find((r) => r.service_id === serviceId) ?? rules.find((r) => r.service_id === null) ?? null;
}

/** Adds the rule to a computed fare. The percentage is taken on the trip fare, not on chosen extras; the total never drops below the extras. */
export function applyScheduledFee(b: FareBreakdown, rule: ScheduledRule | null): PricedBreakdown {
  if (!rule) return b;
  const trip = b.total - b.options_total;
  let fee = money((trip * rule.percent) / 100 + rule.flat_fee);
  if (trip + fee < 0) fee = money(-trip);
  if (fee === 0) return b;
  return { ...b, scheduled_fee: fee, total: money(b.total + fee) };
}
