// The shared stitch library plus the user's own stitches.
// The library is the bundled file with the owner's changes from the server on top.
import { state, save, uid } from "./store.js";
import { stitchData } from "./records.js";
import { api } from "./api.js";

const CACHE = "knit-helper:library"; // the owner's changes, kept for offline use
let bundled = [];
let changes = [];

export async function loadLibrary() {
  try { changes = JSON.parse(localStorage.getItem(CACHE)) || []; } catch {}
  try {
    const res = await fetch("data/stitches.json");
    bundled = (await res.json()).map((s) => ({ id: s.abbr, ...s }));
  } catch {
    bundled = [];
  }
}

function useChanges(items) {
  const text = JSON.stringify(items);
  if (text === JSON.stringify(changes)) return false;
  changes = items;
  try { localStorage.setItem(CACHE, text); } catch {} // still works until the page closes
  return true;
}

/** Fetch the owner's latest changes. Resolves to true if anything is different. */
export const refreshLibrary = () => api("library").then((r) => useChanges(r.items), () => false);

function library() {
  const byId = new Map(bundled.map((s) => [s.id, s]));
  for (const { id, data } of changes) data ? byId.set(id, { id, ...data }) : byId.delete(id);
  return [...byId.values()].map((s) => ({ ...s, shared: true }));
}

/** On a shared abbreviation, the user's own stitch comes first. */
export const allStitches = () =>
  [...state.customStitches.map((s) => ({ ...s, shared: false })), ...library()].sort((a, b) =>
    a.abbr.localeCompare(b.abbr, undefined, { sensitivity: "base" })
  );

export const findStitch = (abbr) => allStitches().find((s) => s.abbr.toLowerCase() === abbr.toLowerCase());

const saveShared = async (id, data) => useChanges((await api("library", { method: "POST", json: { id, data } })).items);

/** Add a stitch, or change `existing`. `share` puts it in the library, which the server allows only for the owner. */
export async function saveStitch(input, existing, share) {
  const data = stitchData({ ...input, steps: input.steps.map((s) => s.trim()).filter(Boolean), notes: input.notes.trim() });
  if (!data.abbr || !data.name) throw new Error("Abbreviation and name are required.");
  const abbr = data.abbr.toLowerCase();
  const clash = existing?.abbr.toLowerCase() === abbr && existing.shared === share
    ? null
    : allStitches().find((s) => s.abbr.toLowerCase() === abbr && !(s.id === existing?.id && s.shared === existing.shared));
  if (clash) throw new Error(`"${clash.abbr}" already exists.`);
  if (share) {
    await saveShared(existing?.id || uid(), data);
    if (existing && !existing.shared) removeOwn(existing.id); // moved from the owner's own stitches
    return;
  }
  const own = { id: existing?.id || uid(), ...data };
  const i = state.customStitches.findIndex((s) => s.id === own.id);
  if (i >= 0) state.customStitches[i] = own;
  else state.customStitches.push(own);
  save();
}

function removeOwn(id) {
  state.customStitches = state.customStitches.filter((s) => s.id !== id);
  save();
}

export async function deleteStitch(s) {
  if (s.shared) await saveShared(s.id, null);
  else removeOwn(s.id);
}

/** Regex matching any known abbreviation as a whole token (longest first). */
export function abbreviationRegex() {
  const list = allStitches()
    .map((s) => s.abbr)
    .sort((a, b) => b.length - a.length)
    .map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!list.length) return null;
  return new RegExp(`(?<![\\w/])(${list.join("|")})(?![\\w/])`, "gi");
}
