// Self-Improvement is the predefined Self-Improvement board: its desktop icon and the card of the workspace's
// overview open that board's window, and the icon says when the board is at work: started and not paused.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { SELF_IMPROVEMENT_BOARD, openSelfImprovement, selfImprovementStatus, showSelfImprovementStatus } from "../public/self-improvement.js";

const root = new URL("../../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

test("the icon's board is the predefined Self-Improvement board", async () => {
  const board = JSON.parse(await read("boards/littlewhale/self-improvement.json"));
  assert.equal(SELF_IMPROVEMENT_BOARD, board.id);
  assert.equal(board.name, "Self-Improvement");
});

test("opening Self-Improvement opens its board's window, by the board's id", async () => {
  const opened = [];
  await openSelfImprovement((id, name) => opened.push([id, name]));
  assert.deepEqual(opened, [[SELF_IMPROVEMENT_BOARD, "Self-Improvement"]]);
});

test("the desktop icon and the workspace's card open Self-Improvement through its board, and nothing calls the old launcher", async () => {
  const desktop = await read("web/public/desktop.js");
  assert.match(desktop, /open: \(\) => openSelfImprovement\(\)/);
  const workspace = await read("web/public/workspace.js");
  assert.match(workspace, /\[data-launch="self-improvement"\]'\)\.onclick = \(\) => openSelfImprovement\(\)/);
  assert.doesNotMatch(workspace, /Start Self-Improvement|pull request/);
  for (const path of ["web/public/desktop.js", "web/public/workspace.js", "web/public/self-improvement.js", "web/server.mjs"]) {
    assert.doesNotMatch(await read(path), /\/api\/self-improvement|self-improvement-api/, path);
  }
});

// A board's summary as GET /api/boards gives it.
const board = (id, summary) => ({ id, name: "A board", summary: { tickets: 0, columns: {}, ...summary } });

test("the icon says the board is at work while it is started and not paused, between its calls too, and nothing otherwise", () => {
  assert.equal(selfImprovementStatus([]), null, "no board");
  assert.equal(selfImprovementStatus([board(SELF_IMPROVEMENT_BOARD, { paused: true, started: false })]), null, "never started");
  assert.equal(selfImprovementStatus([board(SELF_IMPROVEMENT_BOARD, { paused: true, started: true })]), null, "paused");
  assert.equal(selfImprovementStatus([board(SELF_IMPROVEMENT_BOARD, { paused: false, started: true })]), "At work");
  assert.equal(selfImprovementStatus([board("1e0a0240-0000-4000-8000-000000000001", { paused: false, started: true })]), null, "another board");
  assert.equal(selfImprovementStatus([board(SELF_IMPROVEMENT_BOARD, { paused: false, error: "state.json does not read" })]), null, "a board whose state does not read");
});

test("the icon shows the status in its small text, marked at work, and its own text otherwise", () => {
  const classes = new Set();
  const detail = { textContent: "" };
  const icon = { querySelector: (selector) => (selector === ".icon-detail" ? detail : null), classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } };
  showSelfImprovementStatus(icon, [board(SELF_IMPROVEMENT_BOARD, { paused: false, started: true })], "Improve LittleWhale");
  assert.equal(detail.textContent, "At work");
  assert.ok(classes.has("at-work"));
  showSelfImprovementStatus(icon, [board(SELF_IMPROVEMENT_BOARD, { paused: true, started: true })], "Improve LittleWhale");
  assert.equal(detail.textContent, "Improve LittleWhale");
  assert.ok(!classes.has("at-work"));
});

test("the desktop reads the boards at each look at the runs and shows the Self-Improvement icon's status", async () => {
  const desktop = await read("web/public/desktop.js");
  assert.match(desktop, /request\("GET", "\/api\/boards"\)/);
  assert.match(desktop, /showSelfImprovementStatus\(elements\.get\("self-improvement"\), boards, /);
  assert.match(await read("web/public/desktop.css"), /\.icon\.at-work \.icon-detail \{/);
});
