// Bundled stitch library merged with user-added stitches.
import { state, save, uid } from "./store.js";

let bundled = [];

export async function loadBundled() {
  try {
    const res = await fetch("data/stitches.json");
    bundled = (await res.json()).map((s) => ({ ...s, builtin: true }));
  } catch {
    bundled = [];
  }
}

export const allStitches = () =>
  [...bundled, ...state.customStitches.map((s) => ({ ...s, builtin: false }))].sort((a, b) =>
    a.abbr.localeCompare(b.abbr, undefined, { sensitivity: "base" })
  );

export const findStitch = (abbr) => allStitches().find((s) => s.abbr.toLowerCase() === abbr.toLowerCase());

/** Returns an error message, or null if saved. Pass `id` to edit an existing custom stitch. */
export function saveCustomStitch({ id, abbr, name, steps, notes }) {
  abbr = abbr.trim();
  name = name.trim();
  if (!abbr || !name) return "Abbreviation and name are required.";
  const clash = allStitches().find((s) => s.abbr.toLowerCase() === abbr.toLowerCase() && s.id !== id);
  if (clash) return `"${clash.abbr}" already exists.`;
  const clean = { id: id || uid(), abbr, name, steps: steps.map((s) => s.trim()).filter(Boolean), notes: notes.trim() };
  const i = state.customStitches.findIndex((s) => s.id === clean.id);
  if (i >= 0) state.customStitches[i] = clean;
  else state.customStitches.push(clean);
  save();
  return null;
}

export function deleteCustomStitch(id) {
  state.customStitches = state.customStitches.filter((s) => s.id !== id);
  save();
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
