// The subagents feature through the public API: launching an agent of the swarm in the foreground and the
// background, the swarm's limits (allowed, launchable, in all, at the same time, per swarm or per tree), the
// harness's depth, a forked context, the subagent's model, the tools kept from subagents, continuing a failed
// subagent, and stopping a caller with its subagents.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { call, calls, covers, fail, harness, hang, say, systemText, test, toolNames, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging"];

const SUBAGENTS = { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false };
const launch = (extra = {}) => call("subagent", { description: "fix the bug", prompt: "Fix the bug in a.txt.", agent: "coder", ...extra });

/** A tool call's arguments as text, whether the log holds them as text or as an object. */
const argumentsText = (args) => (typeof args === "string" ? args : JSON.stringify(args));

/** Whether an event is a tool result that refuses a launch for the limit at the same time. */
const parallelRefusal = (event) => event.event.type === "tool/result" && JSON.stringify(event.event.data).includes("subagent at a time");

/** The text of the last tool result in an agent's request at an index. */
const resultAt = (h, index, agentId = "lead") => toolResults(h.requests(agentId)[index]).at(-1)?.text ?? "";

/**
 * The header of a session's own log file, the first record of its compressed log under the engine's home.
 * @param {object} h
 * @param {string} session
 */
async function sessionHeader(h, session) {
  const sessions = join(h.home, "dsh", "sessions");
  for (const project of await readdir(sessions)) {
    const file = join(sessions, project, session, "session.v4.jsonl.zstd");
    const bytes = await readFile(file).catch(() => null);
    if (!bytes) continue;
    const first = JSON.parse(zstdDecompressSync(bytes).toString("utf8").split("\n")[0]);
    return first.header ?? first.data ?? first;
  }
  throw new Error(`No log file of ${session}.`);
}

test("a foreground launch returns the subagent's answer wrapped as a task, and the subagent starts fresh on its own agent", async (t) => {
  covers(
    t,
    "tool.subagent:valid",
    "subagents.subagentResult:foreground",
    "subagents.childContext:fresh",
    "subagents.childModelChoice:agent",
    "subagents.subagentModel:empty",
    "subagents#description-lists-agents",
    "subagents#child-session-header",
  );
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder", prompt: "You are the coder.", toolDescription: "Fixes bugs." }, { id: "writer" }],
    swarm: { subagents: { ...SUBAGENTS, agentIds: ["coder", "writer"] } },
    script: { lead: [launch(), say("All done.")], coder: [say("Fixed it.")] },
  });
  const answer = await h.send("The secret word is teapot. Get the bug fixed.");
  assert.equal(answer.text, "All done.");
  const [first] = h.requests();
  const tool = first.body.tools.find((item) => item.function.name === "subagent");
  assert.match(tool.function.description, /Available agent types and the tools they have access to:\n- coder: Fixes bugs\.\n- writer: Writer$/);
  assert.deepEqual(Object.keys(tool.function.parameters.properties).sort(), ["agent", "description", "name", "prompt", "task_id"]);
  assert.equal(resultAt(h, 1), '<task id="coder-1" state="completed">\n<task_result>\nFixed it.\n</task_result>\n</task>');
  const [child] = h.requests("coder");
  assert.match(systemText(child), /You are the coder\./);
  assert.match(JSON.stringify(child.body.messages), /Fix the bug in a\.txt\./);
  assert.doesNotMatch(JSON.stringify(child.body.messages), /teapot/);
  assert.equal(h.requests().length, 2);
  const started = h.eventsOf("agent").find((event) => event.agentId === "coder" && event.change === "started");
  assert.equal(started.parent, h.node.session);
  const header = await sessionHeader(h, started.session);
  assert.equal(header.parentSession, h.node.session);
  assert.equal(header.origin, "subagent");
  assert.equal(header.delegationDepth, 1);
});

