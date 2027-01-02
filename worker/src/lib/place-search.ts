// Place search helpers: the Mapbox Search Box response parser, and the merge that joins several providers' answers.
export type Hit = { title: string; subtitle: string; lat: number; lng: number; distance_km: number | null; kind?: string; known?: boolean };

type MapboxFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    name?: string; name_preferred?: string; feature_type?: string; full_address?: string; address?: string; place_formatted?: string;
    coordinates?: { latitude?: number; longitude?: number };
  };
};

/** Turns a Mapbox Search Box /forward response into hits. Rows without a usable position are dropped. */
export function mapboxHits(json: unknown): Hit[] {
  const features = (json as { features?: MapboxFeature[] } | null)?.features;
  if (!Array.isArray(features)) return [];
  const out: Hit[] = [];
  for (const f of features) {
    const p = f.properties ?? {};
    const lng = Number(p.coordinates?.longitude ?? f.geometry?.coordinates?.[0]);
    const lat = Number(p.coordinates?.latitude ?? f.geometry?.coordinates?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;
    const title = (p.name_preferred || p.name || p.address || "").trim();
    if (!title) continue;
    // Streets and places carry their area in place_formatted; businesses and addresses carry a full address.
    const subtitle = (p.feature_type === "poi" || p.feature_type === "address" ? p.full_address || p.place_formatted : p.place_formatted || p.full_address) ?? "";
    out.push({ title, subtitle: subtitle.trim(), lat, lng, distance_km: null });
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Joins lists in priority order, dropping a later hit that is the same name, or within about 40 m of one already kept. */
export function mergeHits(lists: Hit[][], max = 8): Hit[] {
  const out: Hit[] = [];
  for (const list of lists) {
    for (const h of list) {
      const dup = out.some((k) => norm(k.title) === norm(h.title) || (Math.abs(k.lat - h.lat) < 0.0004 && Math.abs(k.lng - h.lng) < 0.0004 && norm(k.title).slice(0, 4) === norm(h.title).slice(0, 4)));
      if (!dup) out.push(h);
      if (out.length >= max) return out;
    }
  }
  return out;
}

/**
 * The Search Box request for what a person has typed. Biased to the passenger, limited to one country.
 * Mapbox's auto_complete mode returns nothing for full business names (a live check for "qube luxury lifestyle" found the place
 * without it and nothing with it), so the plain request goes first and auto_complete is a second try for half-typed words.
 */
export function mapboxSearchUrl(token: string, q: string, near: { lat: number; lng: number } | null, country: string, autoComplete = false): string {
  const u = new URL("https://api.mapbox.com/search/searchbox/v1/forward");
  u.searchParams.set("q", q);
  u.searchParams.set("limit", "8");
  u.searchParams.set("language", "en");
  u.searchParams.set("country", country);
  if (autoComplete) u.searchParams.set("auto_complete", "true");
  if (near) u.searchParams.set("proximity", `${near.lng},${near.lat}`);
  u.searchParams.set("access_token", token);
  return u.toString();
}
