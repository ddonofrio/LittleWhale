// The approval-flow feature through the public API: a permission rule asks about every write, and the client's
// answers decide what runs, what is saved, and what the model reads.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

const FEATURES = ["permission-rules", "approval-flow"];

/** Rules under which only writes ask. */
const WRITES_ASK = [{ permission: "*", pattern: "*", action: "allow" }, { permission: "edit", pattern: "*", action: "ask" }];

/** A harness whose lead writes each of `paths` in turn, then answers. */
function writes(t, paths, spec = {}) {
  const { options = {}, ...rest } = spec;
  return harness(t, {
    features: FEATURES,
    agents: [{ tools: ["write"] }],
    client: { approvals: true },
    options: { ...options, "permission-rules": { permissionRules: WRITES_ASK, ...options["permission-rules"] } },
    script: [...paths.map((path) => call("write", { file_path: path, content: path })), say("Done.")],
    ...rest,
  });
}

test("an ask sends one approval with the call's tool, id, and path before it runs; once asks again next time", async (t) => {
  covers(t, "approval-flow#ask-before-run", "approval-flow#once-asks-again", "approval-flow.approvalChoices:many", "preset:littlewhale");
  const seen = [];
  const h = await writes(t, ["a.txt", "a.txt"], {
    answer: async (request, h) => {
      seen.push({ request, existed: "a.txt" in (await h.files()) });
      return { choice: "once" };
    },
  });
  await h.send("Write twice.");
  assert.equal(seen.length, 2);
  const [{ request, existed }] = seen;
  assert.equal(existed, false);
  assert.equal(request.kind, "approval");
  assert.equal(request.tool, "write");
  assert.equal(typeof request.call, "string");
  assert.equal(request.permission, "edit");
  assert.deepEqual(request.patterns, ["a.txt"]);
  assert.deepEqual(request.always, ["a.txt"]);
  assert.equal(request.lasts, "environment");
  assert.deepEqual(request.choices, ["once", "always", "reject"]);
  assert.equal(request.feedback, true);
  assert.equal(request.agent, "lead");
  assert.equal(request.parent, null);
  assert.equal(typeof request.expiresAt, "string");
  assert.equal((await h.files())["a.txt"], "a.txt");
});

/** The answer of the interaction-closed event of each approval, in order. */
const closings = (h) => h.eventsOf("interaction-closed").map((event) => event.outcome);

/** The text of the tool result at an index of the lead's request at another. */
const resultOf = (h, request, index = -1) => toolResults(h.requests()[request]).at(index)?.text ?? "";

test("always lasting a turn lets identical calls run until the turn ends, and the next turn asks again", async (t) => {
  covers(t, "approval-flow#always-saves", "approval-flow.alwaysScope:turn");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["write"] }],
    client: { approvals: true },
    options: { "permission-rules": { permissionRules: WRITES_ASK }, "approval-flow": { alwaysScope: "turn" } },
    answer: () => ({ choice: "always" }),
    script: [call("write", { file_path: "a.txt", content: "1" }), call("write", { file_path: "a.txt", content: "2" }), say("Done."), call("write", { file_path: "a.txt", content: "3" }), say("Again.")],
  });
  await h.send("Write twice.");
  assert.equal(h.eventsOf("interaction").length, 1);
  assert.equal(h.eventsOf("interaction")[0].lasts, "turn");
  await h.send("Write again.");
  assert.equal(h.eventsOf("interaction").length, 2);
  assert.equal((await h.files())["a.txt"], "3");
});

test("always under alwaysScope once saves nothing: the identical call asks again", async (t) => {
  covers(t, "approval-flow.alwaysScope:once", "preset:deepseek");
  const h = await writes(t, ["a.txt", "a.txt"], {
    options: { "approval-flow": { alwaysScope: "once", approvalChoices: ["once", "always", "reject"] } },
    answer: () => ({ choice: "always" }),
  });
  await h.send("Write twice.");
  assert.equal(h.eventsOf("interaction").length, 2);
  assert.equal(h.eventsOf("interaction")[0].lasts, "once");
});

test("always kept for the environment holds in a new node in the same folder", async (t) => {
  covers(t, "approval-flow#always-environment-kept", "approval-flow.alwaysScope:environment");
  const h = await writes(t, ["a.txt", "a.txt"], { answer: () => ({ choice: "always" }) });
  await h.send("Write.");
  assert.equal(h.eventsOf("interaction").length, 1);
  const again = await h.open();
  await again.send({ text: "Write again." });
  assert.equal(h.eventsOf("interaction").length, 1);
});