test("when the swarm does not allow subagents, the launch tool is not offered and a note says why", async (t) => {
  covers(t, "subagents#disabled-hides-launch");
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["subagent", "list_agents"] }, { id: "coder" }], script: [say("Alone.")] });
  await h.send("Go.");
  assert.deepEqual(toolNames(h.requests()[0]), ["list_agents"]);
  assert.ok(h.node.notes.includes("The tool subagent is not offered to Lead: its swarm does not let agents launch subagents."), h.node.notes.join("\n"));
});

test("launching an agent the swarm does not list is refused, and no session starts", async (t) => {
  covers(t, "subagents#not-launchable-refused", "tool.subagent:refused");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }, { id: "spy" }],
    swarm: { subagents: SUBAGENTS },
    script: { lead: [launch({ agent: "spy" }), say("Refused.")], spy: [say("In.")] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 1), /This swarm does not let that agent be launched as a subagent\./);
  assert.equal(h.requests("spy").length, 0);
  assert.equal((await h.node.agents()).length, 1);
});

test("a call without the task's prompt is refused by the tool's schema", async (t) => {
  covers(t, "tool.subagent:invalid-arguments");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    script: { lead: [call("subagent", { description: "x", agent: "coder" }), say("Oops.")] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 1), /prompt/);
  assert.equal(h.requests("coder").length, 0);
});

test("at depth 1, a subagent is not offered the launch tool, and its call to it is refused", async (t) => {
  covers(t, "subagents#depth-limit", "subagents.maxDepth:typical");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["subagent"] }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { maxDepth: 1 } },
    script: { lead: [launch(), say("Done.")], coder: [launch({ description: "again" }), say("Could not.")] },
  });
  await h.send("Go.");
  const [first, second] = h.requests("coder");
  assert.ok(!toolNames(first).includes("subagent"));
  assert.match(toolResults(second).at(-1).text, /subagent/i);
  assert.equal(h.requests("coder").length, 2);
});

test("at depth 0, no agent is offered the launch tool", async (t) => {
  covers(t, "subagents.maxDepth:min", "preset:unsloth");
  const h = await harness(t, { features: FEATURES, preset: "unsloth", agents: [{ tools: ["subagent", "list_agents"] }, { id: "coder" }], swarm: { subagents: SUBAGENTS }, script: [say("Alone.")] });
  await h.send("Go.");
  assert.deepEqual(toolNames(h.requests()[0]), ["list_agents"]);
  assert.ok(h.node.notes.includes("The tool subagent is not offered to Lead: the harness's delegation depth is 0."), h.node.notes.join("\n"));
});

test("at depth 8, a subagent launches a subagent of its own", async (t) => {
  covers(t, "subagents.maxDepth:max");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["subagent"] }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 2 } },
    options: { subagents: { maxDepth: 8 } },
    script: { lead: [launch(), say("Done.")], coder: [launch({ description: "deeper" }), say("Inner done."), say("Outer done.")] },
  });
  await h.send("Go.");
  assert.ok(toolNames(h.requests("coder")[0]).includes("subagent"));
  assert.match(resultAt(h, 1), /<task id="coder-1" state="completed">\n<task_result>\nOuter done\./);
  assert.match(toolResults(h.requests("coder")[2]).at(-1).text, /<task id="coder-2" state="completed">\n<task_result>\nInner done\./);
});

test("a launch past the swarm's limit in all is refused, though the earlier subagents finished", async (t) => {
  covers(t, "subagents#serial-limit");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, serial: 2 } },
    script: { lead: [launch(), launch(), launch(), say("Done.")], coder: [say("One."), say("Two."), say("Three.")] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 1), /state="completed"/);
  assert.match(resultAt(h, 2), /state="completed"/);
  assert.match(resultAt(h, 3), /This swarm has launched its 2 subagents; it launches no more\./);
  assert.equal(h.requests("coder").length, 2);
});

