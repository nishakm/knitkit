import { state, save, newProject, getProject, deleteProject, exportBackup, importBackup } from "./store.js";
import { loadLibrary, refreshLibrary, allStitches, findStitch, saveStitch, deleteStitch, abbreviationRegex } from "./stitches.js";
import { convertGauge, estimateYardage, spaceChanges } from "./calculators.js";
import { MAX_TEXT } from "./records.js";
import { startSync, schedule, statusText, needsSignIn } from "./sync.js";
import { accountView, friendsView } from "./account.js";

const app = document.getElementById("app");
const sheet = document.getElementById("sheet");

// ---------- helpers ----------
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(kid));
  return e;
}
const buzz = () => navigator.vibrate?.(10);

function openSheet(...content) {
  sheet.replaceChildren(...content.filter(Boolean), el("button", { class: "btn", onclick: () => sheet.close() }, "Close"));
  if (!sheet.open) sheet.showModal();
}
const closeSheet = () => sheet.open && sheet.close();
let sheetClosed = null;
const onSheetClose = (fn) => (sheetClosed = fn);
sheet.addEventListener("close", () => { const fn = sheetClosed; sheetClosed = null; fn?.(); });
sheet.addEventListener("click", (e) => { if (e.target === sheet) sheet.close(); });

function showStitch(s) {
  openSheet(
    el("h2", {}, s.abbr),
    el("p", { class: "muted" }, s.name),
    s.steps.length ? el("ol", {}, s.steps.map((x) => el("li", {}, x))) : null,
    s.notes ? el("p", { class: "note" }, s.notes) : null
  );
}

/** Render text with known stitch abbreviations as tappable buttons. */
function linkifyStitches(text) {
  const out = document.createDocumentFragment();
  const re = abbreviationRegex();
  if (!re) { out.append(text); return out; }
  let last = 0;
  for (const m of text.matchAll(re)) {
    out.append(text.slice(last, m.index));
    const s = findStitch(m[0]);
    out.append(el("button", { class: "abbr", onclick: () => showStitch(s) }, m[0]));
    last = m.index + m[0].length;
  }
  out.append(text.slice(last));
  return out;
}

// ---------- router ----------
const tabs = [["#/", "Projects"], ["#/stitches", "Stitches"], ["#/calc", "Calculators"], ["#/backup", "Backup"], ["#/account", "Account"]];

function render() {
  needsRedraw = false;
  drawView();
  window.scrollTo(0, 0);
}

function drawView() {
  const hash = location.hash || "#/";
  const route = hash.split("/")[1] || "";
  const tab = { project: "#/", friends: "#/account" }[route] || hash;
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === tab));
  refreshPosition = null;
  if (route === "project") projectView(hash.split("/")[2]);
  else if (route === "stitches") stitchesView();
  else if (route === "calc") calcView();
  else if (route === "backup") backupView();
  else if (route === "account") accountView(ui);
  else if (route === "friends") friendsView(ui);
  else projectsView();
}
window.addEventListener("hashchange", render);

const show = (...kids) => app.replaceChildren(...kids.filter(Boolean));
const statusLine = () => el("p", { class: "muted sync", "aria-live": "polite" }, statusText());
const ui = { el, openSheet, closeSheet, onSheetClose, show, statusLine, render };

// ---------- updates arriving from other devices ----------
let refreshPosition = null; // set by an open project
let needsRedraw = false;
let lastTyped = 0;
for (const type of ["input", "keydown", "focusin"]) document.addEventListener(type, () => (lastTyped = Date.now()));

/** True while someone is part-way through typing, so the screen mustn't be redrawn. */
function typing() {
  const a = document.activeElement;
  if (!a?.matches?.("input, textarea, select") || a.matches("[type=checkbox], [type=file]")) return false;
  // A name that hasn't been committed yet would be lost; a text box left alone for a while is safe.
  if (a.tagName === "INPUT" && a.type !== "range" && a.value !== a.defaultValue) return true;
  return Date.now() - lastTyped < 30_000;
}
const openProject = () => (location.hash.startsWith("#/project/") ? location.hash.split("/")[2] : null);

function redraw() {
  if (sheet.open || typing()) { needsRedraw = true; return; }
  needsRedraw = false;
  const y = window.scrollY;
  drawView();
  window.scrollTo(0, y);
}
// Wait a moment after leaving a field, so a tap on a button isn't lost to a redraw.
const settle = () => setTimeout(() => { if (needsRedraw) redraw(); }, 600);
document.addEventListener("focusout", (e) => {
  if (!e.target.matches?.("input, textarea, select")) return;
  settle();
  schedule(700); // fetch anything held back while typing
});
sheet.addEventListener("close", settle);

