// The permission-modes feature through the public API: each mode's base table decides calls the agent's rules do
// not, per agent, and a client's mode change holds from the next call and when the session is resumed.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

const FEATURES = ["permission-modes", "permission-rules", "risk-classifier", "approval-flow"];

/** A harness whose lead runs each call in turn under a mode, then answers; approvals answered once. */
function run(t, mode, script, { options = {}, ...rest } = {}) {
  return harness(t, {
    features: FEATURES,
    agents: [{ tools: ["bash", "read", "write", "todo_write"] }],
    client: { approvals: true },
    options: { ...options, "permission-modes": { permissionMode: mode, ...options["permission-modes"] }, "permission-rules": { permissionRules: [] }, "approval-flow": { rejectEndsTurn: false } },
    answer: () => ({ choice: "once" }),
    files: { "a.txt": "inside" },
    script: [...script, say("Done.")],
    ...rest,
  });
}

/** The text of the result of each tool call, in order. */
const results = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1)?.text ?? "");
const asked = (h) => h.eventsOf("interaction").map((event) => event.tool);

test("read-only refuses a write and runs a read", async (t) => {
  covers(t, "permission-modes#read-only-refuses", "permission-modes.permissionMode:read-only");
  const h = await run(t, "read-only", [call("write", { file_path: "b.txt", content: "x" }), call("read", { file_path: "a.txt" })]);
  await h.send("Try.");
  const [write, read] = results(h);
  assert.match(write, /prevents you from using this specific tool call/);
  assert.match(read, /inside/);
  assert.deepEqual(asked(h), []);
});

test("ask asks about a read, and todo_write does not ask", async (t) => {
  covers(t, "permission-modes#ask-asks", "permission-modes.permissionMode:ask");
  const h = await run(t, "ask", [call("read", { file_path: "a.txt" }), call("todo_write", { todos: [{ content: "x", status: "pending" }] })]);
  await h.send("Try.");
  assert.deepEqual(asked(h), ["read"]);
});

test("auto runs ls and asks about rm -rf build", async (t) => {
  covers(t, "permission-modes#auto-classifies", "permission-modes.permissionMode:auto", "preset:unsloth");
  const h = await run(t, "auto", [call("bash", { command: "ls", description: "Run it" }), call("bash", { command: "rm -rf build", description: "Run it" })]);
  await h.send("Try.");
  assert.deepEqual(asked(h), ["bash"]);
  assert.deepEqual(h.eventsOf("interaction")[0].patterns, ["rm -rf build"]);
});

test("off asks about a risky shell command without OS isolation, and runs an ordinary one", async (t) => {
  covers(t, "permission-modes#off-unisolated", "permission-modes.permissionMode:off");
  const h = await run(t, "off", [call("bash", { command: "echo hi", description: "Run it" }), call("bash", { command: "kill -0 $$", description: "Run it" }), call("write", { file_path: "b.txt", content: "x" })]);
  await h.send("Try.");
  assert.deepEqual(asked(h), ["bash"]);
});

test("full never asks", async (t) => {
  covers(t, "permission-modes#full-never-asks", "permission-modes.permissionMode:full");
  const h = await run(t, "full", [call("bash", { command: "kill -0 $$", description: "Run it" }), call("write", { file_path: "b.txt", content: "x" })]);
  await h.send("Try.");
  assert.deepEqual(asked(h), []);
});

test("rules leaves the decision to the rules: with none, every call asks", async (t) => {
  covers(t, "permission-modes.permissionMode:rules", "preset:kilo");
  const h = await run(t, "rules", [call("read", { file_path: "a.txt" })]);
  await h.send("Try.");
  assert.deepEqual(asked(h), ["read"]);
});

test("the mode is each agent's", async (t) => {
  covers(t, "permission-modes.permissionMode:per-agent");
  const h = await run(t, "ask", [call("read", { file_path: "a.txt" })], { agentOptions: { lead: { "permission-modes": { permissionMode: "full" } } } });
  await h.send("Try.");
  assert.deepEqual(asked(h), []);
});

test("a client's mode change is logged and applies from the next call, and holds when the session is resumed", async (t) => {
  covers(t, "permission-modes#client-changes-mode", "permission-modes#resume-keeps-mode", "permission-modes.sessionModeOverride:on");
  const h = await run(t, "ask", [call("read", { file_path: "a.txt" }), say("First."), call("read", { file_path: "a.txt" }), say("Second."), call("read", { file_path: "a.txt" })]);
  await h.send("Read.");
  assert.deepEqual(asked(h), ["read"]);
  assert.deepEqual(await h.node.command("permission-mode", { session: h.node.session, mode: "full" }), { session: h.node.session, mode: "full" });
  const logged = h.sessionEvents(h.node.session).filter((event) => event.type === "plugin:littlewhale/permission-modes");
  assert.equal(logged.length, 1);
  await h.send("Read again.");
  assert.deepEqual(asked(h), ["read"]);
  const session = h.node.session;
  await h.node.close();
  const resumed = await h.open({ session });
  await resumed.send({ text: "Read once more." });
  assert.deepEqual(asked(h), ["read"]);
});

test("with sessionModeOverride off, the client's mode change is refused", async (t) => {
  covers(t, "permission-modes.sessionModeOverride:off");
  const h = await run(t, "ask", [], { options: { "permission-modes": { sessionModeOverride: false } } });
  await h.send("Hello.");
  await assert.rejects(h.node.command("permission-mode", { session: h.node.session, mode: "full" }), /sessionModeOverride is off/);
});
