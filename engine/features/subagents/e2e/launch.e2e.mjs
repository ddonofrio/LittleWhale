// The subagents feature through the public API: launching an agent of the swarm in the foreground and the
// background, the swarm's limits (allowed, launchable, in all, at the same time, per swarm, per tree, or per caller, and the
// launches that wait their turn for a place), the harness's depth, a forked context, the subagent's model, the tools
// kept from subagents, continuing a failed subagent, and stopping a caller with its subagents.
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

/** The feature events of launches waiting for a place, with one change (`waiting`, `started`, `cancelled`). */
const waitingEvents = (h, change) => h.eventsOf("feature").filter((event) => event.name === "subagent-waiting" && event.data.change === change);

/** Whether a feature event says a launch, by name when given, waits for a place. */
const queued = (name) => (event) => event.name === "subagent-waiting" && event.data.change === "waiting" && (name === undefined || event.data.name === name);

/** Whether a launch's tool result is an error. */
const failed = (text) => text.startsWith("Error:");

/** The sessions of the coder subagents, in the order they started. */
const coderSessions = (h) => h.eventsOf("agent").filter((event) => event.agentId === "coder" && event.change === "started").map((event) => event.session);

/** The index in the harness's events of a session's first log entry, and of its first turn's end. */
const firstEntryOf = (h, session) => h.events.findIndex((event) => event.type === "session" && event.session === session);
const firstTurnEndOf = (h, session) => h.events.findIndex((event) => event.type === "session" && event.session === session && event.event.type === "turn/end");

/** A launch of the coder as one call of a batch, labelled and prompted by a letter. */
const batched = (letter) => ({ name: "subagent", args: { description: letter, prompt: `${letter.toUpperCase()}.`, agent: "coder" } });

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
    "subagents#agent-shown-required",
    "subagents#agent-shown-closed",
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
  assert.deepEqual(tool.function.parameters.required, ["prompt", "agent"]);
  assert.deepEqual(tool.function.parameters.properties.agent.enum, ["coder", "writer"]);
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
  assert.match(resultAt(h, 1), /^Error: You cannot launch spy\. You can launch: coder\.$/);
  assert.equal(h.requests("spy").length, 0);
  assert.equal((await h.node.agents()).length, 1);
});

test("a launch that names an agent by its id, which the declaration does not list, goes to that agent", async (t) => {
  covers(t, "subagents#agent-shown-closed");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "c1", name: "Coder" }],
    swarm: { subagents: { ...SUBAGENTS, agentIds: ["c1"] } },
    script: { lead: [launch({ agent: "c1" }), say("Done.")], c1: [say("Fixed it.")] },
  });
  await h.send("Go.");
  assert.deepEqual(h.requests()[0].body.tools.find((tool) => tool.function.name === "subagent").function.parameters.properties.agent.enum, ["coder"]);
  assert.match(resultAt(h, 1), /^<task id="coder-1" state="completed">[\s\S]*Fixed it\./);
});

test("an agent launches only the agents its own definition names: the others are not listed to it, and a launch of one is refused", async (t) => {
  covers(t, "subagents#launches-per-agent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["subagent"], launches: ["scout"] }, { id: "scout" }, { id: "critic", tools: ["subagent"], launches: [] }],
    swarm: { subagents: { ...SUBAGENTS, agentIds: ["coder", "scout", "critic"], parallel: 2, serial: null } },
    options: { subagents: { maxDepth: 2 } },
    script: {
      lead: [launch(), launch({ agent: "critic" }), say("Done.")],
      coder: [launch({ agent: "critic" }), launch({ agent: "scout" }), say("Fixed.")],
      scout: [say("Found.")],
      critic: [say("Fine.")],
    },
  });
  await h.send("Go.");
  const listed = (request) => [...request.body.tools.find((tool) => tool.function.name === "subagent").function.description.matchAll(/^- ([a-z]+): /gm)].map((match) => match[1]);
  assert.deepEqual(listed(h.requests()[0]), ["coder", "scout", "critic"], "the lead's definition names none: any of the swarm's");
  assert.deepEqual(listed(h.requests("coder")[0]), ["scout"]);
  assert.equal(resultAt(h, 1, "coder"), "Error: You cannot launch critic. You can launch: scout.");
  assert.match(resultAt(h, 2, "coder"), /^<task id="scout-1" state="completed">[\s\S]*Found\./);
  assert.ok(!toolNames(h.requests("critic")[0]).includes("subagent"), "one that may launch nobody has no launch tool");
  assert.ok(h.node.notes.includes("The tool subagent is not offered to Critic: it may launch none of the agents its swarm lets be launched."), h.node.notes.join("\n"));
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

test("a swarm with no limit in all launches past the most a number allows, one fresh subagent after another", async (t) => {
  covers(t, "subagents#no-serial-limit");
  const launches = 105;
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, serial: null } },
    script: { lead: [...Array.from({ length: launches }, () => launch()), say("Done.")], coder: Array.from({ length: launches }, (_, index) => say(`Answer ${index + 1}.`)) },
  });
  const answer = await h.send("Go.");
  assert.equal(answer.text, "Done.");
  assert.equal(coderSessions(h).length, launches);
  assert.match(resultAt(h, launches), /<task id="coder-105" state="completed">\n<task_result>\nAnswer 105\./);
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

