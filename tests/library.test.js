import { expect, test } from "vitest";
import { addFriend, call, OWNER, signIn } from "./helpers.js";

const stitch = { abbr: "kfb", name: "Knit front and back", steps: ["Knit"], notes: "" };
const read = async () => (await (await call("GET", "library")).json()).items;

test("the owner's changes reach everyone, signed in or not", async () => {
  const owner = await signIn(OWNER);
  const save = (json) => call("POST", "library", { cookie: owner.cookie, json });
  expect(await read()).toEqual([]);
  expect((await save({ id: "2/2/2 RPC", data: stitch })).status).toBe(200);
  expect(await read()).toEqual([{ id: "2/2/2 RPC", data: stitch }]);
  await save({ id: "2/2/2 RPC", data: null });
  expect(await read()).toEqual([{ id: "2/2/2 RPC", data: null }]);
});

test("friends and visitors can't change the library", async () => {
  const owner = await signIn(OWNER);
  await addFriend(owner, "pat@example.com");
  const pat = await signIn("pat@example.com");
  expect((await call("POST", "library", { cookie: pat.cookie, json: { id: "x", data: stitch } })).status).toBe(404);
  expect((await call("POST", "library", { json: { id: "x", data: stitch } })).status).toBe(401);
  expect(await read()).toEqual([]);
});

test("incomplete stitches are refused", async () => {
  const { cookie } = await signIn(OWNER);
  for (const json of [{ data: stitch }, { id: "x" }, { id: "x", data: { ...stitch, abbr: " " } }, { id: "x", data: { ...stitch, steps: "no" } }, { id: "x", data: { ...stitch, notes: "n".repeat(2001) } }]) {
    expect((await call("POST", "library", { cookie, json })).status).toBe(400);
  }
});