/** `keys` lists changed records; null means another tab changed something. */
function remoteChange(keys) {
  const route = (location.hash || "#/").split("/")[1] || "";
  const id = openProject();
  const has = (kind) => !keys || [...keys].some((k) => k.startsWith(`${kind}:`));
  if (id) {
    if (!keys || keys.has(`project:${id}`) || has("stitch")) redraw();
    else if (keys.has(`pos:${id}`)) refreshPosition?.();
  } else if (route === "" ? has("project") || has("pos") : route === "stitches" ? has("stitch") : route === "account" && !keys) redraw();
}

function showStatus() {
  document.querySelectorAll(".sync").forEach((e) => (e.textContent = statusText()));
  if (needsSignIn() && location.hash === "#/account" && !document.querySelector("input[type=email]")) redraw();
}

// ---------- projects list ----------
function projectsView() {
  const input = el("input", { type: "text", placeholder: "New project name", maxlength: "100", "aria-label": "New project name" });
  const add = () => {
    const name = input.value.trim();
    if (!name) return input.focus();
    location.hash = `#/project/${newProject(name).id}`;
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && add());
  app.replaceChildren(
    el("h1", {}, "Projects"),
    state.sync && !needsSignIn() ? statusLine() : el("p", {}, el("a", { class: "back", href: "#/account" }, needsSignIn() ? "Sign in again to keep syncing" : "Sign in to use your projects on other devices")),
    el("div", { class: "row" }, input, el("button", { class: "btn primary", onclick: add }, "Add")),
    state.projects.length
      ? el("ul", { class: "list" }, state.projects.map((p) =>
          el("li", {}, el("a", { href: `#/project/${p.id}` },
            el("strong", {}, p.name),
            el("span", { class: "muted" }, `${p.sections[p.pos.section] ?? p.sections[0]} · row ${p.pos.row} · repeat ${p.pos.iteration}`)))))
      : el("p", { class: "muted" }, "No projects yet. Add one to start counting.")
  );
}

// ---------- project / counter ----------
function projectView(id) {
  const p = getProject(id);
  if (!p) { location.hash = "#/"; return; }
  const snap = () => { p.undo.push(JSON.stringify(p.pos)); if (p.undo.length > 50) p.undo.shift(); };
  const change = (fn) => { snap(); fn(p.pos); save(); buzz(); refresh(); };

  const counter = (label, key, { min = 0, step = 1 } = {}) => {
    const val = el("button", { class: "val", "aria-label": `Set ${label}`, onclick: () => {
      const v = prompt(`Set ${label}`, p.pos[key]);
      if (v !== null && Number.isInteger(+v) && +v >= min) change((pos) => (pos[key] = +v));
    } }, String(p.pos[key]));
    val.dataset.key = key;
    return el("div", { class: "counter" },
      el("span", { class: "label" }, label),
      el("button", { class: "btn round", "aria-label": `${label} minus`, onclick: () => change((pos) => (pos[key] = Math.max(min, pos[key] - step))) }, "−"),
      val,
      el("button", { class: "btn round primary", "aria-label": `${label} plus`, onclick: () => change((pos) => (pos[key] += step)) }, "+"));
  };

  const posBox = el("div", { class: "card" });
  const textBox = el("div", { class: "card" });

  function refresh() {
    const sec = el("select", { "aria-label": "Piece section", onchange: (e) => change((pos) => (pos.section = +e.target.value)) },
      p.sections.map((s, i) => el("option", { value: i, selected: i === p.pos.section }, s)));
    posBox.replaceChildren(
      el("div", { class: "counter" }, el("span", { class: "label" }, "Section"), sec),
      counter("Row", "row", { min: 0 }),
      counter("Stitch", "stitch"),
      counter("Repeat", "iteration"),
      el("div", { class: "row" },
        el("button", { class: "btn primary", onclick: () => change((pos) => { pos.row += 1; pos.stitch = 0; }) }, "Next row"),
        el("button", { class: "btn", disabled: !p.undo.length, onclick: () => { p.pos = JSON.parse(p.undo.pop()); save(); refresh(); } }, "Undo")));
  }
  refreshPosition = refresh;

  // pattern text with tappable abbreviations
  function renderText() {
    const ta = el("textarea", { rows: "5", maxlength: String(MAX_TEXT), placeholder: "Paste or type pattern rows, e.g. “Row 3: k2, 2/2/2 RPC, k2tog”", "aria-label": "Pattern text" }, p.text);
    ta.addEventListener("input", () => { p.text = ta.value; save(); });
    const preview = el("div", { class: "preview" }, linkifyStitches(p.text));
    ta.addEventListener("change", () => preview.replaceChildren(linkifyStitches(p.text)));
    textBox.replaceChildren(el("h2", {}, "Pattern text"), ta, el("p", { class: "muted" }, "Tap a highlighted abbreviation to see how to work it:"), preview, ...(p.copies || []).map(otherVersion));
  }

  /** Text that was changed on two devices at once: the version that lost is offered here. */
  function otherVersion(text) {
    const drop = (keep) => { p.copies = p.copies.filter((t) => t !== text).concat(keep); save(); renderText(); };
    return el("div", { class: "note other" },
      el("strong", {}, "Another device had different text"),
      el("div", { class: "preview" }, text),
      el("div", { class: "row" },
        el("button", { class: "btn", onclick: () => { const mine = p.text; p.text = text; drop(mine.trim() ? [mine] : []); } }, "Use this version"),
        el("button", { class: "btn", onclick: () => { if (confirm("Discard this other version?")) drop([]); } }, "Discard")));
  }

  const nameIn = el("input", { type: "text", value: p.name, maxlength: "100", "aria-label": "Project name" });
  nameIn.addEventListener("change", () => { p.name = nameIn.value.trim() || p.name; save(); });
  const secIn = el("input", { type: "text", value: p.sections.join(", "), "aria-label": "Sections, comma separated" });
  secIn.addEventListener("change", () => {
    const list = secIn.value.split(",").map((s) => s.trim()).filter(Boolean);
    p.sections = list.length ? list : ["Main"];
    p.pos.section = Math.min(p.pos.section, p.sections.length - 1);
    save(); refresh();
  });

  app.replaceChildren(
    el("a", { href: "#/", class: "back" }, "← Projects"),
    state.sync ? statusLine() : "",
    el("label", {}, "Name", nameIn),
    posBox,
    el("label", {}, "Sections (comma separated)", secIn),
    textBox,
    el("button", { class: "btn danger", onclick: () => {
      if (!confirm(`Delete "${p.name}"${state.sync ? " on all your devices" : ""}? This can't be undone.`)) return;
      deleteProject(p.id); location.hash = "#/";
    } }, "Delete project"));
  refresh(); renderText();
}

