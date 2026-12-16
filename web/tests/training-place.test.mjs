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
import { apply, emptyState } from "../public/board.js";
import { arrivalProblem, fileChanges, momentText, reasoningEffort, rehashText, runEnd } from "../training-place.mjs";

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
  assert.equal(await at({ column: "refinement", type: "story" }), null);
  assert.match(await at({ column: "backlog", type: "story" }), /^On Software development, Viability takes it, and runs another workflow than Architect\.$/);
  assert.match(await at({ column: "refinement", type: "docs" }), /^No team of Software development takes a docs in Refinement\.$/);
  assert.match(await at({ column: "nowhere", type: "story" }), /has no column nowhere/);
  const lonely = { ...workflow, nodes: [...workflow.nodes, { id: "lonely", kind: "harness", harnessId: workflow.nodes.find((node) => node.id === "team").harnessId, label: "Lonely", x: 0, y: 0 }] };
  assert.equal(await arrivalProblem({ board, arrives: { on: "board", board: SOFTWARE, column: "refinement", type: "story" }, workflow: lonely, nodeId: "lonely" }), "Architect does not reach the node lonely from its start.");
  assert.equal(await arrivalProblem({ board: null, arrives: { on: "message" }, workflow, nodeId: "team" }), null);
  assert.equal(await arrivalProblem({ board: null, arrives: { on: "board", board: SOFTWARE, column: "refinement", type: "story" }, workflow, nodeId: "team" }), `There is no board ${SOFTWARE}.`);
});

// Moments of the board: what happened on it before the team is called, replayed in memory by the board's rules.

/** A workflow of the predefined kanban ones, by its file's name. */
const flow = async (name) => JSON.parse(await readFile(join(SOURCE_ROOT, "workflows", "littlewhale", "kanban", `${name}.json`), "utf8"));

/** The Software development board, as the server reads it. */
async function software(t) {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-moment-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const boards = boardsApi({ home, readJson: async () => null, json: () => {}, writeState: async () => {}, serialize: (job) => job(), readPredefined: () => readBuiltins("boards") });
  return boards.readBoard(SOFTWARE);
}

/** A story the person created, which the Architect took, designed and broke into `tasks` in To do, then advanced. */
const storyWith = (...tasks) => [
  { type: "create", actor: "human", ticketType: "story", title: "A house", description: "A house to walk through.", column: "refinement" },
  { type: "take", actor: "architect", ticket: "T-1" },
  { type: "note", actor: "architect", ticket: "T-1", kind: "note", note: "Design: one page, index.html." },
  ...tasks.map(({ type = "development", title, dependsOn }) => ({ type: "create", actor: "architect", ticketType: type, title, description: `Build ${title.toLowerCase()}.`, column: "todo", parent: "T-1", ...(dependsOn ? { dependsOn } : {}) })),
  { type: "advance", actor: "architect", ticket: "T-1" },
];
/** One commit of the Developer's on a task, as the reader gives it. */
const commit = (ticket, paths = ["src/walls.js"]) => ({ type: "work", actor: "developer", ticket, files: "work/1", removed: [], message: `Build ${ticket}`, folder: "/nowhere", paths });
/** The Developer takes a task, commits on it, and hands it over: the board makes its review ticket. */
const handOver = (ticket) => [{ type: "take", actor: "developer", ticket }, commit(ticket), { type: "advance", actor: "developer", ticket, note: "Built." }];
/** The Peer reviewer takes a review and approves it: the task goes to its creator in Resolved. */
const reviewed = (review) => [{ type: "take", actor: "reviewer", ticket: review }, { type: "advance", actor: "reviewer", ticket: review, note: "Holds." }];
const moment = (before) => ({ title: "A moment", text: "What happened.", folder: null, files: [], before });
const ON = { on: "board", board: SOFTWARE };

test("a review moment reaches the Peer reviewer's workflow, and no other team's", async (t) => {
  const board = await software(t);
  const before = [...storyWith({ title: "Walls" }), ...handOver("T-2")];
  const at = async (name) => arrivalProblem({ board, arrives: ON, workflow: await flow(name), nodeId: "team", problems: [moment(before)] });
  assert.equal(await at("peer-review"), null);
  assert.equal(await at("developer"), "After what before.json lists, Software development calls no team that runs Developer.");
  assert.equal(await at("architect"), "After what before.json lists, Software development calls no team that runs Architect.");
});