test("two launches in one step with one place: both answers come back, the second starts only after the first ends, and no call fails", async (t) => {
  covers(t, "subagents#parallel-limit-waits", "subagents.parallelScope:swarm");
  // The first subagent answers only once the second launch waits for its place; at that moment one coder has run.
  let h;
  let coderRequestsWhileWaiting = null;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 1 } },
    script: {
      lead: [calls([batched("a"), batched("b")]), say("Done.")],
      coder: [
        say("First.", {
          until: async () => {
            await h.seen("feature", queued("coder-2"));
            coderRequestsWhileWaiting = h.requests("coder").length;
          },
        }),
        say("Second."),
      ],
    },
  });
  const answer = await h.send("Go.");
  assert.equal(answer.text, "Done.");
  const results = toolResults(h.requests()[1]).map((item) => item.text);
  assert.deepEqual(results, [
    '<task id="coder-1" state="completed">\n<task_result>\nFirst.\n</task_result>\n</task>',
    '<task id="coder-2" state="completed">\n<task_result>\nSecond.\n</task_result>\n</task>',
  ]);
  assert.equal(results.filter(failed).length, 0);
  assert.equal(coderRequestsWhileWaiting, 1);
  const [first, second] = coderSessions(h);
  assert.ok(firstTurnEndOf(h, first) >= 0 && firstTurnEndOf(h, first) < firstEntryOf(h, second), "the second subagent started only after the first one's turn ended");
  assert.deepEqual(
    h.eventsOf("feature").filter((event) => event.name === "subagent-waiting").map((event) => [event.data.name, event.data.change, event.data.label, event.data.session]),
    [
      ["coder-2", "waiting", "b", h.node.session],
      ["coder-2", "started", "b", h.node.session],
    ],
  );
});

test("three launches in one step with two places: two run, the third waits, and all three answers come back", async (t) => {
  covers(t, "subagents#parallel-limit-waits");
  let h;
  let coderRequestsWhileWaiting = null;
  // Both running subagents answer only once the third launch waits and both have been asked; no place is free yet,
  // so at that moment exactly two coders have run.
  const holdUntilQueued = async () => {
    await h.seen("feature", queued("coder-3"));
    await h.requested(2, "coder");
    coderRequestsWhileWaiting ??= h.requests("coder").length;
  };
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 2 } },
    script: {
      lead: [calls([batched("a"), batched("b"), batched("c")]), say("Done.")],
      coder: [say("One.", { until: holdUntilQueued }), say("Two.", { until: holdUntilQueued }), say("Three.")],
    },
  });
  await h.send("Go.");
  const results = toolResults(h.requests()[1]).map((item) => item.text);
  assert.equal(results.filter((text) => /state="completed"/.test(text)).length, 3, results.join("\n"));
  assert.equal(results.filter(failed).length, 0);
  assert.match(results[2], /^<task id="coder-3" state="completed">/);
  assert.equal(coderRequestsWhileWaiting, 2);
  assert.deepEqual(waitingEvents(h, "waiting").map((event) => event.data.name), ["coder-3"]);
  const [first, second, third] = coderSessions(h);
  const firstEnd = Math.min(...[first, second].map((session) => firstTurnEndOf(h, session)).filter((index) => index >= 0));
  assert.ok(firstEnd < firstEntryOf(h, third), "the third subagent started only after one of the first two ended");
});

