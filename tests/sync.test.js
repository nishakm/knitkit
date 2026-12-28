// Two pretend devices using the real browser merge code against the real server code.
import { beforeEach, expect, test } from "vitest";
import { collectChanges, exchange, newSync } from "../public/js/records.js";
import { addFriend, call, OWNER, signIn } from "./helpers.js";

let account, laptop, phone;
const device = () => ({ projects: [], customStitches: [], sync: newSync(account.user) });
const project = (id, more = {}) => ({
  id, name: id, sections: ["Main"], text: "", created: 1, copies: [],
  pos: { section: 0, iteration: 1, row: 1, stitch: 0 }, undo: [], ...more,
});
const stitch = (id, abbr, more = {}) => ({ id, abbr, name: abbr, steps: [], notes: "", ...more });

function sync(d, held) {
  let rounds = 0;
  return exchange(d, async (json) => {
    if (++rounds > 20) throw new Error("Sync didn't settle");
    const res = await call("POST", "sync", { cookie: account.cookie, json });
    expect(res.status).toBe(200);
    return res.json();
  }, { heldId: () => held });
}
const both = async () => { await sync(laptop); await sync(phone); await sync(laptop); };
const content = (d) => JSON.stringify([d.projects, d.customStitches].map((l) => l.map(({ undo, ...x }) => x).sort((a, b) => (a.id < b.id ? -1 : 1))));
const get = (d, id = "p") => d.projects.find((p) => p.id === id);

beforeEach(async () => {
  account = await signIn(OWNER);
  laptop = device();
  phone = device();
  laptop.projects.push(project("p", { text: "Row 1: k2" }));
  laptop.customStitches.push(stitch("s", "abc"));
  await both();
});

test("a project entered on one device appears on the other", () => {
  expect(get(phone)).toMatchObject({ name: "p", text: "Row 1: k2" });
  expect(phone.customStitches[0].abbr).toBe("abc");
  expect(content(phone)).toBe(content(laptop));
  expect(collectChanges(phone)).toEqual([]);
});

test("counting on the phone and editing text on the laptop both survive", async () => {
  get(phone).pos = { ...get(phone).pos, row: 12 };
  get(laptop).text = "Row 1: p2";
  get(laptop).undo = ["{}"];
  await both();
  for (const d of [laptop, phone]) expect(get(d)).toMatchObject({ text: "Row 1: p2", pos: { row: 12 }, copies: [] });
  expect(get(laptop).undo).toEqual([]);
});

test("a name changed here and text changed there both survive", async () => {
  get(phone).name = "Hat";
  get(laptop).text = "new";
  await both();
  for (const d of [laptop, phone]) expect(get(d)).toMatchObject({ name: "Hat", text: "new", copies: [] });
});

test("when both change the text, the last to arrive wins and the other is kept", async () => {
  get(laptop).text = "laptop";
  get(phone).text = "phone";
  await both();
  for (const d of [laptop, phone]) expect(get(d)).toMatchObject({ text: "phone", copies: ["laptop"] });
});

test("deletions reach other devices and stay deleted", async () => {
  laptop.projects = [];
  laptop.customStitches = [];
  await both();
  await both();
  expect(phone.projects).toEqual([]);
  expect(phone.customStitches).toEqual([]);
  expect(await (await call("POST", "sync", { cookie: account.cookie, json: { since: 0, changes: [] } })).json())
    .toMatchObject({ items: [{ data: null }, { data: null }, { data: null }] });
});

test("deleting beats counting, but offline text edits bring a project back whole", async () => {
  get(phone).pos = { ...get(phone).pos, row: 5 };
  laptop.projects = [];
  await both();
  expect(phone.projects).toEqual([]);

  laptop.projects.push(project("q"));
  await both();
  get(phone, "q").text = "written offline";
  get(phone, "q").pos = { ...get(phone, "q").pos, row: 7 };
  laptop.projects = [];
  await both();
  for (const d of [laptop, phone]) expect(get(d, "q")).toMatchObject({ text: "written offline", pos: { row: 7 } });
});

test("deleting here while it changes there keeps it deleted", async () => {
  get(phone).text = "changed";
  await sync(phone);
  laptop.projects = [];
  await both();
  expect(laptop.projects).toEqual([]);
  expect(phone.projects).toEqual([]);
});

test("a project being typed in isn't touched until typing stops", async () => {
  get(phone).text = "phone";
  await sync(phone);
  const open = get(laptop);
  open.text = "typing";
  await sync(laptop, "p");
  expect(open).toMatchObject({ text: "typing", copies: [] });
  await sync(laptop);
  expect(get(laptop)).toBe(open);
  expect(open).toMatchObject({ text: "typing", copies: ["phone"] });
  await sync(phone);
  expect(content(phone)).toBe(content(laptop));
});

test("the same project already in a second browser joins up without losing text", async () => {
  const tablet = device();
  tablet.projects.push(project("p", { text: "old copy" }));
  await sync(tablet);
  expect(get(tablet)).toMatchObject({ text: "Row 1: k2", copies: ["old copy"] });
  expect(tablet.projects).toHaveLength(1);
});

test("two stitches with one abbreviation are both kept, with the same names everywhere", async () => {
  laptop.customStitches.push(stitch("z", "Tw"));
  phone.customStitches.push(stitch("a", "tw", { notes: "different" }));
  await both();
  await both();
  expect(laptop.customStitches.map((s) => s.abbr).sort()).toEqual(["Tw (2)", "abc", "tw"]);
  expect(content(phone)).toBe(content(laptop));
});

test("a newly joined browser drops exact duplicates and renames clashes", async () => {
  const tablet = device();
  tablet.customStitches.push(stitch("t1", "abc"));
  await sync(tablet);
  expect(tablet.customStitches.map((s) => s.id)).toEqual(["s"]);
  const other = device();
  other.customStitches.push(stitch("t2", "ABC", { name: "mine" }));
  await sync(other);
  expect(other.customStitches.map((s) => s.abbr).sort()).toEqual(["ABC (2)", "abc"]);
});

test("large collections sync in several requests", async () => {
  for (let i = 0; i < 60; i++) laptop.projects.push(project(`n${i}`, { text: "x".repeat(500) }));
  await both();
  expect(phone.projects).toHaveLength(61);
  expect(content(phone)).toBe(content(laptop));
});

test("accounts can't see or change each other's records", async () => {
  await addFriend(account, "pat@example.com");
  const pat = await signIn("pat@example.com");
  const send = (changes) => call("POST", "sync", { cookie: pat.cookie, json: { since: 0, changes } }).then((r) => r.json());
  expect((await send([])).items).toEqual([]);
  await send([{ kind: "project", id: "p", data: { name: "Pat's" }, base: 0 }]);
  await both();
  expect(get(laptop).name).toBe("p");
});

test("malformed requests are refused", async () => {
  const ok = { kind: "project", id: "x", data: {}, base: 0 };
  for (const changes of [null, [{ ...ok, kind: "users" }], [{ ...ok, id: "../x" }], [{ ...ok, data: "text" }], [{ ...ok, data: undefined }], [{ ...ok, base: -1 }], Array(41).fill(ok)]) {
    expect((await call("POST", "sync", { cookie: account.cookie, json: { since: 0, changes } })).status).toBe(400);
  }
});
