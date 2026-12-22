// A run's plan tree as the server gives it to a page (run-plan.mjs): folded from the planner's records in a node's
// trace, only what was added since the last look, and what a page has seen is not sent again.
import assert from "node:assert/strict";
import { appendFile, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createRunPlans } from "../run-plan.mjs";

let at = 1000;
const line = (data, type = "plugin:littlewhale/smart-planner") => `${JSON.stringify({ sessionId: "s1", type, seq: at, time: at, data })}\n`;
const change = (agent, op, fields = {}) => line({ kind: "plan", change: { op, agent, at: (at += 1), ...fields } });
const tasks = (...titles) => ({ tasks: titles.map((title) => ({ title, detail: `Do ${title}.` })) });

/** A trace in a folder of its own, and the plans that read it. */
async function trace(t, ...lines) {
  const folder = await mkdtemp(join(tmpdir(), "littlewhale-plan-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, "h.trace.jsonl");
  await writeFile(file, lines.join(""));
  return { folder, file, plans: createRunPlans() };
}
const started = () => [change("root", "open", { name: "lead", parent: null, serves: null }), change("root", "request", { text: "Build\n a shop." }), change("root", "goal", { goal: "A shop." }), change("root", "tasks", tasks("Walls", "Roof"))];

test("the plan of a node is the goal, the tasks, and the agents launched for them", async (t) => {
  const { file, plans } = await trace(t, line({}, "turn/start"), ...started(), line({ kind: "delivery", text: "delivered" }), change("s2", "open", { name: "coder-1", parent: "root", serves: { agent: "root", task: 1 } }));
  const plan = await plans.read(file);
  assert.equal(plan.changes, 5);
  assert.deepEqual(plan.agents, [
    { agent: "root", name: "lead", parent: null, serves: null, asked: "Build a shop.", goal: "A shop.", tasks: [{ id: 1, title: "Walls", status: "current", outcome: "" }, { id: 2, title: "Roof", status: "pending", outcome: "" }], left: [], closed: null },
    { agent: "s2", name: "coder-1", parent: "root", serves: { agent: "root", task: 1 }, asked: "", goal: "", tasks: [], left: [], closed: null },
  ]);
});

test("what an agent had finished before it had a plan is in it as done", async (t) => {
  const { file, plans } = await trace(t, ...started().slice(0, 3), change("root", "tasks", { ...tasks("Roof"), finished: [{ title: "Walls", outcome: "Four of them." }] }));
  assert.deepEqual((await plans.read(file)).agents[0].tasks, [{ id: 1, title: "Walls", status: "done", outcome: "Four of them." }, { id: 2, title: "Roof", status: "current", outcome: "" }]);
});

test("a page that says what it has seen is given only the agents that changed", async (t) => {
  const { file, plans } = await trace(t, ...started(), change("s2", "open", { name: "coder-1", parent: "root", serves: null }));
  const first = await plans.read(file);
  assert.deepEqual((await plans.read(file, `${first.id}:${first.changes}`)).agents, []);
  await appendFile(file, change("root", "mark", { task: 1, status: "done", outcome: "Four walls." }));
  const next = await plans.read(file, `${first.id}:${first.changes}`);
  assert.deepEqual(next.agents.map((agent) => [agent.agent, agent.tasks.map((task) => task.status)]), [["root", ["done", "current"]]]);
  assert.equal((await plans.read(file, "another:99")).agents.length, 2, "what it saw was another plan");
});

test("a line still being written is read once it is whole", async (t) => {
  const { file, plans } = await trace(t, ...started());
  const whole = change("root", "goal", { goal: "A tienda de café." });
  await appendFile(file, whole.slice(0, 60));
  assert.equal((await plans.read(file)).agents[0].goal, "A shop.");
  await appendFile(file, whole.slice(60));
  assert.equal((await plans.read(file)).agents[0].goal, "A tienda de café.");
});

test("what waits for the user stays after the answer that gave it, until they write again", async (t) => {
  const { file, plans } = await trace(t, ...started(), change("root", "leave", { text: "Which colour?" }), change("root", "delivered"));
  const left = async () => (await plans.read(file)).agents[0].left;
  assert.deepEqual(await left(), ["Which colour?"]);
  await appendFile(file, change("root", "delivered"));
  assert.deepEqual(await left(), ["Which colour?"], "an answer nobody asked for takes nothing away");
  await appendFile(file, change("root", "request", { text: "Red." }));
  assert.deepEqual(await left(), []);
});

test("a new conversation has a plan of its own, and a node without a planner has none", async (t) => {
  const { folder, file, plans } = await trace(t, ...started());
  const before = await plans.read(file);
  await rename(file, join(folder, "aside.jsonl"));
  assert.equal(await plans.read(file), null);
  await writeFile(file, line({}, "turn/start"));
  assert.equal(await plans.read(file), null);
  await appendFile(file, change("root", "open", { name: "lead", parent: null, serves: null }));
  const after = await plans.read(file, `${before.id}:${before.changes}`);
  assert.notEqual(after.id, before.id);
  assert.equal(after.agents[0].goal, "");
});

test("a restarted run's plan is read from its start though its trace is as long as the last", async (t) => {
  const { folder, file, plans } = await trace(t, ...started());
  await plans.read(file);
  plans.forget(folder);
  await writeFile(file, [...started(), change("root", "goal", { goal: "A longer goal than the one there was." })].join(""));
  const plan = await plans.read(file);
  assert.equal(plan.changes, 5);
  assert.equal(plan.agents[0].goal, "A longer goal than the one there was.");
});

test("the records of what the planners did go with the plan, each once, without what only the planner read", async (t) => {
  const review = line({ kind: "review", review: "step", why: "minutes", reason: "its time was due", number: 1, decided: [{ tool: "finish_review", args: { after_minutes: 8 }, ok: true, answer: "Done." }], thought: ["On task."], said: "", error: null, shown: { messages: 4 }, usage: { input: 9, output: 1 }, text: "Planner of lead" });
  const { file, plans } = await trace(t, ...started(), review);
  const first = await plans.read(file);
  assert.equal(first.seen, 1);
  assert.deepEqual(first.records.map((record) => [record.sessionId, record.data]), [["s1", { kind: "review", review: "step", reason: "its time was due", thought: ["On task."], said: "", error: null, decided: [{ tool: "finish_review", args: { after_minutes: 8 }, ok: true }] }]]);
  const seen = `${first.id}:${first.changes}:${first.seen}`;
  assert.deepEqual((await plans.read(file, seen)).records, []);
  await appendFile(file, line({ kind: "left", text: "lead leaves for the user: a key" }));
  const next = await plans.read(file, seen);
  assert.deepEqual([next.seen, next.records.map((record) => record.data.kind), next.agents], [2, ["left"], []]);
});