test("a launch that waits for its place is cancelled when its caller's turn is stopped, and leaves nothing running", async (t) => {
  covers(t, "subagents#waiting-cancelled");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 1 } },
    script: { lead: [calls([batched("a"), batched("b")])], coder: [hang(), say("Never.")] },
  });
  const answered = h.send("Go.");
  await h.seen("feature", queued("coder-2"));
  await h.requested(1, "coder");
  assert.equal(await h.node.stop("lead"), true);
  const answer = await answered;
  assert.equal(answer.stopped, true);
  await h.seen("feature", (event) => event.name === "subagent-waiting" && event.data.change === "cancelled" && event.data.name === "coder-2");
  assert.equal(waitingEvents(h, "started").length, 0);
  assert.equal(coderSessions(h).length, 1);
  assert.equal(h.requests("coder").length, 1);
  const [coder] = coderSessions(h);
  await h.seen("session", (event) => event.session === coder && event.event.type === "turn/end");
  assert.ok((await h.node.agents()).every((agent) => agent.agentId !== "coder" || agent.status !== "running"));
});

test("a launch past the swarm's limit in all is refused at once while another launch waits, and is never held", async (t) => {
  covers(t, "subagents#serial-limit");
  let h;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 1, serial: 2 } },
    script: {
      lead: [calls([batched("a"), batched("b"), batched("c")]), say("Done.")],
      coder: [say("First.", { until: () => h.seen("feature", queued("coder-2")) }), say("Second.")],
    },
  });
  await h.send("Go.");
  const results = toolResults(h.requests()[1]).map((item) => item.text);
  assert.match(results[0], /state="completed"[\s\S]*First\./);
  assert.match(results[1], /state="completed"[\s\S]*Second\./);
  assert.equal(results[2], "Error: This swarm has launched its 2 subagents; it launches no more. Finish the work with the agents that exist.");
  assert.deepEqual(waitingEvents(h, "waiting").map((event) => event.data.name), ["coder-2"]);
  assert.equal(h.requests("coder").length, 2);
});

test("a continuation of a finished subagent waits for its place as a launch does", async (t) => {
  covers(t, "subagents#continuation-waits");
  let h;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 1 } },
    script: {
      lead: [launch(), calls([batched("b"), { name: "subagent", args: { task_id: "coder-1", prompt: "Go on with a.txt." } }]), say("Done.")],
      coder: [say("Fixed a."), say("Fixed b.", { until: () => h.seen("feature", queued("coder-1")) }), say("Went on.")],
    },
  });
  await h.send("Go.");
  const results = toolResults(h.requests()[2]).map((item) => item.text).slice(-2);
  assert.deepEqual(results, [
    '<task id="coder-2" state="completed">\n<task_result>\nFixed b.\n</task_result>\n</task>',
    '<task id="coder-1" state="completed">\n<task_result>\nWent on.\n</task_result>\n</task>',
  ]);
  assert.deepEqual(waitingEvents(h, "started").map((event) => event.data.name), ["coder-1"]);
  const last = h.requests("coder").at(-1);
  assert.match(JSON.stringify(last.body.messages), /Fix the bug in a\.txt\..*Go on with a\.txt\./);
});

test("a launch whose wait could never end, its caller holding the one place, is refused with a reason", async (t) => {
  covers(t, "subagents#waits-on-itself");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["subagent"] }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 1 } },
    options: { subagents: { maxDepth: 2 } },
    script: { lead: [launch(), say("Done.")], coder: [launch({ description: "deeper" }), say("Did it myself.")] },
  });
  await h.send("Go.");
  assert.equal(
    toolResults(h.requests("coder")[1]).at(-1).text,
    "Error: This swarm runs 1 subagent at a time, and its one place is held by you or by an agent that is itself waiting, so this subagent could not start now. Launch it again once a subagent you wait for has answered, or stop one you launched.",
  );
  assert.match(resultAt(h, 1), /state="completed"[\s\S]*Did it myself\./);
  assert.equal(waitingEvents(h, "waiting").length, 0);
});

