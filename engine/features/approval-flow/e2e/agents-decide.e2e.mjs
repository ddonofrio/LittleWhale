// Approvals the agents decide themselves (`approvalsDecidedBy: "agents"`), through the public API: a subagent's call
// is put to the agent that launched it, a lead's own runs at once, and no interaction ever reaches the client, which
// answers approvals in every test here and would leave them waiting.
import assert from "node:assert/strict";
import { call, covers, fail, hang, harness, say, systemText, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { chromePrograms, firstPresent, programFile } from "../../../tools/browser/chrome.mjs";
import approvalFlow from "../feature.mjs";
import { UNREACHED_TEXT } from "../parent-question.mjs";

const CHROME = firstPresent(chromePrograms(), (name) => programFile(name) !== null);

const FEATURES = ["permission-rules", "agent-definition", "subagents", "agent-messaging"];
const SWARM = { subagents: { enabled: true, agentIds: ["coder"], parallel: 2, serial: 9, stopOthers: false } };

/** Every write asks; a write under `closed/` is refused. */
const RULES = [{ permission: "*", pattern: "*", action: "allow" }, { permission: "edit", pattern: "*", action: "ask" }, { permission: "edit", pattern: "closed/*", action: "deny" }];

const launch = (prompt = "Write a.txt.", agent = "coder") => call("subagent", { description: "write", prompt, agent });
const write = (path = "a.txt") => call("write", { file_path: path, content: `text of ${path}` });
const allow = (why = "I asked for that file.") => call("allow_call", { why });
const refuse = (why) => call("refuse_call", { why });

/** The harness of these tests: a lead that launches `coder`, on models that answer from `script`. */
const open = (t, script, { options = {}, features = [], tools = ["write"], flow = "approval-flow", ...spec } = {}) =>
  harness(t, {
    features: [...FEATURES, ...features, flow],
    agents: [{ tools: ["subagent", "write"] }, { id: "coder", tools }],
    swarm: SWARM,
    client: { approvals: true },
    options: { "permission-rules": { permissionRules: RULES }, "approval-flow": { approvalsDecidedBy: "agents" }, ...options },
    script,
    ...spec,
  });

/** Whether a request puts a call to the agent that launched a subagent. */
const isQuestion = (request) => /One of its tool calls needs permission/.test(systemText(request));
const questions = (h, id = "lead") => h.requests(id).filter(isQuestion);
const asked = (request) => {
  const { content } = request.body.messages.find((message) => message.role === "user");
  return typeof content === "string" ? content : content.map((part) => part.text).join("");
};
/** What a subagent's model read of its last call. */
const lastResult = (h, id = "coder") => toolResults(h.requests(id).filter((request) => !isQuestion(request)).at(-1)).at(-1).text;
const sessionOf = (h, id) => h.eventsOf("agent").find((event) => event.agentId === id && event.change === "started").session;
const decisions = (h, session) => h.sessionEvents(session).filter((event) => event.type === "plugin:littlewhale/approval-flow").map((event) => event.data);
const notices = (h) => h.eventsOf("notice").filter((event) => event.feature === "approval-flow").map((event) => [event.level, event.text]);

test("a subagent's call that needs approval is put to the agent that launched it, and runs when it allows it", async (t) => {
  covers(t, "approval-flow.approvalsDecidedBy:agents", "approval-flow#parent-allows", "approval-flow#decision-told");
  const h = await open(t, { lead: [launch(), allow(), say("Done.")], coder: [write(), say("Written.")] });
  const answer = await h.send("Have a.txt written.");
  assert.equal(answer.text, "Done.");
  assert.equal((await h.files())["a.txt"], "text of a.txt");
  assert.deepEqual(h.eventsOf("interaction"), []);

  const [question, ...more] = questions(h);
  assert.deepEqual(more, []);
  assert.deepEqual(toolNames(question), ["allow_call", "refuse_call"]);
  assert.equal(question.body.messages.length, 2, "it holds the question, not the lead's conversation");
  assert.equal(asked(question), "# What coder-1 was asked\n\nWrite a.txt.\n\n# The call it wants to run\n\nTool: write\nfile_path: a.txt\ncontent: text of a.txt\n\n# Why it needs permission\n\nwrite needs approval for a.txt.");
  assert.equal(h.requests("lead").filter((request) => !isQuestion(request)).length, 2, "and the lead's own work is as if nothing had been asked");

  const line = "lead allowed a call of coder-1 that needs approval: write (a.txt, text of a.txt). Why: I asked for that file.";
  const [decision] = decisions(h, sessionOf(h, "coder"));
  assert.deepEqual([decision.kind, decision.tool, decision.asker, decision.by, decision.outcome, decision.why, decision.requests, decision.text], ["decision", "write", "coder-1", "lead", "allowed", "I asked for that file.", 1, line]);
  assert.deepEqual(notices(h), [["info", line]]);
});

test("a call the agent that launched it refuses does not run, and the subagent reads why and goes on", async (t) => {
  covers(t, "approval-flow#parent-refuses", "approval-flow#decision-told");
  const h = await open(t, { lead: [launch(), refuse("Write it as b.txt."), allow(), say("Done.")], coder: [write(), write("b.txt"), say("Written.")] });
  await h.send("Have it written.");
  assert.equal(toolResults(h.requests("coder")[1]).at(-1).text, "This tool call was not run: the agent that launched you refused it. It says: Write it as b.txt.");
  const files = await h.files();
  assert.deepEqual([files["a.txt"], files["b.txt"]], [undefined, "text of b.txt"]);
  assert.deepEqual(h.eventsOf("interaction"), []);
  assert.deepEqual(decisions(h, sessionOf(h, "coder")).map((record) => record.outcome), ["refused", "allowed"]);
});

test("a lead's own call that needs approval runs at once, with no question to anyone", async (t) => {
  covers(t, "approval-flow#lead-runs", "approval-flow#decision-told");
  const h = await open(t, { lead: [write(), say("Done.")] });
  const answer = await h.send("Write a.txt.");
  assert.equal(answer.text, "Done.");
  assert.equal((await h.files())["a.txt"], "text of a.txt");
  assert.equal(h.requests("lead").length, 2);
  assert.deepEqual(h.eventsOf("interaction"), []);
  assert.deepEqual(notices(h), [["info", "lead ran a call that needs approval, allowed at once: write (a.txt, text of a.txt)."]]);
  assert.equal(decisions(h, h.node.session)[0].by, null);
});

test("a subagent of a subagent asks the agent that launched it, not the lead", async (t) => {
  covers(t, "approval-flow#nested-parent");
  const h = await open(
    t,
    { lead: [launch("Get a.txt written."), say("Done.")], coder: [launch("Write a.txt, one line.", "helper"), allow(), say("Written.")], helper: [write(), say("Wrote it.")] },
    { agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["subagent"] }, { id: "helper", tools: ["write"] }], swarm: { subagents: { ...SWARM.subagents, agentIds: ["coder", "helper"] } }, options: { subagents: { maxDepth: 2 }, "permission-rules": { permissionRules: RULES }, "approval-flow": { approvalsDecidedBy: "agents" } } },
  );
  await h.send("Have it written.");
  assert.equal((await h.files())["a.txt"], "text of a.txt");
  assert.deepEqual(questions(h, "lead"), []);
  const [question] = questions(h, "coder");
  assert.match(asked(question), /^# What helper-1 was asked\n\nWrite a\.txt, one line\.\n/);
  assert.deepEqual(h.eventsOf("interaction"), []);
});

