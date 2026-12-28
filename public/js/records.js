// Turns app state into synced records and merges replies from the server.
// No DOM or storage access, so it can be tested in isolation.
//
// state.sync.base holds each record as the server last had it. Whatever differs
// from it is an unsent change, so nothing needs to be queued separately.
export const MAX_TEXT = 100_000;
const MAX_COPIES = 3;

const str = (v, max = 5000) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v, d = 0) => (Number.isFinite(v) ? v : d);
const count = (v, d = 0) => Math.max(0, Math.floor(num(v, d)));
export const validId = (id) => typeof id === "string" && /^[\w-]{1,100}$/.test(id);

// ---- One fixed shape per kind, so records can be compared as text ----
export const projectData = (p) => ({
  name: str(p.name, 200) || "Untitled",
  sections: Array.isArray(p.sections) && p.sections.length ? p.sections.slice(0, 50).map((x) => str(x, 100)) : ["Main"],
  text: str(p.text, MAX_TEXT),
  created: num(p.created),
  copies: Array.isArray(p.copies) ? p.copies.slice(-MAX_COPIES).map((x) => str(x, MAX_TEXT)) : [],
});

export const posData = (p) => ({
  pos: { section: count(p.pos?.section), iteration: count(p.pos?.iteration, 1), row: count(p.pos?.row, 1), stitch: count(p.pos?.stitch) },
});

export const stitchData = (s) => ({
  abbr: str(s.abbr, 40).trim(),
  name: str(s.name, 200).trim(),
  steps: Array.isArray(s.steps) ? s.steps.slice(0, 50).map((x) => str(x, 1000)) : [],
  notes: str(s.notes, 2000),
});

const clean = { project: projectData, pos: posData, stitch: stitchData };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const keyOf = (kind, id) => `${kind}:${id}`;

export const newSync = (user) => ({ user, since: 0, base: {} });

/** Everything that differs from what the server has, projects first. */
export function collectChanges(state) {
  const { base } = state.sync;
  const seen = new Set();
  const out = [];
  const check = (kind, id, data) => {
    const key = keyOf(kind, id);
    seen.add(key);
    if (!base[key] || !same(base[key].data, data)) out.push({ kind, id, data, base: base[key]?.rev || 0 });
  };
  state.projects.forEach((p) => check("project", p.id, projectData(p)));
  state.projects.forEach((p) => check("pos", p.id, posData(p)));
  state.customStitches.forEach((s) => check("stitch", s.id, stitchData(s)));
  for (const [key, b] of Object.entries(base)) {
    if (seen.has(key) || b.data === null) continue;
    const i = key.indexOf(":");
    out.push({ kind: key.slice(0, i), id: key.slice(i + 1), data: null, base: b.rev });
  }
  return out;
}

/** Field by field: keep what changed here since `base`, take the rest from the server. */
function merge(base, local, remote) {
  const out = {};
  for (const f of Object.keys(remote)) out[f] = base && !same(local[f], base[f]) ? local[f] : remote[f];
  return out;
}

function mergeProject(base, local, remote) {
  const out = merge(base, local, remote);
  const bothChanged = local.text !== remote.text && (!base || (local.text !== base.text && remote.text !== base.text));
  if (bothChanged) {
    const other = out.text === local.text ? remote.text : local.text;
    if (other.trim() && !out.copies.includes(other)) out.copies = [...out.copies, other].slice(-MAX_COPIES);
  }
  return out;
}

/** Two devices can each add the same abbreviation. Keep both and rename one, the same way on every device. */
function fixDuplicateStitches(state, changed) {
  const { base } = state.sync;
  const synced = (s) => !!base[keyOf("stitch", s.id)];
  const order = [...state.customStitches].sort((a, b) => synced(b) - synced(a) || (a.id < b.id ? -1 : 1));
  const taken = new Map();
  const all = new Set(order.map((s) => s.abbr.toLowerCase()));
  for (const s of order) {
    const twin = taken.get(s.abbr.toLowerCase());
    if (!twin) { taken.set(s.abbr.toLowerCase(), s); continue; }
    changed.add(keyOf("stitch", s.id));
    if (!synced(s) && same(stitchData(s), stitchData(twin))) {
      state.customStitches = state.customStitches.filter((x) => x !== s);
      continue;
    }
    let n = 2, name;
    do name = `${s.abbr.slice(0, 34)} (${n++})`; while (all.has(name.toLowerCase()));
    s.abbr = name;
    all.add(name.toLowerCase());
    taken.set(name.toLowerCase(), s);
  }
}

