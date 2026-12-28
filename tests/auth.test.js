import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { LIMITS, networkOf } from "../worker/auth.js";
import worker from "../worker/index.js";
import { addFriend, call, getCode, mails, OWNER, signIn, verify } from "./helpers.js";

test("the owner signs in, with a safe cookie", async () => {
  const { code } = await getCode(" OWNER@example.com ");
  const res = await verify(OWNER, code);
  expect((await res.clone().json()).user).toMatchObject({ email: OWNER, owner: true });
  const cookie = res.headers.get("Set-Cookie");
  for (const part of ["HttpOnly", "Secure", "SameSite=Lax"]) expect(cookie).toContain(part);
  expect((await call("GET", "me", { cookie: cookie.split(";")[0] })).status).toBe(200);
});

test("unregistered addresses get the same answer but no email", async () => {
  const known = await getCode(OWNER);
  const unknown = await getCode("stranger@example.com");
  expect(unknown.res.status).toBe(known.res.status);
  expect(await unknown.res.json()).toEqual(await known.res.json());
  expect(mails.map((m) => m.to)).toEqual([OWNER]);
  expect((await verify("stranger@example.com", "123456")).status).toBe(400);
});

test("codes work once, and a new one replaces the old", async () => {
  const first = (await getCode(OWNER)).code;
  const second = (await getCode(OWNER)).code;
  if (first !== second) expect((await verify(OWNER, first)).status).toBe(400);
  expect((await verify(OWNER, second)).status).toBe(200);
  expect((await verify(OWNER, second)).status).toBe(400);
});

test("codes expire", async () => {
  const { code } = await getCode(OWNER);
  await env.DB.prepare("UPDATE codes SET expires = ?").bind(Date.now() - 1).run();
  expect((await verify(OWNER, code)).status).toBe(400);
});

test("five wrong tries use up a code, even at the same moment", async () => {
  const { code } = await getCode(OWNER);
  const wrong = code === "000000" ? "111111" : "000000";
  await Promise.all(Array.from({ length: 5 }, () => verify(OWNER, wrong)));
  expect((await verify(OWNER, code)).status).toBe(400);
});

test("code requests are limited per address and per network", async () => {
  for (let i = 0; i < LIMITS.emailHour; i++) expect((await call("POST", "code", { json: { email: "a@example.com" } })).status).toBe(200);
  expect((await call("POST", "code", { json: { email: "a@example.com" } })).status).toBe(429);
  for (let i = LIMITS.emailHour; i < LIMITS.networkHour; i++) expect((await call("POST", "code", { json: { email: `b${i}@example.com` } })).status).toBe(200);
  expect((await call("POST", "code", { json: { email: "c@example.com" } })).status).toBe(429);
  expect((await call("POST", "code", { json: { email: "c@example.com" }, ip: "192.0.2.2" })).status).toBe(200);
});

test("a daily total stops the email allowance running out", async () => {
  const add = env.DB.prepare("INSERT INTO code_requests (email, network, sent, at) VALUES (?, 'x', 1, ?)");
  await env.DB.batch(Array.from({ length: LIMITS.sentDay }, (_, i) => add.bind(`f${i}@example.com`, Date.now() - 1000)));
  expect((await getCode(OWNER)).res.status).toBe(429);
  expect(mails).toHaveLength(0);
});

test("IPv6 addresses are grouped by /64", () => {
  expect(networkOf("2001:db8:1:2:3:4:5:6")).toBe(networkOf("2001:db8:1:2::9"));
  expect(networkOf("2001:db8:1:3::9")).not.toBe(networkOf("2001:db8:1:2::9"));
});

test("requests from other sites are refused", async () => {
  const owner = await signIn(OWNER);
  for (const Origin of ["https://evil.example", "null"]) {
    expect((await call("POST", "sync", { cookie: owner.cookie, json: { since: 0, changes: [] }, headers: { Origin } })).status).toBe(403);
  }
});

test("everything needs a session, and signing out ends it", async () => {
  for (const [m, p] of [["GET", "me"], ["POST", "sync"], ["POST", "library"], ["GET", "friends"], ["DELETE", "me"]]) {
    expect((await call(m, p, { cookie: "session=nope" })).status).toBe(401);
  }
  const owner = await signIn(OWNER);
  await call("POST", "signout", { cookie: owner.cookie });
  expect((await call("GET", "me", { cookie: owner.cookie })).status).toBe(401);
});

test("only the owner can use Friends", async () => {
  const owner = await signIn(OWNER);
  await addFriend(owner, "Pat@Example.com");
  const pat = await signIn("pat@example.com");
  expect(pat.user.owner).toBe(false);
  expect((await call("GET", "friends", { cookie: pat.cookie })).status).toBe(404);
  expect((await call("POST", "friends", { cookie: pat.cookie, json: { email: "x@example.com" } })).status).toBe(404);
  expect((await call("DELETE", `friends/${owner.user.id}`, { cookie: pat.cookie })).status).toBe(404);
  expect((await call("DELETE", `friends/${owner.user.id}`, { cookie: owner.cookie })).status).toBe(404);
});

test("removing a friend signs them out; their data is kept or deleted as chosen", async () => {
  const owner = await signIn(OWNER);
  await addFriend(owner, "pat@example.com");
  let pat = await signIn("pat@example.com");
  await call("POST", "sync", { cookie: pat.cookie, json: { since: 0, changes: [{ kind: "stitch", id: "s1", data: { abbr: "x" }, base: 0 }] } });
  await call("DELETE", `friends/${pat.user.id}?data=keep`, { cookie: owner.cookie });
  expect((await call("GET", "me", { cookie: pat.cookie })).status).toBe(401);
  expect((await getCode("pat@example.com")).code).toBeUndefined();

  await addFriend(owner, "pat@example.com");
  pat = await signIn("pat@example.com");
  const pull = await (await call("POST", "sync", { cookie: pat.cookie, json: { since: 0, changes: [] } })).json();
  expect(pull.items).toHaveLength(1);

  await call("DELETE", `friends/${pat.user.id}?data=delete`, { cookie: owner.cookie });
  expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM items").first()).n).toBe(0);
});

test("deleting your own account removes it", async () => {
  const owner = await signIn(OWNER);
  await addFriend(owner, "pat@example.com");
  const pat = await signIn("pat@example.com");
  expect((await call("DELETE", "me", { cookie: pat.cookie })).status).toBe(200);
  expect((await call("GET", "me", { cookie: pat.cookie })).status).toBe(401);
  expect((await (await call("GET", "friends", { cookie: owner.cookie })).json()).friends).toEqual([]);
});

test("the daily clean-up clears old codes, sessions and requests", async () => {
  const owner = await signIn(OWNER);
  await getCode(OWNER);
  await env.DB.batch(["UPDATE codes SET expires = 1", "UPDATE sessions SET expires = 1", "UPDATE code_requests SET at = 1"].map((q) => env.DB.prepare(q)));
  expect((await call("GET", "me", { cookie: owner.cookie })).status).toBe(401);
  await worker.scheduled({}, env);
  for (const t of ["codes", "sessions", "code_requests"]) expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).n).toBe(0);
});
