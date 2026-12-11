// deep_research through the public API, on the scripted model: the handoff, a run's plan, its steps against a search
// engine and pages on the loopback interface (engine/features/web-search/e2e/search-site.mjs), and its report, as a client
// sees them (a `research` event, the session log, the agent's next turn).
import assert from "node:assert/strict";
import { call, covers, hang, harness, say, test, toolNames } from "../../../testing/index.mjs";
import { STARTED_TEXT } from "../../../features/deep-research-mode/prompts.mjs";
import { startSearchSite } from "../../../features/web-search/e2e/search-site.mjs";
import { audit, fetchPage, finish, finished, plan, planStep, QUESTION, records, report, researchRequests, search, userText } from "./scripts.mjs";

/** The features every harness here mounts: the run's options, and where it searches. */
const FEATURES = ["deep-research-mode", "web-search"];

/** The options that point the run's search at the fixture, with plan approval off unless a test turns it on. */
const at = (site, more = {}) => ({ "deep-research-mode": { deepResearch: true, researchPlanApproval: false, ...more }, "web-search": { searchPageURL: site.pageURL, encyclopediaURL: site.apiURL } });

test("deep_research returns Studio's text, the turn ends, and a run researches the brief and reports with checked citations", async (t) => {
  covers(t, "tool.deep_research:valid", "deep-research-mode#handoff-marker", "deep-research-mode#citations-checked", "deep-research-mode#report-delivered", "deep-research-mode.deepResearch:on", "deep-research-mode.researchPlanApproval:off");
  const site = await startSearchSite(t);
  const page = `${site.base}/pages/blue-whale`;
  const h = await harness(t, {
    features: FEATURES,
    options: at(site),
    agents: [{ tools: ["deep_research"] }],
    script: [
      call("deep_research", { question: QUESTION }),
      say("I am looking into it."),
      plan([planStep("Diet", "blue whale diet"), planStep("Amount", "blue whale krill tonnes")]),
      search("blue whale diet", "Diet"),
      fetchPage(page),
      finish(),
      audit(page),
      report(`# Blue whales\n\nBlue whales eat krill [Blue whale facts](${page}), [Fake](https://evil.example/x), and see https://evil.example/raw.\n\n## Sources\n\n- bogus source`),
      say("You asked about blue whales; the report says krill."),
    ],
  });
  const answer = await h.send(QUESTION);
  assert.equal(answer.text, "I am looking into it.");
  const toolResult = h.lastToolResult();
  assert.equal(toolResult.text, STARTED_TEXT);
  assert.equal(toolResult.error, false);
  assert.deepEqual(toolNames(h.requests()[0]), ["deep_research"]);

  const done = await finished(h);
  assert.equal(done.status, "completed", done.text);
  const asked = researchRequests(h.requests());
  assert.equal(asked.planning.length, 1);
  assert.match(userText(asked.planning[0]), /Latest research request:\nWhat do blue whales eat, and how much\?/);
  assert.deepEqual(site.queries.page, ["blue whale diet"]);
  assert.ok(site.fetched.includes("/pages/blue-whale"));
  assert.match(done.text, new RegExp(`Blue whales eat krill \\[Blue whale facts\\]\\(${page.replace(/[.]/g, "\\.")}\\), Fake, and see \\.`));
  assert.doesNotMatch(done.text, /evil\.example|bogus/);
  assert.match(done.text, /## Sources\n\n1\. \[Blue whale facts\]\(http:\/\/127\.0\.0\.1:\d+\/pages\/blue-whale\)/);
  const stored = records(h.sessionEvents(), "finished");
  assert.equal(stored.length, 1);
  assert.equal(stored[0].text, done.text);

  // The agent reads the report at its next turn.
  await h.send("What did the report say?");
  assert.match(userText(h.requests().at(-1)), /What did the report say\?/);
  assert.ok(JSON.stringify(h.requests().at(-1).body.messages).includes("Deep Research finished the question"));
});

/** The reply's token limit a request asked for, in whichever field the gateway wrote it. */
const maxTokensOf = (request) => request.body.max_completion_tokens ?? request.body.max_tokens;

test("the planner asks for JSON, and the plan, the steps, and the sources stop at their smallest budgets", async (t) => {
  covers(t, "deep-research-mode#plan-json-mode", "deep-research-mode.researchMaxSteps:min", "deep-research-mode.researchMaxSources:min", "deep-research-mode.researchReportMaxTokens:min");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: FEATURES,
    options: at(site, { researchMaxSteps: 1, researchMaxSources: 1, researchReportMaxTokens: 1024 }),
    agents: [{ tools: ["deep_research"] }],
    script: [
      call("deep_research", { question: QUESTION }),
      say("Looking into it."),
      plan([planStep("Diet", "blue whale diet"), planStep("Amount", "krill tonnes"), planStep("Season", "summer feeding")]),
      search("blue whale diet"),
      audit(`${site.base}/pages/blue-whale`),
      report("# Diet\n\nKrill."),
    ],
  });
  await h.send(QUESTION);
  const done = await finished(h);
  assert.equal(done.status, "completed", done.text);
  const asked = researchRequests(h.requests());
  assert.deepEqual(asked.planning[0].body.response_format, { type: "json_object" });
  assert.equal(maxTokensOf(asked.planning[0]), 4096);
  assert.deepEqual(records(h.sessionEvents(), "planned")[0].plan.steps, [{ title: "Diet", query: "blue whale diet" }]);
  assert.equal(asked.decision.length, 1);
  assert.match(userText(asked.decision[0]), /Actions remaining after this one: 0/);
  assert.deepEqual(site.queries.page, ["blue whale diet"]);
  assert.equal((done.text.match(/^\d+\. \[/gm) ?? []).length, 1);
  assert.equal(maxTokensOf(asked.report[0]), 1024);
  assert.equal(asked.report[0].body.response_format, undefined);
});

