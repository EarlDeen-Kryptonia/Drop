import type { Client } from "pg";

export type Fault = "none" | "rider" | "driver" | "safety";
export type Stage = "searching" | "accepted";
export type Reason = { id: number; audience: "rider" | "driver"; stage: "searching" | "accepted" | "any"; code: string; label: string; fault: Fault; sort: number; active: boolean };

/** The table may not exist yet (migration not applied): every read and write here is best effort, so cancelling still works. */
const missing = (e: unknown) => ["42P01", "42703"].includes((e as { code?: string }).code ?? "");

/** Active reasons a person can pick at this stage, in the order the admin set. */
export async function reasonsFor(db: Client, audience: "rider" | "driver", stage: Stage): Promise<Reason[]> {
  try {
    return (
      await db.query(
        `select id, audience, stage, code, label, fault, sort, active from app.cancel_reasons
          where audience = $1 and active and stage in ($2, 'any') order by sort, id`,
        [audience, stage],
      )
    ).rows as Reason[];
  } catch (e) {
    if (missing(e)) return [];
    throw e;
  }
}

/** The reason for a code, only if it is active and offered at this stage. Anything else is treated as "no reason picked". */
export async function reasonByCode(db: Client, audience: "rider" | "driver", stage: Stage, code: unknown): Promise<Reason | null> {
  if (typeof code !== "string" || !/^[a-z0-9_]{1,60}$/.test(code)) return null;
  return (await reasonsFor(db, audience, stage)).find((r) => r.code === code) ?? null;
}

/** A short free-text note: trimmed, single spaced, at most 200 characters. */
export const cleanNote = (v: unknown): string | null => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 200) || null : null);

/** What goes into rides.cancel_reason: the picked label, then the note if there is one, else whatever text the app sent. */
export function reasonText(picked: Reason | null, note: string | null, fallback: string | null): string | null {
  if (!picked) return fallback ?? note;
  return note ? `${picked.label}: ${note}` : picked.label;
}

export type CancelLog = {
  rideId: number; actor: "rider" | "driver"; userId: number; picked: Reason | null; note: string | null; stage: Stage;
  feeDue?: number; feeCharged?: number; feeUnpaid?: number; hold?: boolean;
};

/** Records one cancellation. Best effort: a failure here must never undo or block the cancel itself. */
export async function logCancellation(db: Client, l: CancelLog): Promise<void> {
  try {
    await db.query(
      `insert into app.ride_cancellations (ride_id, actor, user_id, reason_code, reason_label, fault, note, stage, fee_due, fee_charged, fee_unpaid, fee_review)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [l.rideId, l.actor, l.userId, l.picked?.code ?? null, l.picked?.label ?? null, l.picked?.fault ?? null, l.note, l.stage,
        l.feeDue ?? 0, l.feeCharged ?? 0, l.feeUnpaid ?? 0, l.hold ? "pending" : null],
    );
  } catch {
    /* best effort */
  }
}

/** A passenger-fault or neutral reason is charged under the normal rules; a driver-fault or safety reason holds the fee for an admin. */
export const holdsFee = (picked: Reason | null) => picked?.fault === "driver" || picked?.fault === "safety";
