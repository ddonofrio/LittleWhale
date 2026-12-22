// A planner's own requests: which model they go to, what they carry, how long they are waited for, and how often they
// are sent again; and that every option takes its largest value.
import assert from "node:assert/strict";
import { covers, fail, hang, harness, test } from "../../../testing/index.mjs";
import { withClock, testClock } from "../../date-time/e2e/clock.mjs";
import smartPlanner from "../feature.mjs";
import { call, done, FROM_THE_START, goOn, isPlanner, jobOf, ownRequests, plan, plannerRequests, records, reviewIn, routesOf, say, supervise, toolNames, toolResults, work } from "./scripts.mjs";

const bodies = (h) => plannerRequests(h).map((request) => request.body);

test("a planner's request offers its tools freely, with no limit on its reply, whatever the agent's step limit says", async (t) => {
  covers(t, "smart-planner.plannerThinking:on", "smart-planner.plannerReplyTokens:typical", "smart-planner.plannerWindowTokens:typical", "smart-planner.plannerResultChars:typical");
  const h = await supervise(
    t,
    { lead: [work("a"), say("Made.")], planner: [plan([])], options: { answersRefusedByRule: 0 } },
    { features: ["step-limit", "output-token-cap", "reasoning", "sampling"], options: { "step-limit": { maxSteps: 1, stepCounting: "tool-rounds", stepLimitAction: "final-pass" }, "output-token-cap": { maxOutputTokens: 500 }, reasoning: { thinkingDefault: "on" } } },
  );
  await h.send("Make it.");
  assert.equal(ownRequests(h)[1].body.tool_choice, "none", "the agent is at its last step");
  for (const body of bodies(h)) {
    assert.ok(body.tools.length > 1);
    assert.notEqual(body.tool_choice, "none");
    assert.deepEqual(["max_tokens", "max_completion_tokens"].filter((field) => field in body), []);
    assert.equal(body.chat_template_kwargs?.enable_thinking, true);
  }
  assert.equal(ownRequests(h)[1].body.max_tokens ?? ownRequests(h)[1].body.max_completion_tokens, 500, "and the agent's own request keeps its limit");
});

test("with its thinking off, only the planner's requests turn the model's thinking off", async (t) => {
  covers(t, "smart-planner.plannerThinking:off");
  const h = await supervise(t, { options: { plannerThinking: false }, lead: [work("a"), done("x"), say("Made.")], planner: [plan(["One"])] }, { features: ["reasoning"], options: { reasoning: { thinkingDefault: "on" } } });
  await h.send("Make it.");
  assert.deepEqual(bodies(h).map((body) => body.chat_template_kwargs.enable_thinking), [false, false]);
  assert.deepEqual(ownRequests(h).map((request) => request.body.chat_template_kwargs.enable_thinking), [true, true, true]);
});

test("a harness with an auxiliary model plans with it", async (t) => {
  const h = await harness(t, {
    features: ["agent-definition", "smart-planner", "auxiliary-model"],
    agents: [{ tools: ["write"] }, { id: "small" }],
    options: { "smart-planner": { smartPlanner: true, ...FROM_THE_START }, "auxiliary-model": { auxiliaryModel: "scripted/small" } },
    routes: routesOf({ agent: { lead: [work("a"), done("x"), say("Made.")] }, planner: { small: [plan(["One"])] } }),
  });
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.ok(!h.requests("lead").some(isPlanner));
  assert.equal(h.requests("small").length, 2);
});

test("only the agents with a planner have one", async (t) => {
  covers(t, "smart-planner.smartPlanner:per-agent");
  const h = await harness(t, {
    features: ["agent-definition", "subagents", "agent-messaging", "smart-planner"],
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["write"] }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: null, stopOthers: false } },
    options: { "smart-planner": { smartPlanner: true, ...FROM_THE_START } },
    agentOptions: { lead: { "smart-planner": { smartPlanner: false } } },
    routes: routesOf({ agent: { lead: [call("subagent", { description: "x", agent: "coder", prompt: "Build it." }), say("Built.")], coder: [work("a"), call("leave_pending", { item: "a key", blocks_task: false }), done("built"), say("It stands.")] }, planner: { coder: [plan(["One"])] } }),
  });
  assert.equal((await h.send("Build it.")).text, "Built.");
  assert.deepEqual(toolNames(h.requests()[0]), ["subagent"]);
  assert.equal(plannerRequests(h).length, 0);
  assert.match(toolResults(h.requests()[1])[0].text, /coder-1 leaves this to you\.\n\nWaiting for you:\n- a key$/, "one without a planner still reads what is left to it");
  assert.deepEqual(plannerRequests(h, "coder").map(jobOf), ["keep the plan true to the work", "may the agent deliver?"]);
});