test("a creator's check moment, the task handed over and its review approved, reaches the creator's workflow", async (t) => {
  const board = await software(t);
  const before = [...storyWith({ title: "Walls" }), ...handOver("T-2"), ...reviewed("T-3")];
  assert.equal(await arrivalProblem({ board, arrives: ON, workflow: await flow("architect"), nodeId: "team", problems: [moment(before)] }), null);
  assert.equal(await arrivalProblem({ board, arrives: ON, workflow: await flow("peer-review"), nodeId: "team", problems: [moment(before)] }), "After what before.json lists, Software development calls no team that runs Peer Review.");
});

test("a QA moment reaches QA once the task it depends on is merged, and without the merge reaches nobody, which it says", async (t) => {
  const board = await software(t);
  const merged = [...storyWith({ title: "Walls" }, { type: "qa", title: "Check the walls", dependsOn: ["T-2"] }), ...handOver("T-2"), ...reviewed("T-4"), { type: "approve", actor: "architect", ticket: "T-2", note: "Good." }, { type: "merge-done", ticket: "T-2" }];
  const qa = await flow("qa");
  assert.equal(await arrivalProblem({ board, arrives: ON, workflow: qa, nodeId: "team", problems: [moment(merged)] }), null);
  assert.equal(await arrivalProblem({ board, arrives: ON, workflow: qa, nodeId: "team", problems: [moment(merged.slice(0, -1))] }), "After what before.json lists, Software development calls no team that runs QA.");
});

test("a merge moment, the second task's branch given to a merger, reaches the Merger's workflow", async (t) => {
  const board = await software(t);
  const before = [
    ...storyWith({ title: "Walls" }, { title: "Roof" }),
    { type: "take", actor: "developer", ticket: "T-2" },
    { type: "take", actor: "developer", ticket: "T-3" },
    commit("T-2"),
    commit("T-3"),
    { type: "advance", actor: "developer", ticket: "T-2", note: "Built." },
    { type: "advance", actor: "developer", ticket: "T-3", note: "Built." },
    ...reviewed("T-4"),
    ...reviewed("T-5"),
    { type: "approve", actor: "architect", ticket: "T-2" },
    { type: "merge-done", ticket: "T-2" },
    { type: "approve", actor: "architect", ticket: "T-3" },
    { type: "merge-ticket", ticket: "T-3" },
  ];
  assert.equal(await arrivalProblem({ board, arrives: ON, workflow: await flow("merge"), nodeId: "team", problems: [moment(before)] }), null);
});

test("a moment's entry the board's rules refuse is named, with the board's own refusal; a work entry on a ticket not taken by its actor too", async (t) => {
  const board = await software(t);
  const story = storyWith({ title: "Walls" });
  let state = emptyState();
  for (const entry of story) state = apply(board, state, entry).state;
  const refusal = apply(board, state, { type: "advance", actor: "developer", ticket: "T-2" }).refusal;
  assert.ok(refusal);
  const developer = await flow("developer");
  assert.equal(await arrivalProblem({ board, arrives: ON, workflow: developer, nodeId: "team", problems: [moment([...story, { type: "advance", actor: "developer", ticket: "T-2" }])] }), `before.json[5] (advance of T-2 by developer): ${refusal}`);
  assert.equal(await arrivalProblem({ board, arrives: ON, workflow: developer, nodeId: "team", problems: [{ ...moment([...story, commit("T-2")]), dir: "walls" }] }), "problems/walls/before.json[5] (work on T-2 by developer): T-2 is not taken by developer in a place where it commits.");
});

