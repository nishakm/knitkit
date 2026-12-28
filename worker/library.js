// The shared stitch library: the owner's additions, edits and deletions.
const text = (v, max) => typeof v === "string" && v.length <= max;

export async function getLibrary(c) {
  const { results } = await c.env.DB.prepare("SELECT id, data FROM library ORDER BY id").all();
  return c.json({ items: results.map((r) => ({ id: r.id, data: r.data === null ? null : JSON.parse(r.data) })) });
}

export async function saveToLibrary(c) {
  const { id, data } = (await c.req.json().catch(() => null)) ?? {};
  const valid = text(id, 100) && id && (data === null || (
    text(data?.abbr, 40) && data.abbr.trim() && text(data.name, 200) && data.name.trim() && text(data.notes, 2000) &&
    Array.isArray(data.steps) && data.steps.length <= 50 && data.steps.every((s) => text(s, 1000))));
  if (!valid) return c.json({ error: "That stitch is incomplete or too long." }, 400);
  const row = data && JSON.stringify({ abbr: data.abbr.trim(), name: data.name.trim(), steps: data.steps, notes: data.notes });
  await c.env.DB.prepare("INSERT INTO library (id, data) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data").bind(id, row).run();
  return getLibrary(c);
}
