// Account and Friends screens.
import { state } from "./store.js";
import { api } from "./api.js";
import { syncNow, join, leave, compareAccount, hasLocalData, hasUnsynced, needsSignIn } from "./sync.js";

/** `ui` gives access to app.js helpers: el, openSheet, closeSheet, show, statusLine, render. */
export function accountView(ui) {
  const { el, show } = ui;
  const user = state.sync?.user;
  if (!user || needsSignIn()) return signInView(ui);
  const msg = el("p", { class: "error", role: "alert" });
  const busy = (btn, fn) => async () => {
    btn.disabled = true;
    msg.textContent = "";
    try { await fn(); } catch (e) { msg.textContent = e.message; }
    btn.disabled = false;
  };
  const signOut = el("button", { class: "btn" }, "Sign out");
  signOut.addEventListener("click", busy(signOut, async () => {
    await syncNow();
    if (hasUnsynced() && !confirm("Some changes haven't synced and will be lost if you sign out now. Sign out anyway?")) return;
    await api("signout", { method: "POST" });
    leave();
    ui.render();
  }));
  const remove = el("button", { class: "btn danger" }, "Delete my account and data");
  remove.addEventListener("click", busy(remove, async () => {
    const back = user.owner ? "" : " To sign in again, you'd need to be registered again.";
    if (!confirm(`Delete every synced project and stitch for ${user.email}, here and on the server?${back} This can't be undone. You can export a backup first.`)) return;
    await api("me", { method: "DELETE" });
    leave();
    ui.render();
  }));
  const now = el("button", { class: "btn primary" }, "Sync now");
  now.addEventListener("click", busy(now, () => syncNow()));
  show(
    el("h1", {}, "Account"),
    el("div", { class: "card" },
      el("p", {}, "Signed in as ", el("strong", {}, user.email)),
      ui.statusLine(),
      el("div", { class: "row" }, now, signOut), msg),
    user.owner ? el("div", { class: "card" }, el("h2", {}, "Friends"),
      el("p", { class: "muted" }, "Choose who can sign in."),
      el("a", { class: "btn", href: "#/friends" }, "Manage friends")) : null,
    privacy(ui),
    remove);
}

const privacy = ({ el }) => el("div", { class: "card" }, el("h2", {}, "Privacy"),
  el("p", { class: "muted" }, "The server stores your email address, projects and stitches so they can sync. Your email address is used only to sign you in, and codes are sent through Resend. Requests for codes are logged with your network address for up to two days to prevent abuse. The app doesn't show your projects to anyone else, but whoever runs this site can reach the stored data."));

function signInView(ui) {
  const { el, show } = ui;
  const known = state.sync?.user.email || "";
  const email = el("input", { type: "email", autocomplete: "email", inputmode: "email", maxlength: "254", value: known, placeholder: "you@example.com" });
  const code = el("input", { type: "text", autocomplete: "one-time-code", inputmode: "numeric", maxlength: "10", placeholder: "6 digits" });
  const msg = el("p", { class: "result", "aria-live": "polite" });
  const err = el("p", { class: "error", role: "alert" });
  const send = el("button", { class: "btn primary" }, "Email me a code");
  const verify = el("button", { class: "btn primary" }, "Sign in");
  const codeBox = el("div", { hidden: true }, el("label", {}, "Code", code), verify);
  const attempt = (btn, fn) => async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    err.textContent = "";
    try { await fn(); } catch (e) { err.textContent = e.message; }
    btn.disabled = false;
  };
  const doSend = attempt(send, async () => {
    msg.textContent = "";
    await api("code", { method: "POST", json: { email: email.value } });
    msg.textContent = "If you're registered, a code is on its way. It expires in 10 minutes.";
    codeBox.hidden = false;
    send.textContent = "Send another code";
    send.classList.remove("primary");
    code.focus();
  });
  const doVerify = attempt(verify, async () => {
    const { user } = await api("verify", { method: "POST", json: { email: email.value, code: code.value } });
    await finish(ui, user);
  });
  send.addEventListener("click", doSend);
  verify.addEventListener("click", doVerify);
  email.addEventListener("keydown", (e) => e.key === "Enter" && doSend());
  code.addEventListener("keydown", (e) => e.key === "Enter" && doVerify());
  show(
    el("h1", {}, known ? "Sign in again" : "Sign in"),
    el("p", {}, known
      ? "Your projects are still in this browser. Sign in to go on syncing them."
      : "Sign in to see your projects on all your devices. Without an account, everything stays in this browser."),
    el("div", { class: "card" }, el("label", {}, "Email address", email), send, msg, codeBox, err),
    privacy(ui));
}

