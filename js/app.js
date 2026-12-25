import { state, save, newProject, getProject, deleteProject, exportBackup, importBackup } from "./store.js";
import { loadBundled, allStitches, findStitch, saveCustomStitch, deleteCustomStitch, abbreviationRegex } from "./stitches.js";
import { convertGauge, estimateYardage, spaceChanges } from "./calculators.js";
import { putFile, getFile, deleteFile } from "./idb.js";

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
  sheet.replaceChildren(...content, el("button", { class: "btn", onclick: () => sheet.close() }, "Close"));
  if (!sheet.open) sheet.showModal();
}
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
const tabs = [["#/", "Projects"], ["#/stitches", "Stitches"], ["#/calc", "Calculators"], ["#/backup", "Backup"]];
let objectUrl = null;

function render() {
  if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
  const hash = location.hash || "#/";
  const route = hash.split("/")[1] || "";
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === (route === "project" ? "#/" : hash)));
  releaseWake();
  if (route === "project") projectView(hash.split("/")[2]);
  else if (route === "stitches") stitchesView();
  else if (route === "calc") calcView();
  else if (route === "backup") backupView();
  else projectsView();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", render);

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
    el("div", { class: "row" }, input, el("button", { class: "btn primary", onclick: add }, "Add")),
    state.projects.length
      ? el("ul", { class: "list" }, state.projects.map((p) =>
          el("li", {}, el("a", { href: `#/project/${p.id}` },
            el("strong", {}, p.name),
            el("span", { class: "muted" }, `${p.sections[p.pos.section]} · row ${p.pos.row} · repeat ${p.pos.iteration}`)))))
      : el("p", { class: "muted" }, "No projects yet. Add one to start counting.")
  );
}

// ---------- project / counter ----------
let wakeLock = null;
async function toggleWake(btn) {
  if (wakeLock) return releaseWake(btn);
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => { wakeLock = null; btn?.classList.remove("on"); });
    btn?.classList.add("on");
  } catch { alert("Keeping the screen awake isn't available in this browser."); }
}
function releaseWake(btn) { wakeLock?.release(); wakeLock = null; btn?.classList.remove("on"); }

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
  const patBox = el("div", { class: "card" });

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
    if (p.patternType === "image") placeBar();
  }

  // pattern text with tappable abbreviations
  function renderText() {
    const ta = el("textarea", { rows: "5", placeholder: "Paste or type pattern rows, e.g. “Row 3: k2, 2/2/2 RPC, k2tog”", "aria-label": "Pattern text" }, p.text);
    ta.addEventListener("input", () => { p.text = ta.value; save(); });
    const preview = el("div", { class: "preview" }, linkifyStitches(p.text));
    ta.addEventListener("change", () => preview.replaceChildren(linkifyStitches(p.text)));
    textBox.replaceChildren(el("h2", {}, "Pattern text"), ta, el("p", { class: "muted" }, "Tap a highlighted abbreviation to see how to work it:"), preview);
  }

  // pattern file
  let bar;
  function placeBar() {
    if (!bar) return;
    if (p.bar.linked) bar.style.top = `${p.bar.y + (p.pos.row - 1) * p.bar.rowHeight}px`;
    else bar.style.top = `${p.bar.y}px`;
    bar.style.height = `${p.bar.rowHeight}px`;
  }
  async function renderPattern() {
    const pick = el("input", { type: "file", accept: "image/*,application/pdf", "aria-label": "Import pattern file" });
    pick.addEventListener("change", async () => {
      const f = pick.files[0];
      if (!f) return;
      if (p.patternId) await deleteFile(p.patternId);
      p.patternId = p.id;
      p.patternType = f.type === "application/pdf" ? "pdf" : "image";
      await putFile(p.patternId, f);
      save();
      renderPattern();
    });
    const kids = [el("h2", {}, "Pattern file"), pick];
    if (p.patternId) {
      const blob = await getFile(p.patternId);
      if (blob) {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        objectUrl = URL.createObjectURL(blob);
        if (p.patternType === "pdf") {
          kids.push(el("a", { class: "btn", href: objectUrl, target: "_blank", rel: "noopener" }, "Open PDF"));
        } else {
          const zoom = el("input", { type: "range", min: "50", max: "300", value: "100", "aria-label": "Zoom" });
          const img = el("img", { src: objectUrl, alt: "Pattern", draggable: "false" });
          bar = el("div", { class: "bar" });
          const wrap = el("div", { class: "imgwrap" }, img, bar);
          zoom.addEventListener("input", () => (img.style.width = `${zoom.value}%`));
          wrap.addEventListener("click", (e) => {
            const r = wrap.getBoundingClientRect();
            p.bar.y = Math.max(0, Math.round(e.clientY - r.top - (p.bar.linked ? (p.pos.row - 1) * p.bar.rowHeight : 0) - p.bar.rowHeight / 2));
            save(); placeBar();
          });
          const rh = el("input", { type: "number", min: "1", value: p.bar.rowHeight, "aria-label": "Row height in pixels" });
          rh.addEventListener("change", () => { p.bar.rowHeight = Math.max(1, +rh.value || 24); save(); placeBar(); });
          const link = el("input", { type: "checkbox", checked: p.bar.linked, "aria-label": "Move bar with row counter" });
          link.addEventListener("change", () => { p.bar.linked = link.checked; save(); placeBar(); });
          kids.push(
            el("label", {}, "Zoom ", zoom),
            el("p", { class: "muted" }, "Tap the pattern to place the highlight bar on your current row."),
            el("div", { class: "row" }, el("label", {}, "Row height (px) ", rh), el("label", {}, link, " Move bar with row counter")),
            wrap);
          requestAnimationFrame(placeBar);
        }
        kids.push(el("button", { class: "btn danger", onclick: async () => {
          if (!confirm("Remove this pattern file?")) return;
          await deleteFile(p.patternId);
          p.patternId = p.patternType = null; save(); bar = null; renderPattern();
        } }, "Remove file"));
      }
    }
    patBox.replaceChildren(...kids);
  }

  const wakeBtn = el("button", { class: "btn" , onclick: () => toggleWake(wakeBtn) }, "Keep screen on");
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
    el("label", {}, "Name", nameIn),
    posBox,
    el("div", { class: "row" }, wakeBtn),
    el("label", {}, "Sections (comma separated)", secIn),
    textBox, patBox,
    el("button", { class: "btn danger", onclick: async () => {
      if (!confirm(`Delete "${p.name}"? This can't be undone.`)) return;
      if (p.patternId) await deleteFile(p.patternId);
      deleteProject(p.id); location.hash = "#/";
    } }, "Delete project"));
  refresh(); renderText(); renderPattern();
}

