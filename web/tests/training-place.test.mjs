// One run of a training's place, its pure parts: how a run's end is classed (the provider's or the run's), the effort
// a model runs at with reasoning on, the files a run changed with their line counts, and whether a set's problems
// reach a place on a board. The runs themselves, on the engine and its scripted model, are in
// e2e/training-place.e2e.mjs.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SOURCE_ROOT, readBuiltins } from "../builtins.mjs";
import { boardsApi } from "../boards-api.mjs";
import { arrivalProblem, fileChanges, reasoningEffort, runEnd } from "../training-place.mjs";

const SOFTWARE = "1e0a0240-0000-4000-8000-000000000001";
const ARCHITECT_FLOW = "1e0a0230-0000-4000-8000-000000000002";

const ended = (error) => [{ sessionId: "lead", type: "turn/start", data: {} }, { sessionId: "lead", type: "turn/end", data: { reason: { kind: "error", error } } }];
const failed = { text: "The agent stopped with an error.", error: true, sessionId: "lead" };

test("a turn that ended well is a run", () => {
  assert.deepEqual(runEnd({ text: "Done.", error: false, sessionId: "lead" }, [], "Invented"), { counted: true, stop: null });
});

test("a refused key, a spent quota and a provider still failing are the provider's: not counted, with the sentence to stop on", () => {
  for (const error of [{ code: "AUTH", message: "HTTP 401: bad key" }, { code: "QUOTA", message: "You exceeded your current quota" }, { code: "SERVER", message: "HTTP 500: down" }, { code: "OFFLINE", message: "offline for good" }]) {
    const end = runEnd(failed, ended(error), "Invented Small");
    assert.equal(end.counted, false, error.code);
    assert.equal(end.stop, `The provider of Invented Small failed: ${error.message}`);
  }
});

test("a provider that answered it was not serving (shutting down, no model loaded) is the provider's: not counted, with the sentence to stop on", () => {
  for (const error of [
    { code: "PI_AI_ERROR", message: "server is shutting down" },
    { code: "INVALID_REQUEST", status: 400, message: "400: {\"message\":\"No model loaded. Call POST /models/load first. Or enable Model auto-switch (Settings > API) to load a requested model automatically.\",\"type\":\"invalid_request_error\",\"param\":null,\"code\":null}" },
  ]) {
    const end = runEnd(failed, ended(error), "Invented Small");
    assert.equal(end.counted, false, error.message);
    assert.equal(end.stop, `The provider of Invented Small failed: ${error.message}`);
  }
});

test("an overflow, a bad request and the breaker's end are the run's: counted", () => {
  for (const error of [{ code: "CONTEXT_WINDOW_EXCEEDED", message: "too long" }, { status: 400, code: "INVALID_REQUEST", message: "HTTP 400: bad field" }, { code: "MALFORMED_TOOL_CALLS", message: "Stopped after 3" }]) {
    assert.deepEqual(runEnd(failed, ended(error), "Invented"), { counted: true, stop: null }, JSON.stringify(error));
  }
});

test("an error of another session is not the lead's end, and an error with no turn's end stops with its text", () => {
  const events = ended({ code: "CONTEXT_WINDOW_EXCEEDED" }).map((event) => ({ ...event, sessionId: "helper" }));
  assert.deepEqual(runEnd({ text: "This harness cannot start: its definition has 1 problem.", error: true, sessionId: "lead" }, events, "Invented"), { counted: false, stop: "This harness cannot start: its definition has 1 problem." });
});

test("reasoning on: the model's own default level where it takes levels, never off; on where it takes only on and off; no effort where it does not reason", () => {
  const levels = { supportsReasoning: true, style: "reasoning_effort", supportsOff: true, levels: ["none", "low", "medium", "high"], defaultEffort: "low", providerType: "custom" };
  assert.equal(reasoningEffort("none", levels), "low");
  assert.equal(reasoningEffort("high", levels), "low");
  const thinking = { supportsReasoning: true, style: "enable_thinking", supportsOff: true, levels: [], defaultEffort: null };
  assert.equal(reasoningEffort("none", thinking), null);
  assert.equal(reasoningEffort("medium", thinking), "medium");
  assert.equal(reasoningEffort("none", { supportsReasoning: false }), null);
  assert.equal(reasoningEffort(null, null), null);
});