test("subagents at work at once are each asked about to the agent that launched them, which is at work too", async (t) => {
  covers(t, "approval-flow#parent-allows");
  let h;
  const isAbout = (path) => (request) => isQuestion(request) && asked(request).includes(`file_path: ${path}`);
  const both = Promise.withResolvers();
  let waiting = 0;
  const together = () => {
    waiting += 1;
    if (waiting === 2) both.resolve();
    return both.promise;
  };
  h = await open(
    t,
    { lead: [launch("Write a.txt."), launch("Write b.txt."), say("Launched.", { until: () => both.promise }), say("Noted."), say("Noted.")] },
    {
      options: { subagents: { subagentResult: "background" }, "permission-rules": { permissionRules: RULES }, "approval-flow": { approvalsDecidedBy: "agents" } },
      routes: [
        { match: isAbout("a.txt"), respond: () => call("allow_call", { why: "Yes." }, { until: together }) },
        { match: isAbout("b.txt"), respond: () => call("refuse_call", { why: "Not that one." }, { until: together }) },
        { match: (request) => request.model === "coder", respond: (request) => (toolResults(request).length ? say(toolResults(request).at(-1).text) : write(/Write (.\.txt)/.exec(JSON.stringify(request.body.messages))[1])) },
      ],
    },
  );
  await h.send("Have both written.");
  for (const { session } of h.eventsOf("agent").filter((event) => event.agentId === "coder" && event.change === "started")) await h.seen("agent", (event) => event.session === session && event.change === "finished");
  const files = await h.files();
  assert.deepEqual([files["a.txt"], files["b.txt"]], ["text of a.txt", undefined]);
  assert.deepEqual(h.eventsOf("interaction"), []);
});