test("in the background, a launch into a full swarm returns at once saying it waits, list_agents shows it waiting, and its answer arrives later", async (t) => {
  covers(t, "subagents#background-waiting", "subagents#waiting-listed");
  // The first subagent answers only once list_agents has been read, so the second still waits then.
  let h;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent", "list_agents"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 1 } },
    options: { subagents: { subagentResult: "background" } },
    script: {
      lead: [calls([batched("a"), batched("b")]), call("list_agents", {}), say("Launched."), say("Noted."), say("Noted."), say("Noted.")],
      coder: [say("First.", { until: () => h.requested(3) }), say("Second.")],
    },
  });
  const answer = await h.send("Go.");
  assert.equal(answer.text, "Launched.");
  const [running, waiting] = toolResults(h.requests()[1]).map((item) => item.text);
  assert.match(running, /^<task id="coder-1" state="running">\nThe task is working in the background\./);
  assert.equal(
    waiting,
    [
      '<task id="coder-2" state="waiting">',
      "Your swarm runs 1 subagent at a time, so the task waits for a free place and starts by itself when one finishes. You will be notified automatically when it finishes.",
      "DO NOT sleep, poll for progress, ask the task for status, or duplicate this task's work — avoid working with the same files or topics it is using.",
      "Work on non-overlapping tasks, or briefly tell the user what you launched and end your response.",
      "</task>",
    ].join("\n"),
  );
  assert.match(resultAt(h, 2), /coder-2: Coder, waiting for a free place, launched by lead\n  task: b/);
  await h.seen("session", (event) => event.session === h.node.session && JSON.stringify(event.event).includes("Second."));
  const [first, second] = coderSessions(h);
  assert.ok(firstTurnEndOf(h, first) < firstEntryOf(h, second), "the second subagent started only after the first one's turn ended");
});

test("interrupt_agent stops a launch that waits for its place before it starts", async (t) => {
  covers(t, "subagents#waiting-listed");
  let h;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent", "interrupt_agent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 1 } },
    options: { subagents: { subagentResult: "background" } },
    script: {
      lead: [calls([batched("a"), batched("b")]), call("interrupt_agent", { agent: "coder-2" }), say("Stopped."), say("Noted."), say("Noted.")],
      coder: [say("First.", { until: () => h.requested(3) }), say("Never.")],
    },
  });
  await h.send("Go.");
  assert.equal(resultAt(h, 2), "Stopped coder-2 before it started; nothing of it ran.");
  await h.seen("session", (event) => event.session === h.node.session && JSON.stringify(event.event).includes("First."));
  assert.equal(waitingEvents(h, "cancelled").length, 1);
  assert.equal(waitingEvents(h, "started").length, 0);
  assert.equal(h.requests("coder").length, 1);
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

test("send_message and wait_agent to a launch that waits for its place say it has not started", async (t) => {
  covers(t, "subagents#waiting-listed");
  let h;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent", "send_message", "wait_agent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 1 } },
    options: { subagents: { subagentResult: "background" } },
    script: {
      lead: [calls([batched("a"), batched("b")]), call("send_message", { agent: "coder-2", message: "Hurry." }), call("wait_agent", { agents: ["coder-2"] }), say("Ok."), say("Noted."), say("Noted.")],
      coder: [say("First.", { until: () => h.requested(4) }), say("Second.")],
    },
  });
  await h.send("Go.");
  assert.equal(resultAt(h, 2), "Error: coder-2 has not started yet: it waits for a free place and starts by itself.");
  assert.equal(resultAt(h, 3), "Error: coder-2 has not started yet: it waits for a free place and starts by itself.");
  await h.seen("session", (event) => event.session === h.node.session && JSON.stringify(event.event).includes("Second."));
});

/** Resolve after `ms` milliseconds: how long a scripted subagent takes, against a time limit of seconds. */
const takes = (ms) => () => new Promise((resolve) => setTimeout(resolve, ms));

