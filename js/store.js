// App state in localStorage, plus JSON backup export/import.
const KEY = "knit-helper:v1";

const empty = () => ({ version: 1, projects: [], customStitches: [], lastBackup: null });

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.version === 1) return { ...empty(), ...s };
  } catch {}
  return empty();
}

export const state = load();

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch (e) {
    alert("Could not save: browser storage is full or blocked. Export a backup now.");
  }
}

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
    patternId: null,
    patternType: null,
    bar: { y: 0, rowHeight: 24, linked: false },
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

function cleanStitch(s) {
  return {
    id: str(s.id, 100) || uid(),
    abbr: str(s.abbr, 40).trim(),
    name: str(s.name, 200).trim(),
    steps: Array.isArray(s.steps) ? s.steps.slice(0, 50).map((x) => str(x, 1000)) : [],
    notes: str(s.notes, 2000),
  };
}

function cleanProject(p) {
  const sections = Array.isArray(p.sections) && p.sections.length ? p.sections.slice(0, 50).map((x) => str(x, 100)) : ["Main"];
  const pos = p.pos || {};
  return {
    id: str(p.id, 100) || uid(),
    name: str(p.name, 200) || "Untitled",
    sections,
    pos: {
      section: Math.min(Math.max(0, num(pos.section)), sections.length - 1),
      iteration: Math.max(0, num(pos.iteration, 1)),
      row: Math.max(0, num(pos.row, 1)),
      stitch: Math.max(0, num(pos.stitch)),
    },
    undo: [],
    text: str(p.text, 50000),
    patternId: null, // pattern files are not part of the backup
    patternType: null,
    bar: { y: num(p.bar?.y), rowHeight: Math.max(1, num(p.bar?.rowHeight, 24)), linked: !!p.bar?.linked },
    created: num(p.created, Date.now()),
  };
}

export function exportBackup() {
  state.lastBackup = Date.now();
  save();
  const data = { app: "knit-helper", ...state, projects: state.projects.map((p) => ({ ...p, undo: [] })) };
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