test("a branch counts only the subagents launched after its fork", async (t) => {
  covers(t, "subagents#fork-counts-own-launches");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, serial: 1 } },
    script: {
      lead: [launch(), say("Done."), launch(), say("Done in the branch."), launch(), launch(), say("Done in the second branch.")],
      coder: [say("One."), say("Two."), say("Three.")],
    },
  });
  const saved = (await h.send("Go.")).session;
  await h.node.close();
  // The saved conversation launched its one subagent; its branch counts from none.
  const first = await h.open({ session: saved, fork: true });
  t.after(() => first.close());
  await first.send({ text: "Go on." });
  assert.match(resultAt(h, 3), /<task id="coder-2" state="completed">[\s\S]*Two\./);
  await first.close();
  // A branch of the branch counts from its own fork too, and its own launches against the limit.
  const second = await h.open({ session: first.session, fork: true });
  t.after(() => second.close());
  await second.send({ text: "Go on again." });
  assert.match(resultAt(h, 5), /<task id="coder-3" state="completed">[\s\S]*Three\./);
  assert.match(resultAt(h, 6), /This swarm has launched its 1 subagent; it launches no more\./);
  assert.equal(h.requests("coder").length, 3);
});

test("a launch past the swarm's limit at the same time is refused while the other runs, and admitted after", async (t) => {
  covers(t, "subagents#parallel-limit", "subagents.parallelScope:swarm");
  // The first subagent answers only once the second launch of the batch has started, so it runs while that launch
  // is admitted or refused. (The batch logs its results in call order, so the refusal itself is logged only after.)
  const secondLaunch = (event) => event.event.type === "tool/call" && event.event.data.name === "subagent" && /"description":\s*"b"/.test(argumentsText(event.event.data.arguments));
  let h;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 1 } },
    script: {
      lead: [calls([{ name: "subagent", args: { description: "a", prompt: "A.", agent: "coder" } }, { name: "subagent", args: { description: "b", prompt: "B.", agent: "coder" } }]), launch(), say("Done.")],
      coder: [say("First.", { until: () => h.seen("session", secondLaunch) }), say("Third.")],
    },
  });
  await h.send("Go.");
  const results = toolResults(h.requests()[1]).map((item) => item.text);
  assert.equal(results.filter((text) => /state="completed"/.test(text)).length, 1, results.join("\n"));
  assert.equal(results.filter((text) => /This swarm runs 1 subagent at a time\./.test(text)).length, 1, results.join("\n"));
  assert.match(resultAt(h, 2), /state="completed"[\s\S]*Third\./);
});

test("two swarms with a limit of one at a time each run one subagent at the same time", async (t) => {
  covers(t, "subagents#parallel-per-swarm");
  // The first subagent answers only once the second has started, so both run at the same time.
  let h;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "scout", tools: ["subagent"] }, { id: "coder" }],
    swarms: [
      { id: "home", name: "Home", agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "coder", startOnLaunch: false }], subagents: SUBAGENTS },
      { id: "away", name: "Away", agents: [{ agentId: "scout", startOnLaunch: true }, { agentId: "coder", startOnLaunch: false }], subagents: SUBAGENTS },
    ],
    script: { lead: [launch(), say("Lead done.")], scout: [launch(), say("Scout done.")], coder: [say("Slow.", { until: () => h.requested(2, "coder") }), say("Slow too.")] },
  });
  await h.send("Go.");
  await h.requested(2, "scout");
  assert.match(resultAt(h, 1), /state="completed"/);
  assert.match(resultAt(h, 1, "scout"), /state="completed"/);
});

test("with the limit per tree, two root agents of one swarm each run one subagent at once; per swarm, one waits", async (t) => {
  covers(t, "subagents.parallelScope:tree");
  // Per tree, the first subagent answers only once the second has started, so both run at once; per swarm, only
  // once the other launch has been refused.
  let h;
  const held = (scope) => (scope === "tree" ? () => h.requested(2, "coder") : () => h.seen("session", parallelRefusal));
  const spec = (scope) => ({
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "critic", tools: ["subagent"] }, { id: "coder" }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }, { agentId: "coder", startOnLaunch: false }], subagents: SUBAGENTS },
    options: { subagents: { parallelScope: scope }, "agent-definition": { startAgents: "all-marked" } },
    script: { lead: [launch(), say("Lead done.")], critic: [launch({ description: "check" }), say("Critic done.")], coder: [say("Slow.", { until: held(scope) }), say("Slow too.")] },
  });
  const tree = (h = await harness(t, spec("tree")));
  await tree.send("Go.");
  await tree.requested(2, "critic");
  assert.match(resultAt(tree, 1), /state="completed"/);
  assert.match(resultAt(tree, 1, "critic"), /state="completed"/);
  const swarm = (h = await harness(t, spec("swarm")));
  await swarm.send("Go.");
  await swarm.requested(2, "critic");
  const both = [resultAt(swarm, 1), resultAt(swarm, 1, "critic")];
  assert.equal(both.filter((text) => /This swarm runs 1 subagent at a time\./.test(text)).length, 1, both.join("\n"));
});

