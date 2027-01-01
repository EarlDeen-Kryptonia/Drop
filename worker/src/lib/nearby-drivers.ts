import type { Client } from "pg";
import { getSetting } from "./driver-application";
import { iconKeyFor } from "../routes/map-icons";

/** Admin switch and the most cars one map shows. */
export async function nearbyMapSettings(db: Client) {
  const enabled = (await getSetting(db, "nearby_drivers_map_enabled", 1)) !== 0;
  const max = Math.max(0, Math.min(50, Math.round(await getSetting(db, "nearby_drivers_map_max", 20))));
  return { enabled, max };
}

/** Roughly 11 m. Cars look right on the road without giving out an exact position. */
export const blur = (n: number) => Math.round(n * 10000) / 10000;

/** A label that holds steady between two refreshes (so a car can glide) and changes each day (so it cannot be followed over time). */
export async function carLabel(driverId: number, day: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`drop-nearby:${day}:${driverId}`));
  return Array.from(new Uint8Array(buf).slice(0, 6), (b) => b.toString(16).padStart(2, "0")).join("");
}

export type NearbyCar = { id: string; service_id: number; map_icon: string; lat: number; lng: number; heading: number | null };

/**
 * Online, approved drivers who are free and have shared their position in the last 2 minutes, close to a point.
 * Same rules as the "N nearby" count on the ride types, but fresher. No names, ratings or any personal detail.
 */
export async function nearbyCars(db: Client, p: { lat: number; lng: number; serviceId?: number | null }): Promise<{ enabled: boolean; cars: NearbyCar[]; radius_m: number }> {
  const s = await nearbyMapSettings(db);
  const radius = await getSetting(db, "nearby_driver_radius_m", 5000);
  if (!s.enabled || s.max === 0) return { enabled: s.enabled, cars: [], radius_m: radius };
  const rows = (await db.query(
    `select u.id, u.latitude, u.longitude, u.current_heading, p.service_id, s.category, s.map_icon_key
       from app.users u
       join app.driver_profiles p on p.user_id = u.id
       join app.services s on s.id = p.service_id
      where u.is_online and u.is_available and u.active_mode = 'driver' and u.status = 'active' and p.status = 'approved'
        and u.location is not null and u.last_location_update_at > now() - interval '2 minutes'
        and extensions.st_dwithin(u.location, extensions.st_setsrid(extensions.st_makepoint($2, $1), 4326)::extensions.geography, $3)
        and ($5::bigint is null or p.service_id = $5)
      order by extensions.st_distance(u.location, extensions.st_setsrid(extensions.st_makepoint($2, $1), 4326)::extensions.geography)
      limit $4`,
    [p.lat, p.lng, radius, s.max, p.serviceId ?? null],
  )).rows;
  const day = new Date().toISOString().slice(0, 10);
  const cars: NearbyCar[] = [];
  for (const r of rows) {
    const h = Number(r.current_heading);
    cars.push({
      id: await carLabel(Number(r.id), day),
      service_id: Number(r.service_id),
      map_icon: iconKeyFor(r.category, r.map_icon_key),
      lat: blur(Number(r.latitude)),
      lng: blur(Number(r.longitude)),
      heading: Number.isFinite(h) && h > 0 && h <= 360 ? Math.round(h) : null,
    });
  }
  return { enabled: true, cars, radius_m: radius };
}