test("always kept for the engine holds in a node in another folder", async (t) => {
  covers(t, "approval-flow.alwaysScope:engine", "preset:kilo");
  const { mkdtemp, realpath, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const other = await realpath(await mkdtemp(join(tmpdir(), "lw-other-")));
  t.after(() => rm(other, { recursive: true, force: true }));
  const h = await writes(t, ["a.txt", "a.txt"], {
    preset: "kilo",
    options: { "permission-rules": { permissionRules: WRITES_ASK } },
    answer: () => ({ choice: "always" }),
  });
  await h.send("Write.");
  assert.equal(h.eventsOf("interaction")[0].lasts, "engine");
  const again = await h.open({ environment: { folder: other } });
  await again.send({ text: "Write elsewhere." });
  assert.equal(h.eventsOf("interaction").length, 1);
});

test("a plain rejection ends the lead's turn blocked, and the result says the user rejected it", async (t) => {
  covers(t, "approval-flow#reject-ends-turn", "approval-flow.rejectEndsTurn:on");
  const h = await writes(t, ["a.txt"], { answer: () => ({ choice: "reject" }) });
  const answer = await h.send("Write.");
  assert.equal(answer.reason, "blocked");
  assert.deepEqual(closings(h), ["rejected"]);
  assert.equal(h.requests().length, 1);
  assert.equal(h.lastToolResult().text, "The user rejected permission to use this specific tool call.");
  assert.equal(h.lastToolResult().error, true);
  assert.equal("a.txt" in (await h.files()), false);
});

test("with rejectEndsTurn off, a plain rejection lets the model go on", async (t) => {
  covers(t, "approval-flow.rejectEndsTurn:off");
  const h = await writes(t, ["a.txt"], { options: { "approval-flow": { rejectEndsTurn: false } }, answer: () => ({ choice: "reject" }) });
  const answer = await h.send("Write.");
  assert.equal(answer.text, "Done.");
  assert.equal(resultOf(h, 1), "The user rejected permission to use this specific tool call.");
});

test("rejectEndsTurn is each agent's: off for the lead, its rejection lets it go on", async (t) => {
  covers(t, "approval-flow.rejectEndsTurn:per-agent");
  const h = await writes(t, ["a.txt"], { agentOptions: { lead: { "approval-flow": { rejectEndsTurn: false } } }, answer: () => ({ choice: "reject" }) });
  const answer = await h.send("Write.");
  assert.equal(answer.text, "Done.");
});

test("a rejection with feedback gives the model the feedback, and the turn goes on", async (t) => {
  covers(t, "approval-flow#feedback-continues");
  const h = await writes(t, ["a.txt"], { answer: () => ({ choice: "reject", feedback: "Write b.txt instead." }) });
  const answer = await h.send("Write.");
  assert.equal(answer.text, "Done.");
  assert.equal(resultOf(h, 1), "The user rejected permission to use this specific tool call with the following feedback: Write b.txt instead.");
});

test("approvalChoices with one answer offers it and reject; with none, only reject", async (t) => {
  covers(t, "approval-flow.approvalChoices:one", "approval-flow.approvalChoices:empty");
  const one = await writes(t, ["a.txt"], { options: { "approval-flow": { approvalChoices: ["once"] } }, answer: () => ({ choice: "once" }) });
  await one.send("Write.");
  assert.deepEqual(one.eventsOf("interaction")[0].choices, ["once", "reject"]);
  assert.equal(one.eventsOf("interaction")[0].feedback, false);
  const none = await writes(t, ["a.txt"], { options: { "approval-flow": { approvalChoices: [], rejectEndsTurn: false } }, answer: () => ({ choice: "reject" }) });
  await none.send("Write.");
  assert.deepEqual(none.eventsOf("interaction")[0].choices, ["reject"]);
});

test("an answer the approval does not offer is refused, and a second answer to an answered approval is refused", async (t) => {
  covers(t, "approval-flow#second-answer-refused");
  const h = await writes(t, ["a.txt"], {
    options: { "approval-flow": { approvalChoices: ["once"] } },
    answer: (request, h) => {
      assert.throws(() => h.answer(request.id, { choice: "always" }), /once, reject/);
      h.answer(request.id, { choice: "once" });
      assert.throws(() => h.answer(request.id, { choice: "once" }));
      return undefined;
    },
  });
  await h.send("Write.");
  assert.deepEqual(closings(h), ["allowed"]);
  assert.equal((await h.files())["a.txt"], "a.txt");
});

test("allow-rest-full lets the rest of the turn's calls run without asking, and the next turn asks again", async (t) => {
  covers(t, "approval-flow#allow-rest", "preset:unsloth");
  const h = await harness(t, {
    features: FEATURES,
    preset: "unsloth",
    agents: [{ tools: ["write"] }],
    client: { approvals: true },
    options: { "permission-rules": { permissionRules: WRITES_ASK } },
    answer: () => ({ choice: "allow-rest-full" }),
    script: [call("write", { file_path: "a.txt", content: "1" }), call("write", { file_path: "b.txt", content: "2" }), say("Done."), call("write", { file_path: "c.txt", content: "3" }), say("Again.")],
  });
  await h.send("Write two.");
  assert.deepEqual(h.eventsOf("interaction")[0].choices, ["once", "allow-rest-full", "reject"]);
  assert.equal(h.eventsOf("interaction").length, 1);
  await h.send("Write one more.");
  assert.equal(h.eventsOf("interaction").length, 2);
  assert.deepEqual(Object.keys(await h.files()).filter((name) => name.endsWith(".txt")).sort(), ["a.txt", "b.txt", "c.txt"]);
});

test("with no client that answers approvals, no interaction is sent and the call is refused with the no-answerer text", async (t) => {
  covers(t, "approval-flow#no-answerer-refused", "approval-flow.noAnswererBehavior:reject");
  const h = await writes(t, ["a.txt"], { client: {} });
  const answer = await h.send("Write.");
  assert.equal(answer.text, "Done.");
  assert.equal(h.eventsOf("interaction").length, 0);
  assert.equal(resultOf(h, 1), "This tool call was not run: it needs the user's approval, and nobody is available to approve it in this run. Do not try it again; do the task another way, or say in your answer what you needed.");
  const decided = h.sessionEvents(h.node.session).filter((event) => event.type === "approval/decided");
  assert.equal(decided.length, 1);
  assert.match(JSON.stringify(decided[0].data), /unavailable/);
  assert.equal("a.txt" in (await h.files()), false);
});

test("with no client that answers approvals and run-ungated, the call runs", async (t) => {
  covers(t, "approval-flow.noAnswererBehavior:run-ungated");
  const h = await writes(t, ["a.txt"], { client: {}, options: { "approval-flow": { noAnswererBehavior: "run-ungated" } } });
  await h.send("Write.");
  assert.equal((await h.files())["a.txt"], "a.txt");
});

test("an approval nobody answers is closed as expired after approvalParkSeconds, and the model is told", async (t) => {
  covers(t, "approval-flow#expires", "approval-flow.approvalParkSeconds:min");
  const h = await writes(t, ["a.txt"], { options: { "approval-flow": { approvalParkSeconds: 10 } }, answer: () => undefined });
  const answer = await h.send("Write.");
  assert.equal(answer.text, "Done.");
  assert.deepEqual(closings(h), ["expired"]);
  assert.equal(resultOf(h, 1), "This tool call was not run: nobody answered the approval request in time.");
  const [request] = h.eventsOf("interaction");
  const waited = Date.parse(request.expiresAt) - request.at;
  assert.ok(waited > 9000 && waited < 11000, `expiresAt is ${waited} ms after the request`);
});

/** The milliseconds between an approval's request and when it expires, under approvalParkSeconds. */
async function parked(t, seconds) {
  const h = await writes(t, ["a.txt"], { options: { "approval-flow": { approvalParkSeconds: seconds } }, answer: () => ({ choice: "once" }) });
  await h.send("Write.");
  const [request] = h.eventsOf("interaction");
  return request.expiresAt === null ? null : Date.parse(request.expiresAt) - request.at;
}

test("approvalParkSeconds 300 expires the approval five minutes after it is asked", async (t) => {
  covers(t, "approval-flow.approvalParkSeconds:typical");
  assert.ok(Math.abs((await parked(t, 300)) - 300_000) < 2000);
});

test("approvalParkSeconds 3600 expires the approval an hour after it is asked", async (t) => {
  covers(t, "approval-flow.approvalParkSeconds:max");
  assert.ok(Math.abs((await parked(t, 3600)) - 3_600_000) < 2000);
});

test("with no approvalParkSeconds the approval never expires", async (t) => {
  covers(t, "approval-flow.approvalParkSeconds:unlimited");
  assert.equal(await parked(t, null), null);
});

test("stopping the agent while its approval waits closes it as cancelled, and the call does not run", async (t) => {
  covers(t, "approval-flow#stop-cancels");
  const h = await writes(t, ["a.txt"], {
    answer: (request, h) => {
      h.node.stop("lead");
      return undefined;
    },
  });
  const answer = await h.send("Write.");
  assert.equal(answer.stopped, true);
  assert.deepEqual(closings(h), ["cancelled"]);
  assert.equal("a.txt" in (await h.files()), false);
});

/** Subagents for these tests: the lead may launch `coder`. */
const SUBAGENT_FEATURES = [...FEATURES, "agent-definition", "subagents", "agent-messaging"];
const SWARM = { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } };
const launch = () => call("subagent", { description: "write a", prompt: "Write a.txt.", agent: "coder" });

