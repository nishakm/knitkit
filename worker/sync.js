// Record sync. Each record has a revision; a change is accepted only if it was
// based on the latest one. Otherwise the client merges and sends it again.
const KINDS = new Set(["project", "pos", "stitch"]);
export const MAX_CHANGES = 40; // D1 allows 50 queries per request on the free plan
const MAX_DATA = 1_000_000;
const MAX_ITEMS = 5000;
export const validId = (id) => typeof id === "string" && /^[\w-]{1,100}$/.test(id);

export async function sync(c) {
  const db = c.env.DB;
  const uid = c.get("user").id;
  const body = await c.req.json().catch(() => null);
  const since = body?.since;
  const changes = body?.changes;
  if (!Number.isInteger(since) || since < 0 || !Array.isArray(changes) || changes.length > MAX_CHANGES) {
    return c.json({ error: "Bad sync request." }, 400);
  }
  const rows = [];
  for (const ch of changes) {
    const data = ch?.data === null ? null : JSON.stringify(ch?.data);
    if (!KINDS.has(ch?.kind) || !validId(ch.id) || !Number.isInteger(ch.base) || ch.base < 0 || data === undefined ||
        (data !== null && (!data.startsWith("{") || data.length > MAX_DATA))) {
      return c.json({ error: "Bad sync request." }, 400);
    }
    rows.push([ch.kind, ch.id, data, ch.base]);
  }

  const statements = [];
  if (rows.length) {
    const { n } = await db.prepare("SELECT COUNT(*) AS n FROM items WHERE user_id = ?").bind(uid).first();
    if (n + rows.length > MAX_ITEMS) return c.json({ error: "This account is full. Delete some projects or stitches." }, 413);
    statements.push(db.prepare("UPDATE users SET rev = rev + 1 WHERE id = ?").bind(uid));
    for (const [kind, id, data, base] of rows) {
      statements.push(db.prepare(
        `INSERT INTO items (user_id, kind, id, data, rev)
         SELECT ?1, ?2, ?3, ?4, (SELECT rev FROM users WHERE id = ?1)
         WHERE COALESCE((SELECT rev FROM items WHERE user_id = ?1 AND kind = ?2 AND id = ?3), 0) = ?5
         ON CONFLICT (user_id, kind, id) DO UPDATE SET data = excluded.data, rev = excluded.rev
         RETURNING kind, id, rev`
      ).bind(uid, kind, id, data, base));
    }
  }
  statements.push(db.prepare("SELECT rev FROM users WHERE id = ?").bind(uid));
  statements.push(db.prepare("SELECT kind, id, data, rev FROM items WHERE user_id = ? AND rev > ? ORDER BY rev").bind(uid, since));
  // A batch is one transaction, so revisions never appear out of order.
  const results = await db.batch(statements);
  const items = results.at(-1).results;
  const accepted = rows.length ? results.slice(1, 1 + rows.length).flatMap((r) => r.results) : [];
  return c.json({
    rev: results.at(-2).results[0].rev,
    accepted,
    items: items.map((i) => ({ ...i, data: i.data === null ? null : JSON.parse(i.data) })),
  });
}
