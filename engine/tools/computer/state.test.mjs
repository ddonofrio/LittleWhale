import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { alive, BUSY_TEXT, ControlBusy, createControl, heldByOther } from "./control.mjs";
import { createState, MAX_SESSIONS } from "./state.mjs";

test("a go-ahead lapses after the idle time, with the apps it allowed", () => {
  let now = 0;
  const state = createState({ now: () => now, grantIdleMs: 1000 });
  state.grant("a");
  state.session("a").apps.add("notes");
  now = 1000;
  assert.equal(state.isGranted("a"), true);
  now = 1001;
  assert.equal(state.isGranted("a"), false);
  assert.equal(state.session("a").apps.size, 0);
});

test("a stop withdraws the go-ahead and outlives the session cap; resuming lifts it", () => {
  const state = createState({ now: () => 0, grantIdleMs: 1000 });
  state.grant("first");
  state.stop("first");
  for (let n = 0; n < MAX_SESSIONS + 5; n++) state.session(`s${n}`);
  assert.equal(state.isStopped("first"), true);
  assert.equal(state.isGranted("first"), false);
  assert.equal(state.resumeAll(), 1);
  assert.equal(state.isStopped("first"), false);
});

test("revoking every session counts a halt and stops them", () => {
  const state = createState({ now: () => 0, grantIdleMs: 1000 });
  state.grant("a");
  assert.equal(state.revokeAll(), 1);
  assert.equal(state.halts(), 1);
  assert.equal(state.isStopped("a"), true);
});

test("another session's hold keeps a session out for 20 seconds, unless the user just approved it", () => {
  assert.equal(heldByOther({ key: "a", heldAt: 0 }, "b", 19_999, false), true);
  assert.equal(heldByOther({ key: "a", heldAt: 0 }, "b", 20_000, false), false);
  assert.equal(heldByOther({ key: "a", heldAt: 0 }, "b", 1, true), false);
  assert.equal(heldByOther({ key: "a", heldAt: 0 }, "a", 1, false), false);
});

test("the control file is held by one call at a time, and a dead process's lock is taken over", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "lw-control-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  let now = 0;
  const control = createControl({ folder, now: () => now, waitMs: 0 });
  const release = await control.acquire("a");
  await assert.rejects(control.acquire("b"), (error) => error instanceof ControlBusy && error.message === BUSY_TEXT);
  release();
  await assert.rejects(control.acquire("b"), (error) => error.message === BUSY_TEXT);
  (await control.acquire("b", { takeOver: true }))();
  now = 30_000;
  (await control.acquire("a"))();
  writeFileSync(join(folder, "computer-control.lock"), JSON.stringify({ pid: 2 ** 22 + 12345 }));
  assert.equal(alive(2 ** 22 + 12345), false);
  (await control.acquire("a"))();
});