test("a failed subagent is reported with a resume hint, and the launch tool with its task_id continues the same session", async (t) => {
  covers(t, "subagents#error-resume", "tool.subagent:resume", "subagents.resumeChild:on");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    script: { lead: [launch(), call("subagent", { description: "retry", prompt: "Try again.", agent: "coder", task_id: "coder-1" }), say("Done.")], coder: [fail(400), say("Recovered.")] },
  });
  await h.send("Go.");
  const failed = resultAt(h, 1);
  assert.match(failed, /^<task id="coder-1" state="error">\n<task_error>/);
  assert.match(failed, /call the subagent tool again with task_id="coder-1"/);
  assert.match(resultAt(h, 2), /^<task id="coder-1" state="completed">\n<task_result>\nRecovered\./);
  const last = h.requests("coder").at(-1);
  assert.match(JSON.stringify(last.body.messages), /Fix the bug in a\.txt\./);
  assert.match(JSON.stringify(last.body.messages), /Try again\./);
  assert.equal(h.eventsOf("agent").filter((event) => event.agentId === "coder" && event.change === "started").length, 2);
  assert.equal(new Set(h.eventsOf("agent").filter((event) => event.agentId === "coder").map((event) => event.session)).size, 1);
});

test("continuing a subagent needs only task_id and prompt, and continues the subagent named", async (t) => {
  covers(t, "subagents#continue-with-prompt-only");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    script: {
      lead: [launch(), launch({ description: "second bug", prompt: "Fix the bug in b.txt." }), call("subagent", { agent: "coder", task_id: "coder-1", prompt: "Go on with the same step." }), say("Done.")],
      coder: [say("Fixed a."), say("Fixed b."), say("Went on.")],
    },
  });
  await h.send("Go.");
  assert.equal(resultAt(h, 3), '<task id="coder-1" state="completed">\n<task_result>\nWent on.\n</task_result>\n</task>');
  const last = h.requests("coder").at(-1);
  assert.match(JSON.stringify(last.body.messages), /Fix the bug in a\.txt\..*Go on with the same step\./);
  assert.doesNotMatch(JSON.stringify(last.body.messages), /b\.txt/);
  assert.equal(new Set(h.eventsOf("agent").filter((event) => event.agentId === "coder").map((event) => event.session)).size, 2);
});

test("a launch without description, or with a blank one, runs, and its label is the first words of its prompt", async (t) => {
  covers(t, "subagents#label-from-prompt");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent", "list_agents"] }, { id: "coder" }, { id: "writer" }],
    swarm: { subagents: { ...SUBAGENTS, agentIds: ["coder", "writer"] } },
    script: {
      lead: [
        call("subagent", { prompt: "\n  Fix the bug   in a.txt.\nThen run the tests.", agent: "coder" }),
        call("subagent", { description: " ", prompt: "Write the notes.", agent: "writer" }),
        call("list_agents", {}),
        say("Done."),
      ],
      coder: [say("Fixed it.")],
      writer: [say("Wrote them.")],
    },
  });
  await h.send("Go.");
  assert.equal(resultAt(h, 1), '<task id="coder-1" state="completed">\n<task_result>\nFixed it.\n</task_result>\n</task>');
  assert.equal(resultAt(h, 2), '<task id="writer-1" state="completed">\n<task_result>\nWrote them.\n</task_result>\n</task>');
  const list = resultAt(h, 3);
  assert.match(list, /coder-1: Coder, [a-z]+, launched by lead\n  task: Fix the bug in a\.txt\.\n/);
  assert.match(list, /writer-1: Writer, [a-z]+, launched by lead\n  task: Write the notes\.\n/);
});