/**
 * A harness whose lead launches `coder` in the background and writes `a.txt` while `coder` writes it too, so that
 * two approvals of one tree wait together; `onBoth` answers once both are waiting.
 */
async function twoWaiting(t, options, onBoth) {
  const waiting = [];
  const both = Promise.withResolvers();
  const h = await harness(t, {
    features: SUBAGENT_FEATURES,
    agents: [{ tools: ["subagent", "write"] }, { id: "coder", tools: ["write"] }],
    swarm: SWARM,
    client: { approvals: true },
    options: { subagents: { subagentResult: "background" }, "permission-rules": { permissionRules: WRITES_ASK }, "approval-flow": { rejectEndsTurn: false, ...options } },
    answer: (request, h) => {
      waiting.push(request);
      if (waiting.length === 2) {
        onBoth(waiting, h);
        both.resolve();
      }
      return undefined;
    },
    script: {
      lead: [launch(), call("write", { file_path: "a.txt", content: "lead" }), say("Done."), say("Heard back.")],
      coder: [call("write", { file_path: "a.txt", content: "coder" }), say("Coder done.")],
    },
  });
  await h.send("Write a.txt, and have coder write it too.");
  await both.promise;
  await h.seen("agent", (event) => event.agentId === "coder" && event.change === "finished");
  return h;
}