// ---------- stitches ----------
function stitchesView() {
  const search = el("input", { type: "search", placeholder: "Search stitches", "aria-label": "Search stitches" });
  const list = el("ul", { class: "list" });
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    list.replaceChildren(...allStitches()
      .filter((s) => !q || s.abbr.toLowerCase().includes(q) || s.name.toLowerCase().includes(q))
      .map((s) => el("li", {}, el("button", { class: "linkrow", onclick: () => showStitch2(s) },
        el("strong", {}, s.abbr), el("span", { class: "muted" }, s.name + (s.builtin ? "" : " · yours"))))));
  };
  const showStitch2 = (s) => {
    if (s.builtin) return showStitch(s);
    openSheet(
      el("h2", {}, s.abbr), el("p", { class: "muted" }, s.name),
      s.steps.length ? el("ol", {}, s.steps.map((x) => el("li", {}, x))) : null,
      s.notes ? el("p", { class: "note" }, s.notes) : null,
      el("div", { class: "row" },
        el("button", { class: "btn", onclick: () => stitchForm(s) }, "Edit"),
        el("button", { class: "btn danger", onclick: () => { if (confirm(`Delete ${s.abbr}?`)) { deleteCustomStitch(s.id); sheet.close(); draw(); } } }, "Delete")));
  };
  const stitchForm = (existing) => {
    const f = {
      abbr: el("input", { type: "text", maxlength: "40", value: existing?.abbr || "" }),
      name: el("input", { type: "text", maxlength: "200", value: existing?.name || "" }),
      steps: el("textarea", { rows: "5", placeholder: "One step per line" }, existing?.steps.join("\n") || ""),
      notes: el("textarea", { rows: "2" }, existing?.notes || ""),
    };
    const err = el("p", { class: "error", role: "alert" });
    openSheet(
      el("h2", {}, existing ? "Edit stitch" : "Add a stitch"),
      el("div", { class: "pair" }, el("label", {}, "Abbreviation", f.abbr), el("label", {}, "Name", f.name)),
      el("label", {}, "Steps (one per line)", f.steps), el("label", {}, "Notes (optional)", f.notes), err,
      el("button", { class: "btn primary", onclick: () => {
        const msg = saveCustomStitch({ id: existing?.id, abbr: f.abbr.value, name: f.name.value, steps: f.steps.value.split("\n"), notes: f.notes.value });
        if (msg) err.textContent = msg; else { sheet.close(); draw(); }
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
    if (mode.value === "replace" && !confirm("Replace all current projects and stitches?")) return;
    try {
      const r = importBackup(await f.text(), mode.value);
      msg.textContent = `Imported ${r.projects} project(s) and ${r.stitches} stitch(es). Pattern files are not included in backups, so re-attach them.`;
    } catch (e) { msg.textContent = e.message; }
  };
  app.replaceChildren(
    el("h1", {}, "Backup"),
    el("p", {}, `Your data lives only in this browser. Last backup: ${last}.`),
    el("div", { class: "card" }, el("h2", {}, "Export"),
      el("p", { class: "muted" }, "Saves projects, positions and your custom stitches as a file. Pattern files aren't included."),
      el("button", { class: "btn primary", onclick: () => { exportBackup(); backupView(); } }, "Export backup")),
    el("div", { class: "card" }, el("h2", {}, "Import"), file, mode, el("button", { class: "btn", onclick: doImport }, "Import"), msg));
}

// ---------- start ----------
document.querySelector("nav").replaceChildren(...tabs.map(([h, t]) => el("a", { href: h }, t)));
navigator.storage?.persist?.();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
loadBundled().then(render);