test("when the request to the agent that launched it fails, the call is refused, and the subagent is told how to go on", async (t) => {
  covers(t, "approval-flow#parent-unreached");
  const h = await open(t, { lead: [launch(), fail(500, { message: "The server is away." }), say("Done.")], coder: [write(), say("Could not write it.")] });
  const answer = await h.send("Have it written.");
  assert.equal(answer.text, "Done.");
  assert.equal(lastResult(h), UNREACHED_TEXT);
  assert.equal(questions(h).length, 1, "the request is not sent again and again");
  assert.equal("a.txt" in (await h.files()), false);
  assert.deepEqual(h.eventsOf("interaction"), []);
  const [[level, text]] = notices(h);
  assert.equal(level, "warn");
  assert.match(text, /^A call of coder-1 that needs approval was refused, since lead, who launched it, could not be reached: write \(a\.txt, text of a\.txt\)\. Its model's request failed: /);
});

test("an answer that decides nothing is asked for once more, and then the call is refused", async (t) => {
  covers(t, "approval-flow#parent-unreached");
  const h = await open(t, { lead: [launch(), say("Sure, go on."), allow(), say("Done.")], coder: [write(), say("Written.")] });
  await h.send("Have it written.");
  assert.equal((await h.files())["a.txt"], "text of a.txt", "corrected, it decides");
  assert.match(JSON.stringify(questions(h)[1].body.messages.at(-1)), /That did not answer\. Call allow_call or refuse_call once, with why\./);

  const never = await open(t, { lead: [launch(), call("refuse_call", {}), say("Hm."), say("Done.")], coder: [write(), say("Could not.")] });
  const answer = await never.send("Have it written.");
  assert.equal(answer.text, "Done.");
  assert.equal(questions(never).length, 2);
  assert.equal(lastResult(never), UNREACHED_TEXT);
});

test("an answer that does not come in time refuses the call", async (t) => {
  covers(t, "approval-flow#parent-unreached");
  const quick = {
    ...approvalFlow,
    compile: (input) => {
      const out = approvalFlow.compile(input);
      out.root[0].config.answerMs = 300;
      return out;
    },
  };
  const h = await open(t, { lead: [launch(), hang(), say("Done.")], coder: [write(), say("Could not.")] }, { flow: quick });
  const answer = await h.send("Have it written.");
  assert.equal(answer.text, "Done.");
  assert.equal(lastResult(h), UNREACHED_TEXT);
});

test("stopping the lead while it is asked ends the turn, and the call does not run", async (t) => {
  covers(t, "approval-flow#stop-cancels");
  let h;
  h = await open(t, {
    lead: [launch(), (request) => {
      if (isQuestion(request)) setImmediate(() => h.node.stop("lead"));
      return hang();
    }],
    coder: [write()],
  });
  const answer = await h.send("Have it written.");
  assert.equal(answer.stopped, true);
  assert.equal("a.txt" in (await h.files()), false);
});

test("what a rule refuses stays refused, and nobody is asked", async (t) => {
  covers(t, "approval-flow#denied-stays");
  const h = await open(t, { lead: [launch("Write closed/a.txt."), say("Done.")], coder: [write("closed/a.txt"), say("Refused.")] });
  await h.send("Have it written.");
  assert.match(lastResult(h), /rule/);
  assert.deepEqual(questions(h), []);
  assert.deepEqual(notices(h), []);
  assert.equal("closed/a.txt" in (await h.files()), false);
});

test("a plain rm of a subagent is put to the agent that launched it, and a recursive one is refused", { skip: process.platform === "win32" && "shell commands run on POSIX" }, async (t) => {
  covers(t, "approval-flow#parent-allows", "approval-flow#denied-stays");
  const rm = (command) => call("bash", { description: "Delete it", command });
  const h = await open(
    t,
    { lead: [launch("Clean up."), allow("A log."), say("Done.")], coder: [rm("rm old.log"), rm("rm -r src"), say("Cleaned.")] },
    { features: ["shell-command-policy"], tools: ["bash"], files: { "old.log": "x", "src/a.js": "y" } },
  );
  await h.send("Clean up.");
  assert.match(asked(questions(h)[0]), /command: rm old\.log\n\n# Why it needs permission\n\nbash wants to delete old\.log\.$/);
  assert.equal(questions(h).length, 1);
  assert.match(lastResult(h), /Recursive deletion .* is never allowed/);
  const files = await h.files();
  assert.deepEqual([files["old.log"], files["src/a.js"]], [undefined, "y"]);
});

test("a tool that asks from its own body, as the browser does, gives the subagent the words of the agent that launched it", { skip: CHROME ? false : "no Chrome or Chromium on this machine: the engine's browser tools are not offered" }, async (t) => {
  covers(t, "approval-flow#parent-refuses");
  const look = () => call("browser_history", {});
  const h = await open(
    t,
    { lead: [launch("Look around."), refuse("Ask me what you need instead."), allow(), say("Done.")], coder: [look(), look(), say("Looked.")] },
    { features: ["browser-agent-policy"], tools: ["browser_history"] },
  );
  await h.send("Look around.");
  assert.match(asked(questions(h)[0]), /Tool: browser_history\n\(no arguments\)\n\n# Why it needs permission\n\nShare the browser's history\?$/);
  const [refused, shown] = toolResults(h.requests("coder").at(-1)).map((result) => result.text);
  assert.equal(refused, "This tool call was not run: the agent that launched you refused it. It says: Ask me what you need instead.");
  assert.doesNotMatch(shown, /declined|not run/);
  assert.deepEqual(h.eventsOf("interaction"), []);
});

test("a provider away while the agent that launched it is asked is waited for, and its decision holds", async (t) => {
  covers(t, "approval-flow#parent-allows", "offline-wait#side-request-waits");
  const h = await open(t, { lead: [launch(), fail(503, { message: "engine is recovering; retry shortly" }), allow(), say("Done.")], coder: [write(), say("Written.")] }, {
    features: ["offline-wait", "model-request-retry"],
    options: { "permission-rules": { permissionRules: RULES }, "approval-flow": { approvalsDecidedBy: "agents" }, "offline-wait": { offlineWait: 5 }, "model-request-retry": { modelRetries: 0 } },
  });
  assert.equal((await h.send("Have a.txt written.")).text, "Done.");
  assert.equal((await h.files())["a.txt"], "text of a.txt");
  const [first, second] = questions(h);
  assert.deepEqual(second.body, first.body);
  const session = sessionOf(h, "coder");
  assert.deepEqual(decisions(h, session).map((record) => record.outcome), ["allowed"]);
  assert.deepEqual(h.sessionEvents(session).filter((event) => event.type === "plugin:littlewhale/offline-wait").map((event) => [event.data.state, event.data.who]), [["offline", "the approval of a call of coder-1"], ["restored", "the approval of a call of coder-1"]]);
});
