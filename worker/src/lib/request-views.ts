import type { Client } from "pg";
import { getSetting } from "./driver-application";
import { photoUrl } from "../serializers/user";

/** A driver counts as "viewing" while their last request poll (every few seconds) was this recent. */
export const VIEW_WINDOW_SECONDS = 25;
/** The most profile photos one screen gets. */
export const MAX_VIEWER_PHOTOS = 3;

/** Admin switch: whether passengers see how many drivers are viewing their request. On by default. */
export async function viewingEnabled(db: Client): Promise<boolean> {
  return (await getSetting(db, "drivers_viewing_enabled", 1)) !== 0;
}

/**
 * Called by the driver request poll with the searching requests it just returned. Best effort: if this ever fails
 * (for example before the migration is applied) the driver's list must still load.
 */
export async function recordViews(db: Client, driverId: number, requestIds: number[]): Promise<void> {
  const ids = [...new Set(requestIds.filter((n) => Number.isSafeInteger(n) && n > 0))];
  if (ids.length === 0) return;
  try {
    await db.query(
      `insert into app.ride_request_views (request_id, driver_id, last_seen_at)
         select unnest($2::bigint[]), $1, now()
       on conflict (request_id, driver_id) do update set last_seen_at = now()`,
      [driverId, ids],
    );
  } catch {
    /* best effort */
  }
}

export type Viewers = { count: number; photos: (string | null)[] };

/**
 * What the passenger sees: how many online drivers have the request on screen right now, and up to three profile
 * photos (a driver with no photo is null, the app draws a silhouette). No names, ratings or positions.
 * Null when the feature is off or the table is not there yet.
 */
export async function viewersOf(db: Client, requestId: number): Promise<Viewers | null> {
  try {
    if (!(await viewingEnabled(db))) return null;
    const rows = (
      await db.query(
        `select v.driver_id as id, u.profile_image_key
           from app.ride_request_views v
           join app.users u on u.id = v.driver_id
          where v.request_id = $1 and v.last_seen_at > now() - make_interval(secs => $2)
            and u.is_online and u.deleted_at is null
          order by v.last_seen_at desc, v.driver_id
          limit 200`,
        [requestId, VIEW_WINDOW_SECONDS],
      )
    ).rows;
    return { count: rows.length, photos: rows.slice(0, MAX_VIEWER_PHOTOS).map((r) => photoUrl({ id: r.id, profile_image_key: r.profile_image_key })) };
  } catch {
    return null;
  }
}
