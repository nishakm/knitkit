// App state in localStorage, plus JSON backup export/import.
import { MAX_TEXT, validId, stitchData } from "./records.js";

const KEY = "knit-helper:v1";

const empty = () => ({ version: 1, projects: [], customStitches: [], lastBackup: null, sync: null });

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.version === 1) return { ...empty(), ...s };
  } catch {}
  return empty();
}

export const state = load();

let afterSave = () => {};
export const onSave = (fn) => (afterSave = fn);

/** Save a change the user made: keeps it here and lets sync know. */
export function save() {
  persist();
  afterSave();
}

/** Write to this browser only. */
export function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) {
    alert("Could not save: browser storage is full or blocked. Export a backup now.");
  }
}

/** Another tab saved: take over its state, keeping project objects that open views hold on to. */
export function reloadFromStorage() {
  const next = load();
  next.projects = next.projects.map((p) => {
    const mine = getProject(p.id);
    return mine ? Object.assign(mine, p) : p;
  });
  Object.assign(state, next);
}
export const isStateKey = (key) => key === KEY;

export function uid() {
  return globalThis.crypto?.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
}

export function newProject(name) {
  const p = {
    id: uid(),
    name,
    sections: ["Main"],
    pos: { section: 0, iteration: 1, row: 1, stitch: 0 },
    undo: [],
    text: "",
    copies: [],
    created: Date.now(),
  };
  state.projects.unshift(p);
  save();
  return p;
}

export function getProject(id) {
  return state.projects.find((p) => p.id === id);
}

export function deleteProject(id) {
  state.projects = state.projects.filter((p) => p.id !== id);
  save();
}

// ---- Backup ----
const str = (v, max = 5000) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v, d = 0) => (Number.isFinite(v) ? v : d);

const cleanId = (id) => (validId(id) ? id : uid());
const cleanStitch = (s) => ({ id: cleanId(s.id), ...stitchData(s) });

function cleanProject(p) {
  const sections = Array.isArray(p.sections) && p.sections.length ? p.sections.slice(0, 50).map((x) => str(x, 100)) : ["Main"];
  const pos = p.pos || {};
  return {
    id: cleanId(p.id),
    name: str(p.name, 200) || "Untitled",
    sections,
    pos: {
      section: Math.min(Math.max(0, num(pos.section)), sections.length - 1),
      iteration: Math.max(0, num(pos.iteration, 1)),
      row: Math.max(0, num(pos.row, 1)),
      stitch: Math.max(0, num(pos.stitch)),
    },
    undo: [],
    text: str(p.text, MAX_TEXT),
    copies: Array.isArray(p.copies) ? p.copies.slice(0, 3).map((x) => str(x, MAX_TEXT)) : [],
    created: num(p.created, Date.now()),
  };
}

export function exportBackup() {
  state.lastBackup = Date.now();
  save();
  const { version, customStitches, lastBackup } = state;
  const data = { app: "knit-helper", version, customStitches, lastBackup, projects: state.projects.map((p) => ({ ...p, undo: [] })) };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const file = new File([blob], `knit-helper-backup-${new Date().toISOString().slice(0, 10)}.json`, { type: "application/json" });
  if (navigator.canShare?.({ files: [file] })) {
    navigator.share({ files: [file], title: "Knit Helper backup" }).catch(() => {});
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** mode: "merge" adds items not already present; "replace" overwrites everything. Returns a summary. */
export function importBackup(text, mode) {
  const data = JSON.parse(text);
  if (!data || data.version !== 1 || !Array.isArray(data.projects) || !Array.isArray(data.customStitches)) {
    throw new Error("This doesn't look like a Knit Helper backup.");
  }
  const projects = data.projects.map(cleanProject);
  const stitches = data.customStitches.map(cleanStitch).filter((s) => s.abbr && s.name);
  if (mode === "replace") {
    state.projects = projects;
    state.customStitches = stitches;
  } else {
    const ids = new Set(state.projects.map((p) => p.id));
    const abbrs = new Set(state.customStitches.map((s) => s.abbr.toLowerCase()));
    projects.filter((p) => !ids.has(p.id)).forEach((p) => state.projects.push(p));
    stitches.filter((s) => !abbrs.has(s.abbr.toLowerCase())).forEach((s) => state.customStitches.push(s));
  }
  save();
  return { projects: projects.length, stitches: stitches.length };
}