async function finish(ui, user) {
  const kind = compareAccount(user);
  if (kind === "other") {
    if (!confirm(`This browser still has projects from ${state.sync.user.email}. Remove them from this browser and continue as ${user.email}? Anything that hasn't synced will be lost.`)) {
      await api("signout", { method: "POST" });
      return ui.render();
    }
    leave();
  }
  const done = async (keepLocal) => {
    ui.closeSheet();
    const synced = join(user, keepLocal);
    location.hash = "#/";
    ui.render();
    await synced;
  };
  if (kind === "same" || !hasLocalData()) return done(true);
  const count = (n, one, many) => (n ? `${n} ${n === 1 ? one : many}` : null);
  const what = [count(state.projects.length, "project", "projects"), count(state.customStitches.length, "stitch", "stitches")].filter(Boolean).join(" and ");
  ui.openSheet(
    ui.el("h2", {}, "Add what's in this browser?"),
    ui.el("p", {}, `This browser has ${what} that ${user.email} may not have yet.`),
    ui.el("div", { class: "row" },
      ui.el("button", { class: "btn primary", onclick: () => done(true) }, "Add to my account"),
      ui.el("button", { class: "btn", onclick: () => done(false) }, "Keep separate")),
    ui.el("p", { class: "muted" }, "If you keep them separate, they're hidden while you're signed in and come back when you sign out. Closing this leaves you signed out."));
  // Closing without choosing must not leave a half-finished sign-in behind.
  ui.onSheetClose(() => { if (!state.sync) api("signout", { method: "POST" }).catch(() => {}); });
}

export async function friendsView(ui) {
  const { el, show } = ui;
  if (!state.sync?.user.owner) { location.hash = "#/account"; return; }
  const input = el("input", { type: "email", placeholder: "Friend's email address", maxlength: "254", "aria-label": "Friend's email address", autocomplete: "off" });
  const err = el("p", { class: "error", role: "alert" });
  const list = el("ul", { class: "list" });
  const attempt = async (fn) => {
    err.textContent = "";
    try { await fn(); await draw(); return true; } catch (e) { err.textContent = e.message; }
  };
  const draw = async () => {
    const { friends } = await api("friends");
    list.replaceChildren(...friends.map((f) => el("li", { class: "friend" },
      el("div", {}, el("strong", {}, f.email), el("span", { class: "muted" }, f.active ? "Can sign in" : "Removed, data kept")),
      f.active
        ? el("button", { class: "btn", onclick: () => removeSheet(f) }, "Remove")
        : el("div", { class: "row" },
            el("button", { class: "btn", onclick: () => attempt(() => add(f.email)) }, "Add back"),
            el("button", { class: "btn", onclick: () => {
              if (confirm(`Delete all of ${f.email}'s synced data? This can't be undone.`)) attempt(() => remove(f, "delete"));
            } }, "Delete data")))));
    if (!friends.length) list.replaceChildren(el("li", { class: "muted" }, "No friends registered yet."));
  };
  const add = (email) => api("friends", { method: "POST", json: { email } });
  const remove = (f, data) => api(`friends/${f.id}?data=${data}`, { method: "DELETE" });
  const removeSheet = (f) => ui.openSheet(
    el("h2", {}, `Remove ${f.email}?`),
    el("p", {}, "They'll be signed out everywhere and can't sign in again. Copies already on their own devices stay there."),
    el("button", { class: "btn", onclick: () => { ui.closeSheet(); attempt(() => remove(f, "keep")); } }, "Remove, keep their synced data"),
    el("button", { class: "btn danger", onclick: () => { ui.closeSheet(); attempt(() => remove(f, "delete")); } }, "Remove and delete their synced data"));
  const doAdd = async () => { if (await attempt(() => add(input.value))) input.value = ""; };
  input.addEventListener("keydown", (e) => e.key === "Enter" && doAdd());
  show(
    el("a", { href: "#/account", class: "back" }, "← Account"),
    el("h1", {}, "Friends"),
    el("p", {}, `Register a friend here, then tell them to open ${location.host} and sign in with that address. The app doesn't email them for you.`),
    el("div", { class: "row" }, input, el("button", { class: "btn primary", onclick: doAdd }, "Add")),
    err, list);
  draw().catch((e) => (err.textContent = e.message));
}
