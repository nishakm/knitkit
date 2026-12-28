import { exports } from "cloudflare:workers";
import { afterEach, beforeEach, vi } from "vitest";

export const ORIGIN = "https://knitkit.xyz";
export const OWNER = "owner@example.com";
export const mails = [];

beforeEach(() => {
  mails.length = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (String(url) !== "https://api.resend.com/emails") throw new Error(`Unexpected request to ${url}`);
    const mail = JSON.parse(init.body);
    mails.push({ to: mail.to[0], code: mail.text.match(/\d{6}/)[0] });
    return Response.json({ id: "test" });
  });
});
afterEach(() => vi.restoreAllMocks());

export async function call(method, path, { json, body, cookie, ip = "192.0.2.1", headers = {} } = {}) {
  return exports.default.fetch(new Request(`${ORIGIN}/api/${path}`, {
    method,
    headers: { Origin: ORIGIN, "CF-Connecting-IP": ip, ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: json ? JSON.stringify(json) : body,
  }));
}

/** Ask for a code and wait for the email, or for it to be clear none is coming. */
export async function getCode(email, opts) {
  const before = mails.length;
  const res = await call("POST", "code", { json: { email }, ...opts });
  await vi.waitFor(() => { if (mails.length === before) throw new Error("no mail"); }, { timeout: 400, interval: 10 }).catch(() => {});
  return { res, code: mails[before]?.code };
}
export const verify = (email, code) => call("POST", "verify", { json: { email, code } });

export async function signIn(email) {
  const { code } = await getCode(email);
  const res = await verify(email, code);
  if (res.status !== 200) throw new Error(`Sign-in failed for ${email}`);
  return { cookie: res.headers.get("Set-Cookie").split(";")[0], user: (await res.json()).user };
}
export async function addFriend(owner, email) {
  const res = await call("POST", "friends", { json: { email }, cookie: owner.cookie });
  if (res.status !== 200) throw new Error("Could not add friend");
}