test("a copy launched without description runs, and its label is the first words of its prompt", async (t) => {
  covers(t, "subagents#label-from-prompt");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent_fork", "list_agents"] }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { childContext: "model-chooses" } },
    script: { lead: [call("subagent_fork", { prompt: "Check the side task." }), say("Fork answer."), call("list_agents", {}), say("Done.")] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 2), /^<task id="lead-1" state="completed">\n<task_result>\nFork answer\./);
  assert.match(resultAt(h, 3), /lead-1: Lead, [a-z]+, launched by lead\n  task: Check the side task\./);
});

test("a launch without agent goes to the one agent the caller may launch", async (t) => {
  covers(t, "subagents#agent-left-out");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }, { id: "writer" }],
    swarm: { subagents: SUBAGENTS },
    script: { lead: [call("subagent", { prompt: "Fix the bug in a.txt.", agent: "" }), say("Done.")], coder: [say("Fixed it.")], writer: [say("In.")] },
  });
  await h.send("Go.");
  assert.equal(resultAt(h, 1), '<task id="coder-1" state="completed">\n<task_result>\nFixed it.\n</task_result>\n</task>');
  assert.equal(h.requests("writer").length, 0);
});

test("a launch without agent, where several may be launched, is refused with their names, and no session starts", async (t) => {
  covers(t, "subagents#agent-left-out");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }, { id: "writer" }],
    swarm: { subagents: { ...SUBAGENTS, agentIds: ["coder", "writer"] } },
    script: { lead: [call("subagent", { description: "fix the bug", prompt: "Fix it." }), say("Refused.")], coder: [say("In.")], writer: [say("In.")] },
  });
  await h.send("Go.");
  assert.equal(
    resultAt(h, 1),
    "Error: A launch needs the agent: one of coder, writer. To continue a subagent you launched, give its name as task_id with the prompt; nothing else is needed.",
  );
  assert.equal(h.requests("coder").length + h.requests("writer").length, 0);
  assert.equal((await h.node.agents()).length, 1);
});

test("an empty task_id, name, or model is read as left out: the call launches a new subagent on its agent's model", async (t) => {
  covers(t, "subagents#empty-optional-is-absent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }, { id: "helper" }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { childModelChoice: "caller-may-pick" } },
    script: { lead: [launch({ task_id: "", name: "", model: "" }), launch({ task_id: "  ", name: " " }), say("Done.")], coder: [say("First."), say("Second.")] },
  });
  await h.send("Go.");
  assert.equal(resultAt(h, 1), '<task id="coder-1" state="completed">\n<task_result>\nFirst.\n</task_result>\n</task>');
  assert.equal(resultAt(h, 2), '<task id="coder-2" state="completed">\n<task_result>\nSecond.\n</task_result>\n</task>');
  assert.equal(h.requests("coder").length, 2);
});

test("a task_id that names no subagent the caller launched is refused, and nothing is launched", async (t) => {
  covers(t, "subagents#unknown-task-refused");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    script: { lead: [call("subagent", { prompt: "Go on.", task_id: "none" }), say("Refused.")], coder: [say("In.")] },
  });
  await h.send("Go.");
  assert.equal(resultAt(h, 1), "Error: No subagent you launched is named none. Call list_agents for the names, or omit task_id to launch a new one.");
  assert.equal(h.requests("coder").length, 0);
});

test("an empty name for a copy is read as left out", async (t) => {
  covers(t, "subagents#empty-optional-is-absent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent_fork"] }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { childContext: "model-chooses" } },
    script: { lead: [call("subagent_fork", { description: "side", prompt: "Side task.", name: "" }), say("Fork answer."), say("Done.")] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 2), /^<task id="lead-1" state="completed">\n<task_result>\nFork answer\./);
});

