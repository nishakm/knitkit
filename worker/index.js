import { Hono } from "hono";
import { requestCode, verifyCode, requireUser, requireOwner, signOut, cleanUpAuth, normalizeEmail, isOwner } from "./auth.js";
import { sync } from "./sync.js";
import { getLibrary, saveToLibrary } from "./library.js";

const app = new Hono();

// Changes must come from our own pages, not from another site using someone's cookie.
app.use("/api/*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.header("Origin") !== new URL(c.req.url).origin) return c.json({ error: "Wrong origin." }, 403);
  await next();
  if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
});

app.post("/api/code", requestCode);
app.post("/api/verify", verifyCode);
app.post("/api/signout", signOut);

app.get("/api/me", requireUser, (c) => c.json({ user: c.get("user") }));
app.post("/api/sync", requireUser, sync);

// Everyone can read the shared stitch library, signed in or not. Only the owner can change it.
app.get("/api/library", getLibrary);
app.post("/api/library", requireUser, requireOwner, saveToLibrary);

async function deleteUser(env, { id, email }) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
    env.DB.prepare("DELETE FROM codes WHERE email = ?").bind(email),
    env.DB.prepare("DELETE FROM code_requests WHERE email = ?").bind(email),
    env.DB.prepare("DELETE FROM items WHERE user_id = ?").bind(id),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(id),
  ]);
}

app.delete("/api/me", requireUser, async (c) => {
  await deleteUser(c.env, c.get("user"));
  return signOut(c);
});

// ---- Friends: only the owner gets past requireOwner ----
app.get("/api/friends", requireUser, requireOwner, async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, email, active FROM users WHERE id <> ? ORDER BY email").bind(c.get("user").id).all();
  return c.json({ friends: results.map((f) => ({ ...f, active: !!f.active })) });
});

app.post("/api/friends", requireUser, requireOwner, async (c) => {
  const email = normalizeEmail((await c.req.json().catch(() => ({})))?.email);
  if (!email) return c.json({ error: "Enter a valid email address." }, 400);
  if (isOwner(c.env, email)) return c.json({ error: "That's your own address." }, 400);
  await c.env.DB.prepare("INSERT INTO users (id, email, created) VALUES (?, ?, ?) ON CONFLICT (email) DO UPDATE SET active = 1")
    .bind(crypto.randomUUID(), email, Date.now()).run();
  return c.json({ ok: true });
});

app.delete("/api/friends/:id", requireUser, requireOwner, async (c) => {
  const friend = await c.env.DB.prepare("SELECT id, email FROM users WHERE id = ?").bind(c.req.param("id")).first();
  if (!friend || friend.id === c.get("user").id) return c.json({ error: "Not found." }, 404);
  if (c.req.query("data") === "delete") await deleteUser(c.env, friend);
  else {
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE users SET active = 0 WHERE id = ?").bind(friend.id),
      c.env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(friend.id),
      c.env.DB.prepare("DELETE FROM codes WHERE email = ?").bind(friend.email),
    ]);
  }
  return c.json({ ok: true });
});

app.notFound((c) => c.json({ error: "Not found." }, 404));
app.onError((e, c) => {
  console.error(e);
  return c.json({ error: "Something went wrong on the server." }, 500);
});

export default {
  fetch: app.fetch,
  async scheduled(_event, env) {
    await cleanUpAuth(env, Date.now());
  },
};