test("with plan approval on, nothing is searched before the user approves the plan", async (t) => {
  covers(t, "deep-research-mode#approval-before-search", "deep-research-mode.researchPlanApproval:on");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: FEATURES,
    options: at(site, { researchPlanApproval: true, researchMaxSteps: 2 }),
    agents: [{ tools: ["deep_research"] }],
    client: { questions: true },
    answer: () => undefined,
    script: [
      call("deep_research", { question: QUESTION }),
      say("Looking into it."),
      plan([planStep("Diet", "blue whale diet")]),
      search("blue whale diet"),
      finish(),
      audit(`${site.base}/pages/blue-whale`),
      report("# Diet\n\nKrill."),
    ],
  });
  await h.send(QUESTION);
  const question = await h.seen("interaction", (event) => event.kind === "question");
  assert.equal(question.questions[0].header, "Research plan");
  assert.match(question.questions[0].question, /Blue whale diet\n1\. Diet: blue whale diet/);
  assert.deepEqual(question.questions[0].options.map((option) => option.label), ["Approve", "Cancel"]);
  assert.deepEqual(site.queries.page, []);
  assert.equal(researchRequests(h.requests()).decision.length, 0);
  h.answer(question.id, { answers: [{ id: question.questions[0].id, selected: ["Approve"] }] });
  const done = await finished(h);
  assert.equal(done.status, "completed", done.text);
  assert.deepEqual(site.queries.page, ["blue whale diet"]);
});

test("a plan the user writes in place of a choice is the plan the run searches", async (t) => {
  covers(t, "deep-research-mode#plan-edit");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: FEATURES,
    options: at(site, { researchPlanApproval: true, researchMaxSteps: 3 }),
    agents: [{ tools: ["deep_research"] }],
    client: { questions: true },
    answer: (request) => ({ answers: [{ id: request.questions[0].id, selected: [], custom: "1. Krill: antarctic krill swarms\n2. Size: blue whale length" }] }),
    script: [
      call("deep_research", { question: QUESTION }),
      say("Looking into it."),
      plan([planStep("Diet", "blue whale diet")]),
      say("I cannot decide."),
      say("Still no JSON here."),
      finish(),
      audit(`${site.base}/pages/krill`),
      report("# Krill\n\nSwarms."),
    ],
  });
  await h.send(QUESTION);
  const done = await finished(h);
  assert.equal(done.status, "completed", done.text);
  assert.deepEqual(records(h.sessionEvents(), "approved")[0].plan.steps, [{ title: "Krill", query: "antarctic krill swarms" }, { title: "Size", query: "blue whale length" }]);
  assert.deepEqual(site.queries.page, ["antarctic krill swarms", "blue whale length"]);
});

