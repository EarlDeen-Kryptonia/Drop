// DROP Places: the directory of places that map providers miss or place wrongly. Pure helpers here; the queries take a db.
import type { Hit } from "./place-search";

export const PLACE_KINDS = ["hotel", "lounge", "restaurant", "bar", "shop", "business", "school", "hospital", "church", "mosque", "market", "junction", "area", "landmark", "office", "other"] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];
export const isKind = (k: unknown): k is PlaceKind => typeof k === "string" && (PLACE_KINDS as readonly string[]).includes(k);

export const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The text a place is found by: its name, other names and area. */
export function searchText(name: string, aliases: string[], area?: string | null): string {
  return normName([name, ...aliases, area ?? ""].join(" "));
}

// ---------- Plus codes (Open Location Code) ----------
const ALPHABET = "23456789CFGHJMPQRVWX";

/** Decodes a full plus code (10 or 11 digits) to the middle of its cell. Null if it is not a valid full code. */
export function decodePlusCode(code: string): { lat: number; lng: number } | null {
  const c = code.trim().toUpperCase().replace(/\s+/g, "");
  if (!/^[23456789CFGHJMPQRVWX]{8}\+[23456789CFGHJMPQRVWX]{2,3}$/.test(c)) return null;
  const d = c.replace("+", "");
  let lat = -90, lng = -180, res = 20;
  for (let i = 0; i < 10; i += 2) {
    lat += ALPHABET.indexOf(d[i]) * res;
    lng += ALPHABET.indexOf(d[i + 1]) * res;
    if (i < 8) res /= 20;
  }
  // `res` is now the size of a 10-digit cell, 0.000125 degrees.
  if (d.length > 10) {
    const g = ALPHABET.indexOf(d[10]);
    lat += Math.floor(g / 4) * (res / 5);
    lng += (g % 4) * (res / 4);
    return { lat: lat + res / 10, lng: lng + res / 8 };
  }
  return { lat: lat + res / 2, lng: lng + res / 2 };
}

/** A short plus code ("QPVG+8QM", maybe with a town after it) needs a nearby point to say which 1 degree square it is in. */
export function recoverPlusCode(short: string, ref: { lat: number; lng: number }): { lat: number; lng: number } | null {
  const m = short.trim().toUpperCase().match(/^([23456789CFGHJMPQRVWX]{4}\+[23456789CFGHJMPQRVWX]{2,3})(?:\s|,|$)/);
  if (!m) return null;
  const code = m[1];
  const lat0 = Math.floor(ref.lat), lng0 = Math.floor(ref.lng);
  const prefix = (la: number, ln: number) => ALPHABET[Math.floor((la + 90) / 20)] + ALPHABET[Math.floor((ln + 180) / 20)] + ALPHABET[Math.floor(((la + 90) % 20))] + ALPHABET[Math.floor(((ln + 180) % 20))];
  let best: { lat: number; lng: number } | null = null, bestD = Infinity;
  for (const dl of [-1, 0, 1]) for (const dn of [-1, 0, 1]) {
    const p = decodePlusCode(prefix(lat0 + dl + 0.5, lng0 + dn + 0.5) + code);
    if (!p) continue;
    const dist = Math.abs(p.lat - ref.lat) + Math.abs(p.lng - ref.lng);
    if (dist < bestD) { bestD = dist; best = p; }
  }
  return best;
}

/** Turns what an admin types into a position: "7.7933, 6.7269", a full plus code, a short plus code, or a Google Maps link. */
export function parseLocation(text: string, ref: { lat: number; lng: number }): { lat: number; lng: number } | null {
  const t = String(text ?? "").trim();
  if (!t) return null;
  const at = t.match(/@(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/) ?? t.match(/[?&]q=(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/);
  const pair = at ?? t.match(/^\(?\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*\)?$/);
  if (pair) {
    const lat = Number(pair[1]), lng = Number(pair[2]);
    return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat !== 0 || lng !== 0) ? { lat, lng } : null;
  }
  return decodePlusCode(t) ?? recoverPlusCode(t, ref);
}

// ---------- Search ----------
export type KnownPlace = { id: number; name: string; kind: string; aliases: string[]; address: string | null; area: string | null; lat: number; lng: number };

type Db = { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> };

/** Approved places whose name, other names or area contain every word typed. An exact name comes first, then the nearest. */
export async function searchKnownPlaces(db: Db, q: string, near: { lat: number; lng: number } | null): Promise<KnownPlace[]> {
  const words = normName(q).split(" ").filter(Boolean).slice(0, 6);
  if (!words.length) return [];
  try {
    const r = await db.query(
      `select id, name, kind, aliases, address, area, lat, lng from app.known_places
       where status = 'approved' and search_text like all ($1::text[]) order by length(name) limit 40`,
      [words.map((w) => `%${w.replace(/[%_\\]/g, "")}%`)],
    );
    const rows = r.rows.map((x) => ({ id: Number(x.id), name: String(x.name), kind: String(x.kind), aliases: (x.aliases as string[]) ?? [], address: (x.address as string) ?? null, area: (x.area as string) ?? null, lat: Number(x.lat), lng: Number(x.lng) }));
    const nq = normName(q);
    const rank = (p: KnownPlace) => (normName(p.name) === nq || p.aliases.some((a) => normName(a) === nq) ? 0 : normName(p.name).startsWith(nq) ? 1 : 2);
    const dist = (p: KnownPlace) => (near ? Math.abs(p.lat - near.lat) + Math.abs(p.lng - near.lng) : 0);
    return rows.sort((a, b) => rank(a) - rank(b) || dist(a) - dist(b)).slice(0, 8);
  } catch {
    return []; // the table is not there yet, or the database hiccuped: search carries on without it
  }
}

export const placeHit = (p: KnownPlace): Hit => ({ title: p.name, subtitle: [p.address, p.area && !String(p.address ?? "").includes(p.area) ? p.area : null].filter(Boolean).join(", "), lat: p.lat, lng: p.lng, distance_km: null, kind: p.kind, known: true });

/** Drops provider hits that are a place DROP already knows, so a provider's wrong pin for it never shows. */
export function dropOverridden(known: KnownPlace[], others: Hit[]): Hit[] {
  if (!known.length) return others;
  const names = known.flatMap((k) => [k.name, ...k.aliases].map(normName)).filter((n) => n.length >= 4);
  return others.filter((h) => {
    const t = normName(h.title);
    return !names.some((n) => t === n || (n.length >= 6 && t.includes(n)) || (t.length >= 6 && n.includes(t)));
  });
}
