// Sign-in with emailed one-time codes, and the sessions that follow.
import { getCookie, setCookie, deleteCookie } from "hono/cookie";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CODE_LIFE = 10 * MINUTE;
const MAX_TRIES = 5;
const SESSION_LIFE = 90 * DAY;
export const LIMITS = { emailHour: 5, emailDay: 10, networkHour: 20, sentDay: 90 };

export const normalizeEmail = (v) => {
  const e = typeof v === "string" ? v.trim().toLowerCase() : "";
  return e.length <= 254 && /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(e) ? e : null;
};
export const isOwner = (env, email) => !!env.OWNER_EMAIL && normalizeEmail(env.OWNER_EMAIL) === email;

async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function newCode() {
  // Discard values past the last full million so every code is equally likely.
  const n = new Uint32Array(1);
  do crypto.getRandomValues(n); while (n[0] >= 4_294_000_000);
  return String(n[0] % 1_000_000).padStart(6, "0");
}

const newToken = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** One home or phone usually holds a whole IPv6 /64, so count that as one network. */
export function networkOf(ip) {
  if (!ip) return "unknown";
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("::");
  const h = head ? head.split(":") : [];
  if (tail !== undefined) {
    const t = tail ? tail.split(":") : [];
    while (h.length + t.length < 8) h.push("0");
    h.push(...t);
  }
  return h.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(":") + "::/64";
}

async function sendCode(env, email, code) {
  if (!env.RESEND_API_KEY) {
    console.log(`Sign-in code for ${email}: ${code}`);
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [email],
      subject: `${code} is your Knit Helper code`,
      text: `Your Knit Helper sign-in code is ${code}\n\nIt works once and expires in 10 minutes. If you didn't ask for it, you can ignore this email.`,
    }),
  });
  if (!res.ok) console.error(`Resend refused a sign-in email: ${res.status} ${(await res.text()).slice(0, 300)}`);
}

/** Runs after the reply is sent, so timing can't reveal who is registered. */
async function issueCode(env, email, requestId, now) {
  let user = await env.DB.prepare("SELECT active FROM users WHERE email = ?").bind(email).first();
  if (!user && isOwner(env, email)) {
    await env.DB.prepare("INSERT OR IGNORE INTO users (id, email, created) VALUES (?, ?, ?)").bind(crypto.randomUUID(), email, now).run();
    user = { active: 1 };
  }
  if (!user || !(user.active || isOwner(env, email))) return;
  const code = newCode();
  await env.DB.batch([
    env.DB.prepare("INSERT OR REPLACE INTO codes (email, hash, tries, expires) VALUES (?, ?, 0, ?)").bind(email, await sha256(`${email}:${code}`), now + CODE_LIFE),
    env.DB.prepare("UPDATE code_requests SET sent = 1 WHERE rowid = ?").bind(requestId),
  ]);
  await sendCode(env, email, code);
}

export async function requestCode(c) {
  const { env } = c;
  const email = normalizeEmail((await c.req.json().catch(() => ({})))?.email);
  if (!email) return c.json({ error: "Enter a valid email address." }, 400);
  if (!env.OWNER_EMAIL || (!env.RESEND_API_KEY && env.DEV_LOG_CODES !== "true")) {
    return c.json({ error: "Sign-in isn't set up on this server yet." }, 503);
  }
  const now = Date.now();
  const network = networkOf(c.req.header("CF-Connecting-IP"));
  // Record first, then count, so requests sent at the same moment can't slip past the limits.
  const [added, counts] = await env.DB.batch([
    env.DB.prepare("INSERT INTO code_requests (email, network, at) VALUES (?, ?, ?)").bind(email, network, now),
    env.DB.prepare(
      `SELECT COALESCE(SUM(email = ?1 AND at > ?3), 0) AS emailHour, COALESCE(SUM(email = ?1), 0) AS emailDay,
              COALESCE(SUM(network = ?2 AND at > ?3), 0) AS networkHour, COALESCE(SUM(sent), 0) AS sentDay
       FROM code_requests WHERE at > ?4`
    ).bind(email, network, now - HOUR, now - DAY),
  ]);
  const n = counts.results[0];
  if (n.emailHour > LIMITS.emailHour || n.emailDay > LIMITS.emailDay || n.networkHour > LIMITS.networkHour || n.sentDay >= LIMITS.sentDay) {
    // Refused requests don't count, or retrying would keep someone locked out.
    await env.DB.prepare("DELETE FROM code_requests WHERE rowid = ?").bind(added.meta.last_row_id).run();
    return c.json({ error: "Too many codes requested. Try again in an hour or so." }, 429);
  }
  c.executionCtx.waitUntil(
    issueCode(env, email, added.meta.last_row_id, now).catch((e) => console.error("Could not issue a code:", e.message))
  );
  return c.json({ ok: true });
}

