import assert from "node:assert/strict";
import { test } from "node:test";
import feature, { RUNTIME_ACTIVE_LIMIT, subagentModelNote } from "./feature.mjs";
import {
  admitLaunch,
  backgroundText,
  childModel,
  closestNames,
  depthText,
  distance,
  agentNeededText,
  backgroundWaitingText,
  emptyResultText,
  LABEL_LENGTH,
  labelOf,
  launchableOf,
  launchableText,
  noModelText,
  notStartedText,
  parseModelRef,
  placeFor,
  REFUSAL,
  resumeHint,
  startFailedText,
  stateOf,
  stoppedWaitingText,
  taskText,
  unknownModelText,
  unknownTaskText,
  WAITING_STATUS,
  waitIsStuck,
} from "./rules.mjs";
import { problemsOfFeature } from "../../definition/options.mjs";

const swarm = (subagents = {}) => ({ subagents: { enabled: true, agentIds: ["coder"], parallel: 2, serial: 3, stopOthers: false, ...subagents } });
const run = (extra = {}) => ({ agentId: "coder", launchable: [{ agentId: "coder", code: "coder" }, { agentId: "scout", code: "code-scout" }], depth: 0, maxDepth: 1, launched: 0, running: 0, parallel: 2, ...extra });

test("the feature declares valid options with every preset", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("a launch is admitted, or refused in order: disabled, not launchable, depth, in all", () => {
  assert.deepEqual(admitLaunch(swarm(), run()), { ok: true, wait: false });
  assert.deepEqual(admitLaunch(swarm({ enabled: false }), run({ depth: 9 })), { ok: false, code: "SUBAGENTS_DISABLED", message: REFUSAL.SUBAGENTS_DISABLED() });
  assert.deepEqual(admitLaunch(swarm(), run({ agentId: "x1", wanted: "mini-builder", depth: 9 })), { ok: false, code: "AGENT_NOT_LAUNCHABLE", message: "You cannot launch mini-builder. You can launch: coder, code-scout." });
  assert.equal(admitLaunch(swarm(), run({ wanted: "coder", launchable: [] })).message, "You cannot launch coder, nor any other agent.");
  assert.deepEqual(admitLaunch(swarm(), run({ depth: 1, launched: 9 })), { ok: false, code: "DEPTH_EXCEEDED", message: depthText(1, 1) });
  assert.deepEqual(admitLaunch(swarm(), run({ launched: 3, running: 9 })), { ok: false, code: "SERIAL_LIMIT", message: REFUSAL.SERIAL_LIMIT(3) });
});

test("a swarm with no limit in all admits a launch however many it made, and one past those at the same time still waits", () => {
  assert.deepEqual(admitLaunch(swarm({ serial: null }), run({ launched: 100_000 })), { ok: true, wait: false });
  assert.deepEqual(admitLaunch(swarm({ serial: null }), run({ launched: 100_000, running: 2 })), { ok: true, wait: true });
});

test("a launch into a full swarm waits its turn instead of being refused", () => {
  assert.deepEqual(admitLaunch(swarm(), run({ running: 2 })), { ok: true, wait: true });
  assert.deepEqual(admitLaunch(swarm(), run({ running: 5 })), { ok: true, wait: true });
  assert.deepEqual(admitLaunch(swarm(), run({ running: 1 })), { ok: true, wait: false });
});

test("a launch waits behind those already waiting, even with a place free, so that they start in the order they were made", () => {
  assert.deepEqual(admitLaunch(swarm(), run({ running: 1, waiting: 1 })), { ok: true, wait: true });
  assert.deepEqual(placeFor({ running: 0, parallel: 1, waiting: 2 }), { ok: true, wait: true });
  assert.deepEqual(placeFor({ running: 0, parallel: 1 }), { ok: true, wait: false });
});

test("the other refusals come before the wait: a launch past the limit in all is refused at once while others wait", () => {
  assert.equal(admitLaunch(swarm(), run({ launched: 3, running: 2, waiting: 4 })).code, "SERIAL_LIMIT");
  assert.equal(admitLaunch(swarm(), run({ depth: 1, running: 2, waiting: 1 })).code, "DEPTH_EXCEEDED");
  assert.equal(admitLaunch(swarm(), run({ agentId: "other", running: 2 })).code, "AGENT_NOT_LAUNCHABLE");
});

test("a launch whose wait could never end is refused with its own sentence; one that would start at once is not", () => {
  assert.deepEqual(admitLaunch(swarm(), run({ running: 2, stuck: true })), { ok: false, code: "WAITS_ON_ITSELF", message: REFUSAL.WAITS_ON_ITSELF(2) });
  assert.deepEqual(admitLaunch(swarm(), run({ running: 1, stuck: true })), { ok: true, wait: false });
});

test("a wait is stuck only when every subagent holding a place is a waiting caller or an ancestor of one", () => {
  const parents = { "coder-1": "lead", "coder-2": "coder-1", "coder-3": "lead", lead: null };
  const parentOf = (session) => parents[session];
  // A subagent that launches into a swarm of one place, which it holds itself.
  assert.equal(waitIsStuck({ running: ["coder-1"], waitingCallers: ["coder-1"], parentOf }), true);
  // Its child, holding the place, waits too: the place's holder is the caller.
  assert.equal(waitIsStuck({ running: ["coder-1", "coder-2"], waitingCallers: ["coder-2"], parentOf }), true);
  // Two subagents of two places each wait for a launch of their own.
  assert.equal(waitIsStuck({ running: ["coder-1", "coder-3"], waitingCallers: ["coder-1", "coder-3"], parentOf }), true);
  // The root agent holds no place, so its waits always end.
  assert.equal(waitIsStuck({ running: ["coder-1"], waitingCallers: ["lead"], parentOf }), false);
  // One holder that waits on nobody frees its place in time.
  assert.equal(waitIsStuck({ running: ["coder-1", "coder-3"], waitingCallers: ["coder-1"], parentOf }), false);
  assert.equal(waitIsStuck({ running: [], waitingCallers: ["coder-1"], parentOf }), false);
});

test("the refusals word their limits", () => {
  assert.equal(REFUSAL.SERIAL_LIMIT(1), "This swarm has launched its 1 subagent; it launches no more. Finish the work with the agents that exist.");
  assert.equal(
    REFUSAL.WAITS_ON_ITSELF(1),
    "This swarm runs 1 subagent at a time, and its one place is held by you or by an agent that is itself waiting, so this subagent could not start now. Launch it again once a subagent you wait for has answered, or stop one you launched.",
  );
  assert.equal(
    REFUSAL.WAITS_ON_ITSELF(2),
    "This swarm runs 2 subagents at a time, and every place is held by you or by an agent that is itself waiting, so this subagent could not start now. Launch it again once a subagent you wait for has answered, or stop one you launched.",
  );
  assert.match(depthText(1, 1), /current 1, maximum 1, remaining levels 0/);
});

test("a waiting subagent is said in plain words to the model and in list_agents", () => {
  assert.equal(
    backgroundWaitingText("coder-2", 1),
    [
      '<task id="coder-2" state="waiting">',
      "Your swarm runs 1 subagent at a time, so the task waits for a free place and starts by itself when one finishes. You will be notified automatically when it finishes.",
      "DO NOT sleep, poll for progress, ask the task for status, or duplicate this task's work — avoid working with the same files or topics it is using.",
      "Work on non-overlapping tasks, or briefly tell the user what you launched and end your response.",
      "</task>",
    ].join("\n"),
  );
  assert.match(backgroundWaitingText("coder-2", 1, { perCaller: true }), /^<task id="coder-2" state="waiting">\nYou run 1 subagent at a time, so the task waits for a free place/);
  assert.equal(notStartedText("coder-2"), "coder-2 has not started yet: it waits for a free place and starts by itself.");
  assert.equal(notStartedText("coder-2", { caller: true }), "coder-2 has not started yet: it waits for a free place and starts by itself. Its answer will come to you as a message.");
  assert.equal(stoppedWaitingText("coder-2", "lead"), "lead stopped coder-2 before it started; nothing of it ran.");
  assert.equal(startFailedText("coder-2", "No room."), "coder-2 could not start after waiting for a place: No room.");
  assert.equal(WAITING_STATUS, "waiting for a free place");
});

test("the launchable agents are the swarm's, in its order, without primary agents, and none while disabled", () => {
  const agents = { a: { code: "a", description: "A does a.", mode: "all" }, b: { code: "b", description: "", mode: "subagent" }, c: { code: "c", description: "C", mode: "primary" } };
  assert.deepEqual(launchableOf(swarm({ agentIds: ["b", "a", "c", "gone"] }), agents).map((item) => item.agentId), ["b", "a"]);
  assert.deepEqual(launchableOf(swarm({ enabled: false, agentIds: ["a"] }), agents), []);
  const all = swarm({ agentIds: ["b", "a", "c"] });
  assert.deepEqual(launchableOf(all, agents, { launches: ["a", "c", "gone"] }).map((item) => item.agentId), ["a"], "of those, the ones the caller names");
  assert.deepEqual(launchableOf(all, agents, {}).map((item) => item.agentId), ["b", "a"], "any, when it names none");
  assert.deepEqual(launchableOf(all, agents, { launches: [] }), []);
  assert.equal(
    launchableText(launchableOf(swarm({ agentIds: ["a", "b"] }), agents)),
    "Available agent types and the tools they have access to:\n- a: A does a.\n- b: This subagent should only be called manually by the user.",
  );
});

test("a subagent's model is the one picked, else its agent's first, else the harness's subagent model, else none", () => {
  const own = [{ provider: "r", model: "own", effort: "high" }];
  const fallback = { provider: "r", model: "fallback", effort: null };
  assert.deepEqual(childModel({ picked: { provider: "r", model: "picked" }, agentModels: own, subagentModel: fallback }), { provider: "r", model: "picked" });
  assert.deepEqual(childModel({ agentModels: own, subagentModel: fallback }), { provider: "r", model: "own", reasoningEffort: "high" });
  assert.deepEqual(childModel({ agentModels: [], subagentModel: fallback }), { provider: "r", model: "fallback" });
  assert.equal(childModel({ agentModels: [] }), null);
});

test("the closest model names come first by containment, then by edit distance", () => {
  assert.equal(distance("kitten", "sitting"), 3);
  assert.deepEqual(closestNames("qwen", ["llama", "qwen3-9b", "qwen3-35b", "mistral"]), ["qwen3-9b", "qwen3-35b", "llama"]);
  assert.match(unknownModelText("x", ["a"]), /x is not a model you can choose\. The closest are: a\. Call list_subagent_models/);
  assert.equal(unknownModelText("x", []), "x is not a model you can choose. Call list_subagent_models for the list.");
});

test("a finished launch is wrapped as Kilo Code's task tool wraps it, with a resume hint on error where it can be resumed", () => {
  assert.equal(taskText({ taskId: "c-1", state: "completed", text: "Done.", resumable: true }), '<task id="c-1" state="completed">\n<task_result>\nDone.\n</task_result>\n</task>');
  const failed = taskText({ taskId: "c-1", state: "error", text: "Broke.", resumable: true });
  assert.ok(failed.startsWith('<task id="c-1" state="error">\n<task_error>\nBroke.\n'));
  assert.ok(failed.includes(resumeHint("c-1")));
  assert.equal(taskText({ taskId: "c-1", state: "error", text: "Broke.", resumable: false }), '<task id="c-1" state="error">\n<task_error>\nBroke.\n</task_error>\n</task>');
  assert.match(resumeHint("c-1"), /task_id="c-1"/);
  assert.match(backgroundText("c-1"), /^<task id="c-1" state="running">\nThe task is working in the background/);
});

test("stop reasons map to task states, and an empty answer is said", () => {
  assert.equal(stateOf("completed"), "completed");
  for (const reason of ["aborted", "error", "max-tokens", "refusal"]) assert.equal(stateOf(reason), "error");
  assert.equal(emptyResultText("completed"), "The subagent finished without writing an answer.");
  assert.equal(emptyResultText("aborted"), "The subagent stopped (aborted) without writing an answer.");
  assert.match(noModelText("Coder"), /^Coder has no model/);
  assert.match(unknownTaskText("x"), /No subagent you launched is named x/);
});

test("a launch without agent, where several may be launched, is told which, and how to continue one instead", () => {
  assert.equal(
    agentNeededText(["code-scout", "coder", "work-checker"], true),
    "A launch needs the agent: one of code-scout, coder, work-checker. To continue a subagent you launched, give its name as task_id with the prompt; nothing else is needed.",
  );
  assert.equal(agentNeededText(["coder", "writer"], false), "A launch needs the agent: one of coder, writer.");
});

test("a label from a prompt is its first line with text, spaces collapsed", () => {
  assert.equal(labelOf("Fix the bug in a.txt.\nThen run the tests."), "Fix the bug in a.txt.");
  assert.equal(labelOf("\n  \n   Read   the\tlog \nand report."), "Read the log");
  assert.equal(labelOf(""), "");
});

test("a label from a long first line is cut at a word, with an ellipsis", () => {
  const line = "Find every caller of the parser in the engine and say which of them pass a blank string to it";
  const label = labelOf(line);
  assert.equal(label, "Find every caller of the parser in the engine and say which…");
  assert.ok(label.length <= LABEL_LENGTH + 1);
  assert.equal(labelOf("x".repeat(LABEL_LENGTH)), "x".repeat(LABEL_LENGTH));
  assert.equal(labelOf("y".repeat(LABEL_LENGTH + 5)), `${"y".repeat(LABEL_LENGTH)}…`);
  assert.equal(labelOf(`${"a".repeat(LABEL_LENGTH)} rest`), `${"a".repeat(LABEL_LENGTH)}…`);
});

test("the subagent model option is provider id slash model id, or nothing", () => {
  assert.deepEqual(parseModelRef("p/org/model"), { providerId: "p", modelId: "org/model" });
  assert.equal(parseModelRef(""), null);
  assert.equal(parseModelRef("nomodel"), null);
  assert.equal(parseModelRef("p/"), null);
});

test("compile lifts the subagent runtime's own limits and resolves the subagent model to its route", () => {
  const options = { maxDepth: 2, parallelScope: "swarm", childContext: "fresh", subagentResult: "foreground", childModelChoice: "agent", subagentModel: "p/m", childDeniedTools: ["ask_user_question"], resumeChild: true };
  const out = feature.compile({ definition: {}, options, routes: { p: "lw-p" } });
  assert.deepEqual(out.patch, [{ id: "subagent", config: { maxActiveSubagents: RUNTIME_ACTIVE_LIMIT, maxDepth: 2 } }]);
  assert.deepEqual(out.root[0].config.subagentModel, { provider: "lw-p", model: "m", effort: null });
  assert.deepEqual(out.notes, []);
  const missing = feature.compile({ definition: {}, options: { ...options, subagentModel: "q/m" }, routes: { p: "lw-p" } });
  assert.equal(missing.root[0].config.subagentModel, null);
  assert.deepEqual(missing.notes, [subagentModelNote("q/m")]);
});