test("without resumeChild, the launch tool takes no task_id", async (t) => {
  covers(t, "subagents.resumeChild:off");
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["subagent"] }, { id: "coder" }], swarm: { subagents: SUBAGENTS }, options: { subagents: { resumeChild: false } }, script: [say("Ok.")] });
  await h.send("Go.");
  const tool = h.requests()[0].body.tools.find((item) => item.function.name === "subagent");
  assert.equal("task_id" in tool.function.parameters.properties, false);
});

test("launching an agent without a model is refused with a reason, and no session starts", async (t) => {
  covers(t, "subagents#no-model-refused");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder", models: [] }],
    swarm: { subagents: SUBAGENTS },
    script: { lead: [launch(), say("Refused.")] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 1), /Coder has no model, so it cannot be launched\./);
  assert.equal((await h.node.agents()).length, 1);
});

test("the harness's subagent model runs an agent that has none", async (t) => {
  covers(t, "subagents.subagentModel:set");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder", models: [] }, { id: "spare" }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { subagentModel: "scripted/spare" } },
    script: { lead: [launch(), say("Done.")], spare: [say("Spare did it.")] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 1), /Spare did it\./);
});

test("stopping a caller stops the subagent it is running", async (t) => {
  covers(t, "subagents#cancel-cascades");
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["subagent"] }, { id: "coder" }], swarm: { subagents: SUBAGENTS }, script: { lead: [launch()], coder: [hang()] } });
  const answered = h.send("Go.");
  await h.requested(1, "coder");
  const coder = (await h.node.agents()).find((agent) => agent.agentId === "coder");
  assert.equal(await h.node.stop("lead"), true);
  const answer = await answered;
  assert.equal(answer.stopped, true);
  const ended = h.sessionEvents(coder.session).find((event) => event.type === "turn/end");
  assert.equal(ended.data.reason.kind, "aborted");
});

test("under fork, a subagent is a copy of the caller that sees its finished turns", async (t) => {
  covers(t, "subagents.childContext:fork");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, agentIds: ["coder"] } },
    options: { subagents: { childContext: "fork" } },
    script: { lead: [say("Noted."), launch({ prompt: "Say the secret word." }), say("Forked: teapot."), say("Done.")] },
  });
  await h.send("The secret word is teapot.");
  await h.send("Fork yourself.");
  const forked = h.requests()[2];
  assert.match(JSON.stringify(forked.body.messages), /The secret word is teapot\./);
  assert.match(JSON.stringify(forked.body.messages), /Say the secret word\./);
  assert.match(resultAt(h, 3), /<task id="lead-1" state="completed">\n<task_result>\nForked: teapot\./);
  assert.equal(h.requests("coder").length, 0);
});

test("when the caller chooses, subagent starts fresh and subagent_fork forks", async (t) => {
  covers(t, "subagents.childContext:model-chooses", "tool.subagent_fork:valid", "preset:kilo");
  const h = await harness(t, {
    features: FEATURES,
    preset: "kilo",
    agents: [{ tools: ["subagent", "subagent_fork"] }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { childContext: "model-chooses", childModelChoice: "agent" } },
    script: { lead: [call("subagent_fork", { description: "side", prompt: "Side task." }), say("Fork answer."), say("Done.")] },
  });
  await h.send("Go.");
  assert.deepEqual(toolNames(h.requests()[0]).sort(), ["subagent", "subagent_fork"]);
  assert.match(resultAt(h, 2), /<task id="lead-1" state="completed">\n<task_result>\nFork answer\./);
});

test("a fork past the swarm's limit in all is refused", async (t) => {
  covers(t, "tool.subagent_fork:refused");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent_fork"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, serial: 1 } },
    options: { subagents: { childContext: "model-chooses" } },
    script: { lead: [call("subagent_fork", { description: "a", prompt: "A." }), say("Fork."), call("subagent_fork", { description: "b", prompt: "B." }), say("Done.")] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 3), /This swarm has launched its 1 subagent; it launches no more\./);
});