test("without a client that answers questions, an agent whose plans need approval is not offered deep_research", async (t) => {
  covers(t, "deep-research-mode#no-question-client", "tool.deep_research:unavailable");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: FEATURES,
    options: at(site, { researchPlanApproval: true }),
    agents: [{ tools: ["deep_research"] }],
    script: [say("I will answer myself.")],
  });
  assert.deepEqual(h.node.notes, ["The tool deep_research is not offered to Lead: its research plans need the user's approval, and this node's client does not answer questions (turn researchPlanApproval off to research unattended)."]);
  await h.send(QUESTION);
  assert.deepEqual(toolNames(h.requests()[0]), []);
});

test("deep research off for one agent leaves the tool out for it alone", async (t) => {
  covers(t, "deep-research-mode.deepResearch:off", "deep-research-mode.deepResearch:per-agent", "tool.deep_research:unavailable");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: FEATURES,
    options: at(site),
    agentOptions: { helper: { "deep-research-mode": { deepResearch: false } } },
    agents: [{ tools: ["deep_research"] }, { id: "helper", name: "Helper", tools: ["deep_research"] }],
    script: { lead: [say("Ready.")], helper: [] },
  });
  assert.deepEqual(h.node.notes, ["The tool deep_research is not offered to Helper: Deep Research is off for it (deep-research-mode deepResearch)."]);
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), ["deep_research"]);
});

test("a decision that repeats a query falls back to the next plan step, and a query's email address is not sent", async (t) => {
  covers(t, "deep-research-mode#duplicate-falls-back", "deep-research-mode#query-redacted", "deep-research-mode.researchMaxSteps:typical", "deep-research-mode.researchMaxSources:typical", "deep-research-mode.researchReportMaxTokens:typical");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: FEATURES,
    options: at(site, { researchMaxSteps: 4, researchMaxSources: 3, researchReportMaxTokens: 3000 }),
    agents: [{ tools: ["deep_research"] }],
    script: [
      call("deep_research", { question: QUESTION }),
      say("Looking into it."),
      plan([planStep("Alpha", "alpha whales"), planStep("Beta", "beta whales")]),
      search("alpha whales"),
      search("alpha whales"),
      search("whale songs jane.doe@example.com"),
      finish(),
      audit(`${site.base}/pages/blue-whale`),
      report("# Whales\n\nThey sing."),
    ],
  });
  await h.send(QUESTION);
  const done = await finished(h);
  assert.equal(done.status, "completed", done.text);
  assert.deepEqual(site.queries.page, ["alpha whales", "beta whales", "whale songs"]);
  assert.deepEqual(records(h.sessionEvents(), "step").map((step) => step.input), ["alpha whales", "beta whales", "whale songs"]);
  assert.equal((done.text.match(/^\d+\. \[/gm) ?? []).length, 3);
  assert.equal(maxTokensOf(researchRequests(h.requests()).report[0]), 3000);
});

test("a report cut by the token limit is written once more, and one still cut is stored under a notice", async (t) => {
  covers(t, "deep-research-mode#length-recovery");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: FEATURES,
    options: at(site, { researchMaxSteps: 2 }),
    agents: [{ tools: ["deep_research"] }],
    script: [
      call("deep_research", { question: QUESTION }),
      say("Looking into it."),
      plan([planStep("Diet", "blue whale diet")]),
      search("blue whale diet"),
      finish(),
      audit(`${site.base}/pages/blue-whale`),
      report("# Diet\n\nBlue whales eat", { finish: "length" }),
      report("# Diet\n\nBlue whales eat krill in", { finish: "length" }),
    ],
  });
  await h.send(QUESTION);
  const done = await finished(h);
  assert.equal(done.status, "completed", done.text);
  const asked = researchRequests(h.requests());
  assert.equal(asked.report.length, 1);
  assert.equal(asked.recovery.length, 1);
  assert.ok(done.text.startsWith("> **Incomplete report.** Local model report reached its output limit before completion.\n\n# Diet\n\nBlue whales eat krill in"), done.text);
});