test("a moment's text is what the team it wakes is told, the same for every run: the board's message without a place, then the files of each commit on the work it is called on", async (t) => {
  const board = await software(t);
  const problem = moment([...storyWith({ title: "Walls" }), ...handOver("T-2")]);
  const text = await momentText(board, problem, await flow("peer-review"));
  assert.match(text, /^You are Peer reviewer on the board "Software development"\./);
  assert.match(text, /T-3, a review ticket/);
  assert.doesNotMatch(text, /^Folder: |^Author: |^## Where you work/m, "nothing of a run's place");
  assert.match(text, /^- `advance`: /m, "the verdicts open to the team once it has taken the ticket");
  assert.match(text, /## The change, commit by commit\n\n### A commit on T-2 by Developer: Build T-2\n- src\/walls\.js$/);
  assert.equal(await momentText(board, problem, await flow("developer")), null, "a moment that wakes no team of the workflow has no text");
  assert.equal(await momentText(board, { title: "A ticket", text: "Do it.", before: [] }, await flow("developer")), null, "a ticket's text is its own");
});

test("in memory as on a board, a task approved stays in Done until it is merged: without merge-done QA is not called, and with merge-ticket the Merger is, not QA", async (t) => {
  const board = await software(t);
  const approved = [...storyWith({ title: "Walls" }, { type: "qa", title: "Check the walls", dependsOn: ["T-2"] }), ...handOver("T-2"), ...reviewed("T-4"), { type: "approve", actor: "architect", ticket: "T-2", note: "Good." }];
  const at = async (name, before) => arrivalProblem({ board, arrives: ON, workflow: await flow(name), nodeId: "team", problems: [moment(before)] });
  assert.equal(await at("qa", approved), "After what before.json lists, Software development calls no team that runs QA.", "the board recorded T-2's branch when it was taken: Done is not merged");
  const handedToMerger = [...approved, { type: "merge-ticket", actor: "system", ticket: "T-2" }];
  assert.equal(await at("merge", handedToMerger), null);
  assert.equal(await at("qa", handedToMerger), "After what before.json lists, Software development calls no team that runs QA.");
});

test("a team the moment leaves mid-way, its take with no verdict after it, is busy: the board does not call it again, and calls the team that comes next", async (t) => {
  const board = await software(t);
  const before = [...storyWith({ title: "Walls" }, { title: "Roof" }), ...handOver("T-2"), { type: "take", actor: "developer", ticket: "T-3" }];
  const at = async (name) => arrivalProblem({ board, arrives: ON, workflow: await flow(name), nodeId: "team", problems: [moment(before)] });
  assert.equal(await at("developer"), "After what before.json lists, Software development calls no team that runs Developer.");
  assert.equal(await at("peer-review"), null, "the review of T-2 is the call that comes next");
});

test("a text that names a recorded commit, whole or abbreviated, names the commit the run made for it; a hexadecimal word no recorded hash begins with is left as it is", () => {
  const recorded = "bf06435e5684591dace1ad533af6d702c695c5b6";
  const made = "0123456789abcdef0123456789abcdef01234567";
  const hashes = new Map([[recorded, made]]);
  assert.equal(rehashText(`Commits: ${recorded} Add the walls.`, hashes), `Commits: ${made} Add the walls.`);
  assert.equal(rehashText(`See ${recorded.slice(0, 7)} and (${recorded.slice(0, 12)}).`, hashes), `See ${made.slice(0, 7)} and (${made.slice(0, 12)}).`);
  assert.equal(rehashText("The colour deadbeef0 and bf06435 in bf06435e5x, and abf06435e.", hashes), "The colour deadbeef0 and 0123456 in 012345678x, and abf06435e.");
  assert.equal(rehashText(`${recorded}0`, hashes), `${recorded}0`, "a longer run of digits is no hash of it");
  assert.equal(rehashText(`Commit ${recorded}.`, new Map()), `Commit ${recorded}.`, "before the commit is made, nothing is renamed");
});

test("a moment whose commit only removes a file of an earlier one reaches its team in memory", async (t) => {
  const board = await software(t);
  const remove = { type: "work", actor: "developer", ticket: "T-2", files: null, removed: ["src/walls.js"], message: "Take the walls out", folder: null, paths: [] };
  const before = [...storyWith({ title: "Walls" }), { type: "take", actor: "developer", ticket: "T-2" }, commit("T-2"), remove, { type: "advance", actor: "developer", ticket: "T-2", note: "Built." }];
  assert.equal(await arrivalProblem({ board, arrives: ON, workflow: await flow("peer-review"), nodeId: "team", problems: [moment(before)] }), null);
  assert.match(await momentText(board, moment(before), await flow("peer-review")), /### A commit on T-2 by Developer: Take the walls out\n- src\/walls\.js \(removed\)$/);
});

test("a creator's call the board makes without a take is an entry of its own: with its approval and the merge after it, the moment reaches the next team", async (t) => {
  const board = await software(t);
  const before = [...storyWith({ title: "Walls" }, { type: "qa", title: "Check the walls", dependsOn: ["T-2"] }), ...handOver("T-2"), ...reviewed("T-4"), { type: "called", actor: "architect", ticket: "T-2" }, { type: "approve", actor: "architect", ticket: "T-2", note: "Good." }, { type: "merge-done", actor: "system", ticket: "T-2" }];
  assert.equal(await arrivalProblem({ board, arrives: ON, workflow: await flow("qa"), nodeId: "team", problems: [moment(before)] }), null);
});

test("a creator's call the board's queue does not offer, its ticket not back with that team, is refused naming the entry", async (t) => {
  const board = await software(t);
  const before = [...storyWith({ title: "Walls" }), ...handOver("T-2"), { type: "called", actor: "architect", ticket: "T-2" }];
  assert.equal(await arrivalProblem({ board, arrives: ON, workflow: await flow("peer-review"), nodeId: "team", problems: [moment(before)] }), "before.json[8] (call on T-2 by architect): the board's queue does not offer T-2 back to architect as it stands.");
});

test("a creator left mid-way, its call with no verdict after it, is busy: the board calls another team next", async (t) => {
  const board = await software(t);
  const before = [...storyWith({ title: "Walls" }, { title: "Roof" }), ...handOver("T-2"), ...reviewed("T-4"), { type: "called", actor: "architect", ticket: "T-2" }, ...handOver("T-3")];
  const at = async (name) => arrivalProblem({ board, arrives: ON, workflow: await flow(name), nodeId: "team", problems: [moment(before)] });
  assert.equal(await at("architect"), "After what before.json lists, Software development calls no team that runs Architect.");
  assert.equal(await at("peer-review"), null);
  assert.equal(await arrivalProblem({ board, arrives: ON, workflow: await flow("architect"), nodeId: "team", problems: [moment(before.slice(0, -3))] }), "After what before.json lists, Software development calls no team that runs Architect.", "the list ends before the call the team is trained on: that call, listed, is already made");
});

test("a call of the list is over when its ticket moved under it, or when the same team is called again: that team is free", async (t) => {
  const board = await software(t);
  const at = async (name, before) => arrivalProblem({ board, arrives: ON, workflow: await flow(name), nodeId: "team", problems: [moment(before)] });
  // The person reopened the creator's ticket while the creator's call ran: the call is over, and the creator, free, is called on its next ticket back.
  const reopened = [...storyWith({ title: "Walls" }, { title: "Roof" }), ...handOver("T-2"), ...reviewed("T-4"), { type: "called", actor: "architect", ticket: "T-2" }, { type: "reopen", actor: "human", ticket: "T-2", note: "Not yet." }, ...handOver("T-3"), ...reviewed("T-5")];
  assert.equal(await at("architect", reopened), null);
  // A creator's second call, on another ticket, ends its first, left without a verdict: the creator is busy with the second only.
  const twice = [...storyWith({ title: "Walls" }, { title: "Roof" }, { title: "Door" }), ...handOver("T-2"), ...reviewed("T-5"), { type: "called", actor: "architect", ticket: "T-2" }, ...handOver("T-3"), ...reviewed("T-6"), { type: "called", actor: "architect", ticket: "T-3" }, { type: "approve", actor: "architect", ticket: "T-3", note: "Good." }, ...handOver("T-4"), ...reviewed("T-7")];
  assert.equal(await at("architect", twice), null, "the creator is free once its second call ended, and is called on the door, back with it");
  // A take whose ticket the person cancelled is over: the team is free for its next ticket.
  const cancelled = [...storyWith({ title: "Walls" }, { title: "Roof" }), { type: "take", actor: "developer", ticket: "T-2" }, { type: "cancel", actor: "human", ticket: "T-2", note: "Not needed." }];
  assert.equal(await at("developer", cancelled), null, "the Developer is offered the roof");
});

test("a commit that names the branch it merged in is refused when that ticket does not exist or has no branch yet, naming the entry", async (t) => {
  const board = await software(t);
  const at = async (merges) => arrivalProblem({ board, arrives: ON, workflow: await flow("peer-review"), nodeId: "team", problems: [moment([...storyWith({ title: "Walls" }, { title: "Roof" }), { type: "take", actor: "developer", ticket: "T-2" }, { ...commit("T-2"), merges }, { type: "advance", actor: "developer", ticket: "T-2", note: "Built." }])] });
  assert.equal(await at("T-9"), "before.json[7] (work on T-2 by developer): it merges T-9, and there is no ticket T-9.");
  assert.equal(await at("T-3"), "before.json[7] (work on T-2 by developer): it merges T-3, which has no branch yet: there is nothing of it to merge.");
  assert.equal(await at("T-1"), null, "the story's branch, recorded when its first task was taken");
  assert.match(await momentText(board, moment([...storyWith({ title: "Walls" }), { type: "take", actor: "developer", ticket: "T-2" }, { ...commit("T-2"), merges: "T-1" }, { type: "advance", actor: "developer", ticket: "T-2", note: "Built." }]), await flow("peer-review")), /### A commit on T-2 by Developer, a merge of the branch of T-1: Build T-2/);
});
