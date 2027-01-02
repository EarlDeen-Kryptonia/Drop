import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { audit, guard } from "../lib/permissions";
import { readBody, validationFailed } from "../lib/legacy";
import { PLACE_KINDS, isKind, parseLocation, searchText } from "../lib/known-places";

/** Admin > DROP Places: add, edit, hide and import places, and approve the ones passengers named. */
export const adminPlacesRoutes = new Hono<AppEnv>();
type C = Context<AppEnv>;

const REF = { lat: 7.8, lng: 6.74 }; // Lokoja: where a short plus code is read from
const STATUSES = ["approved", "pending", "rejected", "hidden"] as const;
const idParam = (c: C) => { const n = Number(c.req.param("id")); return Number.isInteger(n) && n > 0 ? n : null; };
const zodErrors = (e: z.ZodError) => { const o: Record<string, string[]> = {}; for (const i of e.issues) (o[String(i.path.join(".") || "body")] ??= []).push(i.message); return o; };
const aliasList = (v: unknown): string[] => (Array.isArray(v) ? v : String(v ?? "").split(/[;|\n]/)).map((x) => String(x).trim()).filter(Boolean).slice(0, 10).map((x) => x.slice(0, 80));

const base = z.object({
  name: z.string().trim().min(2).max(120),
  kind: z.string().refine(isKind, "Pick a type from the list."),
  aliases: z.union([z.array(z.string()), z.string()]).optional(),
  address: z.string().trim().max(200).optional(),
  area: z.string().trim().max(80).optional(),
  location: z.string().trim().min(3).max(300),
});

adminPlacesRoutes.get("/admin/known-places", ...guard("known_places list"), async (c) => {
  const db = c.get("db");
  const status = STATUSES.find((s) => s === c.req.query("status")) ?? "approved";
  const q = String(c.req.query("q") ?? "").trim().toLowerCase().slice(0, 80);
  try {
    const rows = (await db.query(
      `select p.id, p.name, p.kind, p.aliases, p.address, p.area, p.lat, p.lng, p.status, p.source, p.created_at,
              u.first_name as by_first, u.last_name as by_last
         from app.known_places p left join app.users u on u.id = p.submitted_by
        where p.status = $1 and ($2 = '' or p.search_text like '%' || $2 || '%')
        order by p.created_at desc limit 300`, [status, q],
    )).rows;
    const counts = (await db.query("select status, count(*)::int as n from app.known_places group by status")).rows;
    return c.json({ data: { places: rows, counts: Object.fromEntries(counts.map((x) => [x.status, x.n])), kinds: PLACE_KINDS, status } });
  } catch {
    return c.json({ data: { not_ready: true, places: [], counts: {}, kinds: PLACE_KINDS, status } });
  }
});

adminPlacesRoutes.post("/admin/known-places", ...guard("known_places add"), async (c) => {
  const p = base.safeParse(await readBody(c));
  if (!p.success) return validationFailed(c, zodErrors(p.error));
  const pos = parseLocation(p.data.location, REF);
  if (!pos) return validationFailed(c, { location: ["Use a pin like 7.7933, 6.7269, a plus code like QPVG+8QM, or a Google Maps link."] });
  const aliases = aliasList(p.data.aliases);
  const r = await c.get("db").query(
    `insert into app.known_places (name, kind, aliases, search_text, address, area, lat, lng, status, source, reviewed_by, reviewed_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, 'approved', 'admin', $9, now()) returning id`,
    [p.data.name, p.data.kind, aliases, searchText(p.data.name, aliases, p.data.area), p.data.address || null, p.data.area || null, pos.lat, pos.lng, c.get("user").id],
  );
  await audit(c, "known_place_add", String(r.rows[0].id), { name: p.data.name, kind: p.data.kind });
  return c.json({ message: "Added.", id: Number(r.rows[0].id), lat: pos.lat, lng: pos.lng });
});

