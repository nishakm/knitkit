// Keeps this browser and the server in step. Everything is saved here first.
import { state, persist, onSave, reloadFromStorage, isStateKey } from "./store.js";
import { api } from "./api.js";
import { newSync, collectChanges, exchange } from "./records.js";

const ASIDE = "knit-helper:aside"; // projects kept out of an account, restored at sign-out
let view = { heldProject: () => null, changed: () => {}, status: () => {} };
let status = "idle"; // idle | syncing | offline | error | signin
let message = "";
let lastSynced = 0;
let running = null;
let again = false;
let timer;

function setStatus(s, m = "") {
  status = s;
  message = m;
  view.status();
}

export function statusText() {
  if (!state.sync) return "";
  if (status === "signin") return "Not syncing. Sign in again.";
  if (status === "offline") return "Offline. Changes are saved here and will sync later.";
  if (status === "error") return `Sync problem: ${message}`;
  if (status === "syncing") return "Syncing…";
  if (!lastSynced) return "Not synced yet";
  return `Synced at ${new Date(lastSynced).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}
export const needsSignIn = () => status === "signin";
export function schedule(delay = 1500) {
  if (!state.sync || status === "signin") return;
  clearTimeout(timer);
  timer = setTimeout(syncNow, delay);
}

export function syncNow() {
  if (!state.sync) return Promise.resolve();
  if (running) { again = true; return running; }
  clearTimeout(timer);
  running = run().finally(() => {
    running = null;
    if (again) { again = false; schedule(300 + Math.random() * 1000); } // random, so two tabs don't keep interrupting each other
  });
  return running;
}

async function run() {
  const sync = state.sync;
  setStatus("syncing");
  const changed = new Set();
  try {
    let stopped = false;
    await exchange(state, async (json) => {
      const reply = await api("sync", { method: "POST", json, keepalive: document.hidden && JSON.stringify(json).length < 50_000 });
      if (state.sync === sync) return reply;
      stopped = true;
      return null;
    }, {
      heldId: view.heldProject,
      applied: (keys) => { keys.forEach((k) => changed.add(k)); persist(); },
    });
    if (stopped) { again = true; return; } // signed out, or another tab took over
    lastSynced = Date.now();
    setStatus("idle");
  } catch (e) {
    if (e.status === 401) setStatus("signin");
    else if (e.status === 0) setStatus("offline");
    else { console.error(e); setStatus("error", e.message); }
  }
  if (changed.size) view.changed(changed);
}

// ---- Joining and leaving an account ----
export const hasLocalData = () => state.projects.length + state.customStitches.length > 0;

export const hasUnsynced = () => collectChanges(state).length > 0;

/** After a code was accepted. "same" continues, "other" means a different account's data is still here. */
export function compareAccount(user) {
  if (!state.sync) return "new";
  return state.sync.user.id === user.id || state.sync.user.email === user.email ? "same" : "other";
}

export function join(user, keepLocal = true) {
  if (state.sync?.user.id === user.id) state.sync.user = user;
  else {
    if (!keepLocal) {
      localStorage.setItem(ASIDE, JSON.stringify({ projects: state.projects, customStitches: state.customStitches }));
      state.projects = [];
      state.customStitches = [];
    }
    state.sync = newSync(user);
  }
  persist();
  setStatus("idle");
  return syncNow();
}

/** Remove the account's data from this browser and bring back anything that was set aside. */
export function leave() {
  clearTimeout(timer);
  let aside = null;
  try { aside = JSON.parse(localStorage.getItem(ASIDE)); } catch {}
  state.sync = null;
  state.projects = aside?.projects || [];
  state.customStitches = aside?.customStitches || [];
  state.lastBackup = null;
  persist();
  localStorage.removeItem(ASIDE);
  lastSynced = 0;
  setStatus("idle");
}

export function startSync(hooks) {
  view = hooks;
  onSave(() => schedule());
  syncNow();
  document.addEventListener("visibilitychange", () => { if (status !== "signin") syncNow(); });
  window.addEventListener("online", () => syncNow());
  setInterval(() => { if (!document.hidden && status !== "signin") syncNow(); }, 60_000);
  window.addEventListener("storage", (e) => {
    if (!isStateKey(e.key)) return;
    reloadFromStorage();
    if (status === "signin") status = "idle"; // the other tab may have signed in; the next sync finds out
    view.changed(null);
  });
}