/** The tool result of the lead's launch labelled `letter`, from its session log. */
function launchResultOf(h, letter) {
  const events = h.sessionEvents();
  const called = events.find((event) => event.type === "tool/call" && event.data.name === "subagent" && new RegExp(`"description":\\s*"${letter}"`).test(argumentsText(event.data.arguments)));
  return events.find((event) => event.type === "tool/result" && event.data?.message?.toolCallId === called?.data?.callId);
}

test("under a time limit on tool calls, a launch never times out: a subagent that works past it answers, and so does one that waited for its place first", async (t) => {
  covers(t, "tool-call-timeout#delegated-work-unlimited", "subagents#parallel-limit-waits");
  const h = await harness(t, {
    features: [...FEATURES, "tool-call-timeout"],
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 1 } },
    options: { "tool-call-timeout": { toolTimeout: 1 } },
    script: { lead: [calls([batched("a"), batched("b")]), say("Done.")], coder: [say("First.", { until: takes(2500) }), say("Second.", { until: takes(2500) })] },
  });
  await h.send("Go.");
  const results = toolResults(h.requests()[1]).map((item) => item.text);
  assert.deepEqual(results, [
    '<task id="coder-1" state="completed">\n<task_result>\nFirst.\n</task_result>\n</task>',
    '<task id="coder-2" state="completed">\n<task_result>\nSecond.\n</task_result>\n</task>',
  ]);
});

test("under a time limit on tool calls, a continued subagent that works past it answers too", async (t) => {
  covers(t, "tool-call-timeout#delegated-work-unlimited");
  const h = await harness(t, {
    features: [...FEATURES, "tool-call-timeout"],
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    options: { "tool-call-timeout": { toolTimeout: 1 } },
    script: { lead: [launch(), call("subagent", { task_id: "coder-1", prompt: "Go on." }), say("Done.")], coder: [say("First."), say("Went on.", { until: takes(2500) })] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 2), /state="completed"[\s\S]*Went on\./);
});

test("under a time limit, a caller stopped while its launch waits for a place ends that launch as aborted, not timed out", async (t) => {
  covers(t, "subagents#waiting-cancelled", "tool-call-timeout#cancel-is-aborted");
  const h = await harness(t, {
    features: [...FEATURES, "tool-call-timeout"],
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 1 } },
    options: { "tool-call-timeout": { toolTimeout: 30 } },
    script: { lead: [calls([batched("a"), batched("b")])], coder: [hang()] },
  });
  const answered = h.send("Go.");
  await h.seen("feature", queued("coder-2"));
  await h.requested(1, "coder");
  assert.equal(await h.node.stop("lead"), true);
  assert.equal((await answered).stopped, true);
  await h.seen("session", (event) => event.session === h.node.session && event.event.type === "tool/result" && launchResultOf(h, "b") !== undefined);
  const result = launchResultOf(h, "b");
  assert.equal(result.data.error.code, "ABORTED");
  assert.doesNotMatch(JSON.stringify(result.data), /timed out/);
});

test("with the limit per tree, two root agents of one swarm each run one subagent at once; per swarm, one waits", async (t) => {
  covers(t, "subagents.parallelScope:tree");
  // Per tree, the first subagent answers only once the second has started, so both run at once; per swarm, only
  // once the other launch waits for its place.
  let h;
  const held = (scope) => (scope === "tree" ? () => h.requested(2, "coder") : () => h.seen("feature", queued()));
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
  assert.equal(waitingEvents(tree, "waiting").length, 0);
  const swarm = (h = await harness(t, spec("swarm")));
  await swarm.send("Go.");
  await swarm.requested(2, "critic");
  assert.match(resultAt(swarm, 1), /state="completed"/);
  assert.match(resultAt(swarm, 1, "critic"), /state="completed"/);
  assert.equal(waitingEvents(swarm, "waiting").length, 1);
});