test("a rejection rejects the other approval waiting in the agent's tree without asking the client", async (t) => {
  covers(t, "approval-flow#reject-cascades", "approval-flow.rejectCancelsPending:on");
  const h = await twoWaiting(t, { rejectCancelsPending: true }, ([first], h) => h.answer(first.id, { choice: "reject" }));
  assert.deepEqual(closings(h), ["rejected", "rejected"]);
  assert.equal("a.txt" in (await h.files()), false);
});

test("with rejectCancelsPending off, the other approval still waits for its own answer", async (t) => {
  covers(t, "approval-flow.rejectCancelsPending:off");
  const h = await twoWaiting(t, { rejectCancelsPending: false }, ([first, second], h) => {
    h.answer(first.id, { choice: "reject" });
    h.answer(second.id, { choice: "once" });
  });
  assert.deepEqual(closings(h), ["rejected", "allowed"]);
  assert.equal("a.txt" in (await h.files()), true);
});

test("an always answer allows the other waiting approval its saved patterns cover", async (t) => {
  covers(t, "approval-flow#always-resolves-covered");
  const h = await twoWaiting(t, {}, ([first], h) => h.answer(first.id, { choice: "always" }));
  assert.deepEqual(closings(h), ["allowed", "allowed"]);
});

test("a subagent's approval reaches the client with its session, its parent, and its agent id", async (t) => {
  covers(t, "approval-flow#subagent-tagged", "approval-flow.subagentApprovals:forward");
  const h = await harness(t, {
    features: SUBAGENT_FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["write"] }],
    swarm: SWARM,
    client: { approvals: true },
    options: { "permission-rules": { permissionRules: WRITES_ASK } },
    answer: () => ({ choice: "once" }),
    script: { lead: [launch(), say("Done.")], coder: [call("write", { file_path: "a.txt", content: "coder" }), say("Written.")] },
  });
  await h.send("Have coder write a.txt.");
  const [request] = h.eventsOf("interaction");
  const started = h.eventsOf("agent").find((event) => event.agentId === "coder" && event.change === "started");
  assert.equal(request.session, started.session);
  assert.equal(request.parent, h.node.session);
  assert.equal(request.agent, "coder");
  assert.equal((await h.files())["a.txt"], "coder");
});

test("with subagentApprovals reject, a subagent's call that needs approval is refused without asking", async (t) => {
  covers(t, "approval-flow.subagentApprovals:reject");
  const h = await harness(t, {
    features: SUBAGENT_FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["write"] }],
    swarm: SWARM,
    client: { approvals: true },
    options: { "permission-rules": { permissionRules: WRITES_ASK }, "approval-flow": { subagentApprovals: "reject" } },
    answer: () => ({ choice: "once" }),
    script: { lead: [launch(), say("Done.")], coder: [call("write", { file_path: "a.txt", content: "coder" }), say("Could not.")] },
  });
  await h.send("Have coder write a.txt.");
  assert.equal(h.eventsOf("interaction").length, 0);
  assert.match(toolResults(h.requests("coder")[1]).at(-1).text, /subagent/i);
  assert.equal("a.txt" in (await h.files()), false);
});