adminPlacesRoutes.put("/admin/known-places/:id", ...guard("known_places edit"), async (c) => {
  const id = idParam(c);
  if (!id) return c.json({ message: "Not found", status: 404 }, 404);
  const p = base.partial().extend({ status: z.enum(STATUSES).optional() }).safeParse(await readBody(c));
  if (!p.success) return validationFailed(c, zodErrors(p.error));
  const db = c.get("db");
  const cur = (await db.query("select name, aliases, area from app.known_places where id = $1", [id])).rows[0];
  if (!cur) return c.json({ message: "Not found", status: 404 }, 404);
  const d = p.data;
  let pos: { lat: number; lng: number } | null = null;
  if (d.location !== undefined) {
    pos = parseLocation(d.location, REF);
    if (!pos) return validationFailed(c, { location: ["Use a pin like 7.7933, 6.7269, a plus code like QPVG+8QM, or a Google Maps link."] });
  }
  const name = d.name ?? String(cur.name);
  const aliases = d.aliases !== undefined ? aliasList(d.aliases) : (cur.aliases as string[]);
  const area = d.area !== undefined ? d.area || null : (cur.area as string | null);
  await db.query(
    `update app.known_places set name = $2, kind = coalesce($3, kind), aliases = $4, search_text = $5, address = case when $6::boolean then $7 else address end,
            area = $8, lat = coalesce($9, lat), lng = coalesce($10, lng), status = coalesce($11, status),
            reviewed_by = case when $11::text is not null then $12 else reviewed_by end, reviewed_at = case when $11::text is not null then now() else reviewed_at end, updated_at = now()
      where id = $1`,
    [id, name, d.kind ?? null, aliases, searchText(name, aliases, area), d.address !== undefined, d.address || null, area, pos?.lat ?? null, pos?.lng ?? null, d.status ?? null, c.get("user").id],
  );
  await audit(c, "known_place_edit", String(id), { status: d.status, name: d.name });
  return c.json({ message: "Saved." });
});

/** Tiny CSV reader: commas, "quoted, fields" and doubled quotes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); if (row.some((x) => x.trim())) rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

/** Columns: name, type, location (pin, plus code or map link), other names (separate with ;), address, area. The first row may be headings. */
adminPlacesRoutes.post("/admin/known-places/import", ...guard("known_places add"), async (c) => {
  const body = (await readBody(c)) as { csv?: unknown };
  const rows = parseCsv(String(body.csv ?? "").slice(0, 200_000));
  if (rows.length && /^name$/i.test(rows[0][0]?.trim() ?? "")) rows.shift();
  if (!rows.length) return validationFailed(c, { csv: ["Paste at least one row."] });
  if (rows.length > 500) return validationFailed(c, { csv: ["Up to 500 rows at a time."] });
  const db = c.get("db");
  let added = 0; const skipped: string[] = [];
  for (const [i, r] of rows.entries()) {
    const [name = "", kindRaw = "", loc = "", alt = "", address = "", area = ""] = r.map((x) => x.trim());
    const kind = kindRaw.toLowerCase();
    const pos = parseLocation(loc, REF);
    if (name.length < 2) { skipped.push(`Row ${i + 1}: no name`); continue; }
    if (!isKind(kind)) { skipped.push(`Row ${i + 1} (${name}): type "${kindRaw}" is not one of ${PLACE_KINDS.join(", ")}`); continue; }
    if (!pos) { skipped.push(`Row ${i + 1} (${name}): could not read the location "${loc}"`); continue; }
    const dup = await db.query("select 1 from app.known_places where lower(name) = lower($1) and abs(lat - $2) < 0.003 and abs(lng - $3) < 0.003 and status <> 'rejected' limit 1", [name, pos.lat, pos.lng]);
    if (dup.rowCount) { skipped.push(`Row ${i + 1} (${name}): already in the list`); continue; }
    const aliases = aliasList(alt);
    await db.query(
      `insert into app.known_places (name, kind, aliases, search_text, address, area, lat, lng, status, source, reviewed_by, reviewed_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'approved', 'import', $9, now())`,
      [name.slice(0, 120), kind, aliases, searchText(name, aliases, area), address.slice(0, 200) || null, area.slice(0, 80) || null, pos.lat, pos.lng, c.get("user").id],
    );
    added++;
  }
  await audit(c, "known_place_import", "import", { added, skipped: skipped.length });
  return c.json({ message: `Added ${added} place${added === 1 ? "" : "s"}${skipped.length ? `, skipped ${skipped.length}` : ""}.`, added, skipped: skipped.slice(0, 50) });
});