const cookieOptions = (c) => ({
  httpOnly: true,
  sameSite: "Lax",
  path: "/",
  secure: new URL(c.req.url).protocol === "https:", // plain http is only used for local testing
});

function putCookie(c, token) {
  setCookie(c, "session", token, { ...cookieOptions(c), maxAge: SESSION_LIFE / 1000 });
}

export async function verifyCode(c) {
  const { env } = c;
  const body = await c.req.json().catch(() => ({}));
  const email = normalizeEmail(body?.email);
  const code = typeof body?.code === "string" ? body.code.replace(/\s/g, "") : "";
  const wrong = () => c.json({ error: "That code is wrong or has expired. Check it, or ask for a new one." }, 400);
  if (!email || !/^\d{6}$/.test(code)) return wrong();
  const now = Date.now();
  // Using up a try and reading the hash is one step, so parallel guesses can't exceed the limit.
  const row = await env.DB.prepare("UPDATE codes SET tries = tries + 1 WHERE email = ? AND expires > ? AND tries < ? RETURNING hash")
    .bind(email, now, MAX_TRIES).first();
  const hash = await sha256(`${email}:${code}`);
  if (!row || row.hash !== hash) return wrong();
  const used = await env.DB.prepare("DELETE FROM codes WHERE email = ? AND hash = ? RETURNING email").bind(email, hash).first();
  if (!used) return wrong();
  const user = await env.DB.prepare("SELECT id, email, active FROM users WHERE email = ?").bind(email).first();
  if (!user || !(user.active || isOwner(env, email))) return wrong();
  const token = newToken();
  await env.DB.prepare("INSERT INTO sessions (hash, user_id, expires) VALUES (?, ?, ?)").bind(await sha256(token), user.id, now + SESSION_LIFE).run();
  putCookie(c, token);
  return c.json({ user: { id: user.id, email, owner: isOwner(env, email) } });
}

/** Middleware: finds the signed-in user or answers 401. */
export async function requireUser(c, next) {
  const { env } = c;
  const token = getCookie(c, "session");
  const now = Date.now();
  const hash = token ? await sha256(token) : null;
  const row = hash && await env.DB.prepare(
    "SELECT u.id, u.email, u.active, s.expires FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ? AND s.expires > ?"
  ).bind(hash, now).first();
  if (!row || !(row.active || isOwner(env, row.email))) return c.json({ error: "Please sign in." }, 401);
  if (row.expires < now + SESSION_LIFE - DAY) {
    await env.DB.prepare("UPDATE sessions SET expires = ? WHERE hash = ?").bind(now + SESSION_LIFE, hash).run();
    putCookie(c, token);
  }
  c.set("user", { id: row.id, email: row.email, owner: isOwner(env, row.email) });
  await next();
}

export async function requireOwner(c, next) {
  if (!c.get("user").owner) return c.json({ error: "Not found." }, 404);
  await next();
}

export async function signOut(c) {
  const token = getCookie(c, "session");
  if (token) await c.env.DB.prepare("DELETE FROM sessions WHERE hash = ?").bind(await sha256(token)).run();
  deleteCookie(c, "session", cookieOptions(c));
  return c.json({ ok: true });
}

export async function cleanUpAuth(env, now) {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM codes WHERE expires < ?").bind(now),
    env.DB.prepare("DELETE FROM sessions WHERE expires < ?").bind(now),
    env.DB.prepare("DELETE FROM code_requests WHERE at < ?").bind(now - DAY),
  ]);
}