test("the files a run added, changed and deleted, with their lines, and a binary file with none", () => {
  const before = new Map([
    ["a.txt", Buffer.from("one\ntwo\nthree\n")],
    ["gone.txt", Buffer.from("x\ny\n")],
    ["same.txt", Buffer.from("same\n")],
    ["img.png", Buffer.from([0, 1, 2])],
  ]);
  const after = new Map([
    ["a.txt", Buffer.from("one\n2\nthree\nfour\n")],
    ["same.txt", Buffer.from("same\n")],
    ["img.png", Buffer.from([0, 1, 3])],
    ["new/b.js", Buffer.from("let b;\n")],
  ]);
  assert.deepEqual(fileChanges(before, after), [
    { path: "a.txt", status: "changed", removed: 1, added: 2 },
    { path: "gone.txt", status: "deleted", removed: 2, added: 0 },
    { path: "img.png", status: "changed", added: null, removed: null },
    { path: "new/b.js", status: "added", removed: 0, added: 1 },
  ]);
});

test("a set's problems reach a place on a board when the team that takes them runs its workflow, and arrows lead from its start to the place", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-place-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const boards = boardsApi({ home, readJson: async () => null, json: () => {}, writeState: async () => {}, serialize: (job) => job(), readPredefined: () => readBuiltins("boards") });
  const board = await boards.readBoard(SOFTWARE);
  const workflow = JSON.parse(await readFile(join(SOURCE_ROOT, "workflows", "littlewhale", "kanban", "architect.json"), "utf8"));
  assert.equal(workflow.id, ARCHITECT_FLOW);
  const at = (arrives, nodeId = "team") => arrivalProblem({ board, arrives: { on: "board", board: SOFTWARE, ...arrives }, workflow, nodeId });
  assert.equal(at({ column: "refinement", type: "story" }), null);
  assert.match(at({ column: "backlog", type: "story" }), /^On Software development, Viability takes it, and runs another workflow than Architect\.$/);
  assert.match(at({ column: "refinement", type: "docs" }), /^No team of Software development takes a docs in Refinement\.$/);
  assert.match(at({ column: "nowhere", type: "story" }), /has no column nowhere/);
  const lonely = { ...workflow, nodes: [...workflow.nodes, { id: "lonely", kind: "harness", harnessId: workflow.nodes.find((node) => node.id === "team").harnessId, label: "Lonely", x: 0, y: 0 }] };
  assert.equal(arrivalProblem({ board, arrives: { on: "board", board: SOFTWARE, column: "refinement", type: "story" }, workflow: lonely, nodeId: "lonely" }), "Architect does not reach the node lonely from its start.");
  assert.equal(arrivalProblem({ board: null, arrives: { on: "message" }, workflow, nodeId: "team" }), null);
  // A problem that brings tickets above its own: a team takes each one and creates the next under it in its column.
  const developer = JSON.parse(await readFile(join(SOURCE_ROOT, "workflows", "littlewhale", "kanban", "developer.json"), "utf8"));
  const story = { type: "story", title: "A house", text: "A house.", notes: ["Design: one page."] };
  const task = (above) => ({ title: "Walls", text: "Story: walls.", above });
  const todo = { on: "board", board: SOFTWARE, column: "todo", type: "development" };
  assert.equal(arrivalProblem({ board, arrives: todo, workflow: developer, nodeId: "team", problems: [task([story])] }), null);
  assert.equal(arrivalProblem({ board, arrives: todo, workflow: developer, nodeId: "team", problems: [task([{ ...story, type: "review" }])] }), "No team of Software development takes a review and creates a development in To do under it.");
  assert.equal(arrivalProblem({ board, arrives: todo, workflow: developer, nodeId: "team", problems: [task([{ ...story, type: "nothing" }])] }), "Software development has no ticket type nothing.");
  assert.equal(arrivalProblem({ board: null, arrives: { on: "board", board: SOFTWARE, column: "refinement", type: "story" }, workflow, nodeId: "team" }), `There is no board ${SOFTWARE}.`);
});