test("a plan the user dismisses stores Research cancelled.", async (t) => {
  covers(t, "deep-research-mode#cancelled");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: FEATURES,
    options: at(site, { researchPlanApproval: true }),
    agents: [{ tools: ["deep_research"] }],
    client: { questions: true },
    answer: () => ({ cancelled: true }),
    script: [call("deep_research", { question: QUESTION }), say("Looking into it."), plan([planStep("Diet", "blue whale diet")])],
  });
  await h.send(QUESTION);
  const done = await finished(h);
  assert.deepEqual([done.status, done.text], ["cancelled", "Research cancelled."]);
  assert.deepEqual(records(h.sessionEvents(), "finished").map((item) => item.text), ["Research cancelled."]);
  assert.deepEqual(site.queries.page, []);
});

test("stopping the agent while its run waits for the model stores Research cancelled.", async (t) => {
  covers(t, "deep-research-mode#cancelled");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: FEATURES,
    options: at(site),
    agents: [{ tools: ["deep_research"] }],
    script: [call("deep_research", { question: QUESTION }), say("Looking into it."), plan([planStep("Diet", "blue whale diet")]), hang()],
  });
  await h.send(QUESTION);
  await h.requested(4);
  await h.node.stop(h.node.session);
  const done = await finished(h);
  assert.deepEqual([done.status, done.text], ["cancelled", "Research cancelled."]);
});

test("deep_research without a question comes back as Studio's error", async (t) => {
  covers(t, "tool.deep_research:invalid-arguments");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: FEATURES,
    options: at(site),
    agents: [{ tools: ["deep_research"] }],
    script: [call("deep_research", { question: "  " }), say("I need a question.")],
  });
  await h.send("Research.");
  assert.equal(h.lastToolResult().error, true);
  assert.equal(h.lastToolResult().text, "Error: deep_research needs a question to investigate.");
  assert.equal(records(h.sessionEvents(), "started").length, 0);
});

test("a run whose searches all fail stores Research failed with the reason", async (t) => {
  covers(t, "tool.deep_research:failure");
  const site = await startSearchSite(t, { page: "down", encyclopedia: "empty" });
  const h = await harness(t, {
    features: FEATURES,
    options: at(site, { researchMaxSteps: 1 }),
    agents: [{ tools: ["deep_research"] }],
    script: [call("deep_research", { question: QUESTION }), say("Looking into it."), plan([planStep("Diet", "blue whale diet")]), search("blue whale diet")],
  });
  await h.send(QUESTION);
  const done = await finished(h);
  assert.equal(done.status, "failed");
  assert.equal(done.text, "Research failed: `No research step gathered any evidence. Search failed: the search page answered HTTP 503`");
});

test("a second deep_research while a run is under way is refused, and the largest budgets are accepted", async (t) => {
  covers(t, "tool.deep_research:limits", "deep-research-mode.researchMaxSteps:max", "deep-research-mode.researchMaxSources:max", "deep-research-mode.researchReportMaxTokens:max");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: FEATURES,
    options: at(site, { researchMaxSteps: 30, researchMaxSources: 100, researchReportMaxTokens: 65_536 }),
    agents: [{ tools: ["deep_research"] }],
    script: [
      call("deep_research", { question: QUESTION }),
      call("deep_research", { question: "Something else" }),
      say("Looking into it."),
      plan([planStep("Diet", "blue whale diet")]),
      search("blue whale diet"),
      finish(),
      audit(`${site.base}/pages/blue-whale`),
      report("# Diet\n\nKrill."),
    ],
  });
  await h.send(QUESTION);
  assert.equal(h.lastToolResult().error, true);
  assert.match(h.lastToolResult().text, /^Error: Deep Research is already working on a question for this conversation/);
  const done = await finished(h);
  assert.equal(done.status, "completed", done.text);
  assert.equal(records(h.sessionEvents(), "started").length, 1);
  const asked = researchRequests(h.requests());
  assert.match(userText(asked.decision[0]), /Actions remaining after this one: 29/);
  assert.equal(maxTokensOf(asked.report[0]), 65_536);
});