// ---------- stitches ----------
const isOwner = () => !!state.sync?.user.owner && !needsSignIn();

function stitchesView() {
  const search = el("input", { type: "search", placeholder: "Search stitches", "aria-label": "Search stitches" });
  const list = el("ul", { class: "list" });
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    list.replaceChildren(...allStitches()
      .filter((s) => !q || s.abbr.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))
      .map((s) => el("li", {}, el("button", { class: "linkrow", onclick: () => showStitch2(s) },
        el("strong", {}, s.abbr), el("span", { class: "muted" }, s.name + (s.shared ? "" : " · yours"))))));
  };
  const showStitch2 = (s) => {
    if (s.shared && !isOwner()) return showStitch(s);
    const err = el("p", { class: "error", role: "alert" });
    openSheet(
      el("h2", {}, s.abbr), el("p", { class: "muted" }, s.name),
      s.steps.length ? el("ol", {}, s.steps.map((x) => el("li", {}, x))) : null,
      s.notes ? el("p", { class: "note" }, s.notes) : null,
      el("div", { class: "row" },
        el("button", { class: "btn", onclick: () => stitchForm(s) }, "Edit"),
        el("button", { class: "btn danger", onclick: async () => {
          if (!confirm(s.shared ? `Delete ${s.abbr} from the library for everyone?` : `Delete ${s.abbr}?`)) return;
          try { await deleteStitch(s); sheet.close(); draw(); } catch (e) { err.textContent = e.message; }
        } }, "Delete")),
      s.shared ? el("p", { class: "muted" }, "This is in the shared library. Changes show for everyone.") : null, err);
  };
  const stitchForm = (existing) => {
    const f = {
      abbr: el("input", { type: "text", maxlength: "40", value: existing?.abbr || "" }),
      name: el("input", { type: "text", maxlength: "200", value: existing?.name || "" }),
      steps: el("textarea", { rows: "5", placeholder: "One step per line" }, existing?.steps.join("\n") || ""),
      notes: el("textarea", { rows: "2" }, existing?.notes || ""),
    };
    const err = el("p", { class: "error", role: "alert" });
    const share = el("input", { type: "checkbox", checked: !!existing?.shared, disabled: !!existing?.shared });
    openSheet(
      el("h2", {}, existing ? "Edit stitch" : "Add a stitch"),
      el("div", { class: "pair" }, el("label", {}, "Abbreviation", f.abbr), el("label", {}, "Name", f.name)),
      el("label", {}, "Steps (one per line)", f.steps), el("label", {}, "Notes (optional)", f.notes),
      isOwner() ? el("label", {}, share, existing?.shared ? "In the shared library: changes show for everyone" : "Add to the shared library for everyone") : null, err,
      el("button", { class: "btn primary", onclick: async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        err.textContent = "";
        try {
          await saveStitch({ abbr: f.abbr.value, name: f.name.value, steps: f.steps.value.split("\n"), notes: f.notes.value }, existing, share.checked);
          sheet.close();
          draw();
        } catch (x) { err.textContent = x.message; }
        btn.disabled = false;
      } }, "Save"));
  };
  search.addEventListener("input", draw);
  app.replaceChildren(
    el("h1", {}, "Stitches"),
    el("div", { class: "row" }, search, el("button", { class: "btn primary", onclick: () => stitchForm() }, "Add stitch")),
    list);
  draw();
}