test("with the limit per caller and one at a time, a subagent launches while its caller waits for it, and each agent's second launch waits for its first", async (t) => {
  covers(t, "subagents.parallelScope:caller", "subagents#parallel-per-caller");
  let h;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["subagent"] }],
    swarm: { subagents: { ...SUBAGENTS, parallel: 1, serial: null } },
    options: { subagents: { maxDepth: 2, parallelScope: "caller" } },
    script: {
      lead: [calls([batched("a"), batched("b")]), say("Done.")],
      // In order: coder-1, its two subagents one after the other, coder-1 again, and only then coder-2.
      coder: [calls([batched("c"), batched("d")]), say("C.", { until: () => h.seen("feature", queued("coder-4")) }), say("D."), say("A, by C and D."), say("B.")],
    },
  });
  assert.equal((await h.send("Go.")).text, "Done.");
  const completed = (name, text) => `<task id="${name}" state="completed">\n<task_result>\n${text}\n</task_result>\n</task>`;
  assert.deepEqual(toolResults(h.requests()[1]).map((item) => item.text), [completed("coder-1", "A, by C and D."), completed("coder-2", "B.")]);
  assert.deepEqual(toolResults(h.requests("coder")[3]).map((item) => item.text), [completed("coder-3", "C."), completed("coder-4", "D.")]);
  assert.deepEqual(h.requests("coder").map((request) => toolNames(request).includes("subagent")), [true, false, false, true, true], "the second level is not offered the launch");
  assert.deepEqual(waitingEvents(h, "waiting").map((event) => event.data.name), ["coder-2", "coder-4"]);
  assert.deepEqual(waitingEvents(h, "started").map((event) => event.data.name), ["coder-4", "coder-2"]);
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

test("a continuation reads only task_id and prompt: with another agent named, or none, it continues the subagent named and launches no other", async (t) => {
  covers(t, "subagents#continue-with-prompt-only");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }, { id: "writer" }],
    swarm: { subagents: { ...SUBAGENTS, agentIds: ["coder", "writer"] } },
    script: {
      lead: [
        launch(),
        launch({ description: "second bug", prompt: "Fix the bug in b.txt." }),
        call("subagent", { agent: "writer", task_id: "coder-1", prompt: "Go on with the same step." }),
        call("subagent", { task_id: "coder-1", prompt: "And the last step." }),
        say("Done."),
      ],
      coder: [say("Fixed a."), say("Fixed b."), say("Went on."), say("Finished.")],
      writer: [say("In.")],
    },
  });
  await h.send("Go.");
  assert.equal(resultAt(h, 3), '<task id="coder-1" state="completed">\n<task_result>\nWent on.\n</task_result>\n</task>');
  assert.equal(resultAt(h, 4), '<task id="coder-1" state="completed">\n<task_result>\nFinished.\n</task_result>\n</task>');
  const last = h.requests("coder").at(-1);
  assert.match(JSON.stringify(last.body.messages), /Fix the bug in a\.txt\..*Go on with the same step\..*And the last step\./);
  assert.doesNotMatch(JSON.stringify(last.body.messages), /b\.txt/);
  assert.equal(new Set(h.eventsOf("agent").filter((event) => event.agentId === "coder").map((event) => event.session)).size, 2);
  assert.equal(h.requests("writer").length, 0);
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

test("a launch without agent, or with a blank one, goes to the one agent the caller may launch", async (t) => {
  covers(t, "subagents#agent-left-out");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }, { id: "writer" }],
    swarm: { subagents: SUBAGENTS },
    script: {
      lead: [call("subagent", { prompt: "Fix the bug in a.txt." }), call("subagent", { prompt: "Fix the bug in b.txt.", agent: "" }), say("Done.")],
      coder: [say("Fixed a."), say("Fixed b.")],
      writer: [say("In.")],
    },
  });
  await h.send("Go.");
  assert.equal(resultAt(h, 1), '<task id="coder-1" state="completed">\n<task_result>\nFixed a.\n</task_result>\n</task>');
  assert.equal(resultAt(h, 2), '<task id="coder-2" state="completed">\n<task_result>\nFixed b.\n</task_result>\n</task>');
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

test("without resumeChild, a failed subagent is reported with no offer to resume it", async (t) => {
  covers(t, "subagents.resumeChild:off");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { resumeChild: false } },
    script: { lead: [launch(), say("Ok.")], coder: [fail(400, { message: "broken" })] },
  });
  await h.send("Fix it.");
  assert.match(resultAt(h, 1), /^<task id="coder-1" state="error">/);
  assert.doesNotMatch(resultAt(h, 1), /resumed/);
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