test("a planner's request that fails is sent again, and the agent never knows", async (t) => {
  covers(t, "smart-planner.plannerRetries:typical");
  const h = await supervise(t, { options: { plannerRetries: 1 }, lead: [work("a"), done("x"), say("Made.")], planner: [fail(503, { message: "loading" }), plan(["One"])] });
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.deepEqual(records(h, "review").map((record) => [record.error, record.requests]), [[null, 2], [null, 1]]);
});

test("a review that takes too long is given up, and the agent goes on", async (t) => {
  covers(t, "smart-planner.plannerTimeoutMinutes:min", "smart-planner.plannerTimeoutMinutes:typical");
  const clock = await testClock(t, "2026-12-22T10:00:00Z");
  const h = await supervise(t, { options: { plannerTimeoutMinutes: 1 }, lead: [work("a"), work("b"), done("x"), say("Made.")], planner: [hang(), plan(["One"])] }, { mount: withClock(smartPlanner, clock.path, { minuteMs: 200 }) });
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.equal(records(h, "review")[0].error, "it took more than 1 minutes");
});

test("a planner's mistakes come back to it, and it corrects them", async (t) => {
  covers(t, "smart-planner.plannerResultChars:min");
  const h = await supervise(t, {
    options: { plannerResultChars: 100 },
    lead: [call("write", { file_path: "a.txt", content: "z".repeat(5000) }), done("x"), say("Made.")],
    planner: [call("write_tasks", { tasks: [] }), call("mark_task", { task: 7, status: "done", outcome: "x" }), call("write", { file_path: "x", content: "y" }), plan(["One"])],
  });
  await h.send("Make it.");
  const answers = toolResults(plannerRequests(h)[3]).map((result) => result.text);
  assert.match(answers[0], /^tasks has to be a list with at least one item/);
  assert.equal(answers[1], "There are no tasks yet. Write them with write_tasks.");
  assert.match(answers[2], /^There is no tool write here\. Your tools are: set_goal, write_tasks/);
  assert.ok(!reviewIn(plannerRequests(h)[0]).includes("z".repeat(101)));
  assert.equal(h.sessionEvents().filter((event) => event.type === "tool/call" && event.data.name !== "write" && event.data.name !== "task_done").length, 0, "a planner's calls are not the agent's");
});

test("every option takes its largest value, and no limit where it has none", async (t) => {
  covers(
    t,
    "smart-planner.reviewAfterCalls:max", "smart-planner.reviewAfterMinutes:max", "smart-planner.longestUnreviewedCalls:max", "smart-planner.longestUnreviewedMinutes:max", "smart-planner.answersRefusedByRule:max",
    "smart-planner.answersWithoutWork:max", "smart-planner.callsBeforeSplit:max", "smart-planner.correctionsBeforeSplit:max", "smart-planner.plannerWindowTokens:max", "smart-planner.plannerReplyTokens:max",
    "smart-planner.plannerRetries:max", "smart-planner.plannerTimeoutMinutes:max", "smart-planner.plannerTimeoutMinutes:unlimited",
  );
  const largest = Object.fromEntries(smartPlanner.options.filter((option) => option.kind === "number").map((option) => [option.id, option.max]));
  for (const options of [largest, { ...largest, plannerTimeoutMinutes: null }]) {
    const h = await supervise(t, { options, lead: [work("a"), done("x"), say("Made.")], planner: [plan(["One"]), goOn()] });
    h.model.requests.length = 0;
    const answer = await h.send("Make it.");
    assert.match(answer.text, /^Made\./);
  }
});