// ---------- calculators ----------
function calcView() {
  const field = (label, value = "") => {
    const i = el("input", { type: "number", step: "any", inputmode: "decimal", value });
    return [i, el("label", {}, label, i)];
  };
  const calc = (title, fields, run) => {
    const inputs = fields.map(([l, v]) => field(l, v));
    const out = el("p", { class: "result", "aria-live": "polite" });
    const go = () => { try { out.textContent = run(...inputs.map(([i]) => parseFloat(i.value))); } catch (e) { out.textContent = e.message; } };
    return el("div", { class: "card" }, el("h2", {}, title), inputs.map(([, l]) => l), el("button", { class: "btn primary", onclick: go }, "Calculate"), out);
  };
  app.replaceChildren(
    el("h1", {}, "Calculators"),
    calc("Gauge conversion", [["Stitches (or rows) in swatch"], ["Swatch size (e.g. 10 cm)", 10], ["Target size (same unit)"]],
      (c, s, t) => { if ([c, s, t].some(isNaN)) throw new Error("Fill in every field"); return `${convertGauge(c, s, t)} stitches/rows`; }),
    calc("Yardage estimate", [["Yards used in a known project"], ["Its area (any unit)"], ["Your project's area (same unit)"]],
      (y, a, n) => { if ([y, a, n].some(isNaN)) throw new Error("Fill in every field"); return `About ${estimateYardage(y, a, n)} yards (add 10% to be safe)`; }),
    calc("Increase / decrease spacing", [["Current stitches"], ["Number of increases or decreases"]],
      (s, c) => { if ([s, c].some(isNaN)) throw new Error("Fill in both fields"); const g = spaceChanges(s, c); return `Work ${g.join(", ")} plain stitches between changes`; }));
}

// ---------- backup ----------
function backupView() {
  const last = state.lastBackup ? new Date(state.lastBackup).toLocaleString() : "never";
  const msg = el("p", { class: "result", "aria-live": "polite" });
  const file = el("input", { type: "file", accept: "application/json,.json", "aria-label": "Choose backup file" });
  const mode = el("select", { "aria-label": "Import mode" },
    el("option", { value: "merge" }, "Merge (keep what I have, add the rest)"),
    el("option", { value: "replace" }, "Replace everything"));
  const doImport = async () => {
    const f = file.files[0];
    if (!f) return (msg.textContent = "Choose a backup file first.");
    if (mode.value === "replace" && !confirm(`Replace all current projects and stitches${state.sync ? " on all your devices" : ""}?`)) return;
    try {
      const r = importBackup(await f.text(), mode.value);
      msg.textContent = `Imported ${r.projects} project(s) and ${r.stitches} stitch(es).`;
    } catch (e) { msg.textContent = e.message; }
  };
  app.replaceChildren(
    el("h1", {}, "Backup"),
    el("p", {}, `${state.sync ? "Your data syncs to your account. A backup is a separate copy you keep yourself." : "Your data lives only in this browser."} Last backup: ${last}.`),
    el("div", { class: "card" }, el("h2", {}, "Export"),
      el("p", { class: "muted" }, "Saves projects, positions and your custom stitches as a file."),
      el("button", { class: "btn primary", onclick: () => { exportBackup(); backupView(); } }, "Export backup")),
    el("div", { class: "card" }, el("h2", {}, "Import"), file, mode, el("button", { class: "btn", onclick: doImport }, "Import"), msg));
}

// ---------- start ----------
document.querySelector("nav").replaceChildren(...tabs.map(([h, t]) => el("a", { href: h }, t)));
navigator.storage?.persist?.();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
const updateLibrary = () => refreshLibrary().then((changed) => { if (changed) remoteChange(new Set(["stitch:library"])); });
loadLibrary().then(() => {
  render();
  updateLibrary();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) updateLibrary(); });
  window.addEventListener("online", updateLibrary);
  startSync({
    heldProject: () => (typing() ? openProject() : null),
    changed: remoteChange,
    status: showStatus,
  });
});