/**
 * Apply a server reply to `state`. Existing project objects are updated in place.
 * `heldId` is a project being typed in: its content is left alone and asked for again later.
 * Returns the keys of records that changed here.
 */
export function applyReply(state, sent, reply, heldId = null) {
  const { sync } = state;
  const { base } = sync;
  const changed = new Set();
  const acceptedRev = new Map(reply.accepted.map((a) => [keyOf(a.kind, a.id), a.rev]));
  const setBase = (key, rev, data, isLocal) => {
    if (data === null && !isLocal) delete base[key];
    else base[key] = { rev, data };
  };
  for (const c of sent) {
    const key = keyOf(c.kind, c.id);
    if (acceptedRev.has(key)) setBase(key, acceptedRev.get(key), c.data, false);
  }

  let held = false;
  const rank = { project: 0, pos: 1, stitch: 2 };
  const items = reply.items.filter((i) => i.kind in rank).sort((a, b) => rank[a.kind] - rank[b.kind]);
  for (const { kind, id, rev, data } of items) {
    const key = keyOf(kind, id);
    if (acceptedRev.get(key) === rev || base[key]?.rev >= rev) continue;
    if (kind === "project" && id === heldId) { held = true; continue; }
    const before = base[key]?.data ?? null;
    const remote = data === null ? null : clean[kind](data);
    const project = kind === "stitch" ? null : state.projects.find((p) => p.id === id);
    const local = kind === "stitch" ? state.customStitches.find((s) => s.id === id) : project;

    if (!local) {
      // `before` set means it was deleted here: keep it deleted, and the next push tells the server.
      if (remote && !before && kind === "project") {
        state.projects.push({ id, ...remote, pos: { section: 0, iteration: 1, row: 1, stitch: 0 }, undo: [] });
        changed.add(key);
      } else if (remote && !before && kind === "stitch") {
        state.customStitches.push({ id, ...remote });
        changed.add(key);
      }
      setBase(key, rev, remote, false);
      continue;
    }

    const mine = clean[kind](local);
    if (remote === null) {
      // Deleted elsewhere. Keep it only if it has unsent edits here; those then bring it back.
      const edited = !before || !same(before, mine);
      const keep = kind === "pos" || edited;
      if (!keep) {
        if (kind === "project") state.projects = state.projects.filter((p) => p !== local);
        else state.customStitches = state.customStitches.filter((s) => s !== local);
        changed.add(key);
      }
      setBase(key, rev, null, keep);
      continue;
    }

    const merged = kind === "project" ? mergeProject(before, mine, remote) : merge(before, mine, remote);
    if (!same(merged, mine)) {
      if (kind === "pos") {
        local.pos = merged.pos;
        local.undo = [];
      } else Object.assign(local, merged);
      changed.add(key);
    }
    setBase(key, rev, remote, true);
  }
  fixDuplicateStitches(state, changed);
  if (changed.size) state.projects.sort((a, b) => b.created - a.created);
  if (!held) sync.since = Math.max(sync.since, reply.rev);
  return changed;
}

/** Split changes into requests the server accepts (40 records, about 2 MB). */
export function nextBatch(changes) {
  const out = [];
  let size = 0;
  for (const c of changes) {
    size += JSON.stringify(c).length;
    if (out.length && (out.length >= 40 || size > 2_000_000)) break;
    out.push(c);
  }
  return out;
}

/**
 * Exchange records until both sides match. `send(body)` returns the server's reply, or null to stop.
 * `heldId()` names a project being typed in, `applied(keys)` runs after each reply.
 */
export async function exchange(state, send, { heldId = () => null, applied = () => {} } = {}) {
  for (let round = 0; round < 200; round++) {
    const { since } = state.sync;
    // A browser that just joined looks first, so it can match up what it already has.
    const sent = since === 0 && round === 0 ? [] : nextBatch(collectChanges(state));
    const reply = await send({ since, changes: sent });
    if (!reply) return;
    applied(applyReply(state, sent, reply, heldId()));
    // A refused change always comes with news, which moves `since`. No movement means it's held for later.
    const progress = round === 0 || reply.accepted.length || state.sync.since > since;
    if (!collectChanges(state).length || !progress) return;
  }
}