test("in the background, the launch returns at once and the answer arrives later as a message that wakes the caller", async (t) => {
  covers(t, "subagents.subagentResult:background", "tool.subagent:background");
  // The subagent answers only once its caller's turn has taken its second request, after the launch returned.
  let h;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { subagentResult: "background" } },
    script: { lead: [launch(), say("Launched."), say("Got the answer.")], coder: [say("Background answer.", { until: () => h.requested(2) })] },
  });
  const answer = await h.send("Go.");
  assert.equal(answer.text, "Launched.");
  assert.match(resultAt(h, 1), /^<task id="coder-1" state="running">\nThe task is working in the background\./);
  await h.requested(3);
  assert.match(JSON.stringify(h.requests()[2].body.messages), /Background answer\./);
});

test("when the caller chooses, the launch tool takes a background parameter and waits by default", async (t) => {
  covers(t, "subagents.subagentResult:model-chooses");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { subagentResult: "model-chooses" } },
    script: { lead: [launch({ background: false }), say("Done.")], coder: [say("Waited for.")] },
  });
  await h.send("Go.");
  const tool = h.requests()[0].body.tools.find((item) => item.function.name === "subagent");
  assert.ok("background" in tool.function.parameters.properties);
  assert.match(resultAt(h, 1), /state="completed"[\s\S]*Waited for\./);
});

test("when the caller may pick, list_subagent_models lists the models, an unknown one gets the closest, and a picked one runs", async (t) => {
  covers(t, "subagents.childModelChoice:caller-may-pick", "tool.list_subagent_models:valid", "tool.list_subagent_models:unknown-model");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent", "list_subagent_models"] }, { id: "coder" }, { id: "helper" }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { childModelChoice: "caller-may-pick" } },
    script: { lead: [call("list_subagent_models", {}), launch({ model: "helpr" }), launch({ model: "helper" }), say("Done.")], helper: [say("Helper model here.")] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 1), /^lead: lead \(lw-scripted\)\ncoder: coder \(lw-scripted\)\nhelper: helper \(lw-scripted\)$/);
  assert.match(resultAt(h, 2), /helpr is not a model you can choose\. The closest are: helper/);
  assert.match(resultAt(h, 3), /Helper model here\./);
  assert.equal(h.requests("coder").length, 0);
});

test("the tools kept from subagents are hidden from a launched agent; with none kept, it has them", async (t) => {
  covers(t, "subagents.childDeniedTools:one", "subagents.childDeniedTools:many", "subagents.childDeniedTools:empty");
  const run = async (denied) => {
    const h = await harness(t, {
      features: FEATURES,
      agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["ask_user_question", "read", "list_agents"] }],
      swarm: { subagents: SUBAGENTS },
      client: { questions: true },
      options: { subagents: { childDeniedTools: denied } },
      script: { lead: [launch(), say("Done.")], coder: [say("Ok.")] },
    });
    await h.send("Go.");
    return toolNames(h.requests("coder")[0]).sort();
  };
  assert.deepEqual(await run(["ask_user_question"]), ["list_agents", "read"]);
  assert.deepEqual(await run(["ask_user_question", "read"]), ["list_agents"]);
  assert.deepEqual(await run([]), ["ask_user_question", "list_agents", "read"]);
});

test("a subagent launched with an output schema answers through structured_output, and the caller reads the value", async (t) => {
  covers(t, "tool.structured_output:valid");
  const schema = { type: "object", properties: { verdict: { type: "string" } }, required: ["verdict"], additionalProperties: false };
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["structured_output"] }],
    swarm: { subagents: SUBAGENTS },
    script: { lead: [launch({ output_schema: schema }), say("Done.")], coder: [call("structured_output", { verdict: "fixed" })] },
  });
  await h.send("Go.");
  assert.ok(toolNames(h.requests("coder")[0]).includes("structured_output"));
  assert.match(resultAt(h, 1), /state="completed"[\s\S]*"verdict":"fixed"/);
});
