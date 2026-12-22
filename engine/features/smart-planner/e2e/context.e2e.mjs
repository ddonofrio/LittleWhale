// A planner and contexts: the agent's own is compacted and its planner says where it is; the planner's is never
// compacted, however long the agent's chat; and a session continued in a new node finds its plan.
import assert from "node:assert/strict";
import { covers, fail, hang, overflow, test } from "../../../testing/index.mjs";
import { contextOptions, CORE, recordsOf, smallAgent } from "../../compaction-strategy/e2e/helpers.mjs";
import { call, done, goOn, lastText, letThrough, onClock, ownRequests, plan, plannerRequests, records, reviewIn, say, supervise, toolResults, wholeText, work } from "./scripts.mjs";

const COMPACTING = [...CORE, "checkpoint-reset", "rolling-drop", "compaction-limits-and-refusals"];
const compacting = (own = {}) => ({ features: COMPACTING, options: { ...contextOptions({ "compaction-strategy": { compactionStrategy: "checkpoint" } }, COMPACTING), ...own } });
/** A step whose arguments fill the agent's context. */
const heavy = (name, chars = 6000) => call("write", { file_path: `${name}.txt`, content: `${name} ${"y ".repeat(chars / 2)}` });
const orient = (needed, keep) => call("orient", { needed, ...(keep ? { keep } : {}) });
const compactions = (h, session) => recordsOf(h, "compaction-strategy", session).filter((record) => record.changed);
const orientations = (h, session) => records(h, "told", session).filter((record) => record.what === "orientation");

test("after each compaction the agent's next request ends with where it is", async (t) => {
  covers(t, "smart-planner#oriented-after-compaction", "smart-planner#called-out-of-turn");
  const h = await supervise(t, {
    lead: [work("a"), done("a.txt is there"), heavy("one"), heavy("two"), heavy("three"), heavy("four"), heavy("five"), done("b"), done("c"), say("All is made.")],
    planner: [plan(["One", "Two", "Three"], { goal: "Three things stand." }), orient("You were on two.txt.", "Use blue."), orient("You were on four.txt.")],
  }, { agents: [smallAgent({ tools: ["write"], contextWindow: 6000 })], ...compacting() });
  assert.equal((await h.send("Make three things.")).text, "All is made.");
  assert.ok(compactions(h).length >= 2, `it compacted ${compactions(h).length} times`);
  assert.equal(orientations(h).length, compactions(h).length, "one orientation for each");
  const [first] = orientations(h);
  assert.equal(first.message, [
    "Part of your earlier conversation was cleared to make room. This is where you are.",
    "",
    "The goal: Three things stand.",
    "",
    "Already finished:",
    "- One (a.txt is there)",
    "",
    "What you need to go on: You were on two.txt.",
    "",
    "Keep to this: Use blue.",
    "",
    "Your current task (task 2 of 3): Two. Do two and see that it works.",
    "When its result is there, call task_done.",
  ].join("\n"));
  const own = ownRequests(h);
  for (const { message } of orientations(h)) assert.equal(own.filter((request) => lastText(request) === message).length, 1);
  // The compaction, the planner's request, and the agent's oriented one follow each other.
  const events = h.sessionEvents().map((event) => (event.type.endsWith("compaction-strategy") && event.data.changed ? "compacted" : event.data?.what === "orientation" ? "oriented" : event.type === "step/start" ? "step" : null)).filter(Boolean);
  assert.equal(events[events.indexOf("compacted") + 1], "oriented");
  assert.equal(events[events.indexOf("compacted") + 2], "step");
  const review = plannerRequests(h)[1];
  assert.match(reviewIn(review), /agent called write: .*one\.txt/, "its planner still reads what the agent forgot");
});

test("after a compaction a subagent still has its brief, once, and is told where it is, also when its planner fails", async (t) => {
  covers(t, "smart-planner#oriented-after-compaction");
  const h = await supervise(
    t,
    {
      lead: [call("subagent", { description: "a part", agent: "coder", prompt: "Build the harbour with six piers." }), say("Built.")],
      others: { coder: [work("a"), heavy("one"), heavy("two"), heavy("three"), heavy("four"), done("built"), say("Six piers stand.")] },
      plannersOf: { coder: [plan(["Piers"]), fail(400, { message: "away" })] },
    },
    {
      ...compacting({ subagents: { maxDepth: 1 } }),
      features: [...COMPACTING, "subagents", "agent-messaging"],
      agents: [{ tools: ["subagent"] }, smallAgent({ id: "coder", tools: ["write"], contextWindow: 6000 })],
      swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: null, stopOthers: false } },
    },
  );
  await h.send("I want a harbour.");
  const session = h.eventsOf("agent").find((event) => event.agentId === "coder" && event.change === "started").session;
  assert.ok(compactions(h, session).length >= 1);
  const [first] = orientations(h, session);
  assert.match(first.message, /\n\nThe goal: The work is done\.\n\nYour current task \(task 1 of 1\): Piers\./);
  assert.equal(first.planned, false);
  // The strategy keeps the brief or takes it; the orientation gives it again only in the second case.
  const oriented = ownRequests(h, "coder").filter((request) => wholeText(request).includes(first.message));
  assert.ok(oriented.length);
  for (const request of oriented) assert.equal(wholeText(request).split("Build the harbour with six piers.").length - 1, 1);
  assert.match(toolResults(ownRequests(h).at(-1))[0].text, /Six piers stand\./);
});

test("a request the provider found too long is sent again with the agent told where it is", async (t) => {
  covers(t, "smart-planner#oriented-in-the-same-step");
  const h = await supervise(t, {
    lead: [work("a"), heavy("one", 8400), heavy("two", 8400), overflow(), done("made"), say("Made.")],
    planner: [plan(["One"]), orient("You were on two.txt.")],
  }, { agents: [smallAgent({ tools: ["write"], contextWindow: 6000 })], ...compacting({ "compaction-triggers": { autoCompact: true, thresholdPercent: 95, overflowRetries: 2 } }) });
  await h.send("Make it.");
  assert.equal(compactions(h).length, 1);
  // The runtime repeats the working directory after a compaction, so it is not the very last message here.
  assert.match(wholeText(ownRequests(h)[4]), /Part of your earlier conversation was cleared[\s\S]*What you need to go on: You were on two\.txt\.[\s\S]*Your current task \(task 1 of 1\): One\./);
  assert.equal(orientations(h).length, 1);
});

test("a chat longer than the planner's window reaches it without its oldest messages", async (t) => {
  covers(t, "smart-planner#planner-fits-window", "smart-planner.plannerWindowTokens:min", "smart-planner.plannerResultChars:max", "smart-planner.plannerReplyTokens:min");
  const { mount, at } = await onClock(t);
  const h = await supervise(t, {
    options: { plannerWindowTokens: 8000, plannerReplyTokens: 1000, plannerResultChars: 100_000 },
    lead: [work("a"), ...["one", "two", "three", "four", "five"].map((name) => heavy(name, 8000)), at("10:10", heavy("six", 8000)), done("made"), say("Made.")],
    planner: [plan(["One"]), goOn()],
  }, { mount });
  await h.send("Make it all.");
  const review = plannerRequests(h)[1];
  const text = reviewIn(review);
  assert.match(text, /\n# What it was asked\n\nMake it all\.\n\n# Its chat\n\n\(Its \d+ oldest messages are left out; the plan below says what came of them\.\)/);
  assert.match(text, /six\.txt/);
  assert.doesNotMatch(text, /one\.txt/);
  const { shown } = records(h, "review")[1];
  assert.ok(shown.dropped > 0 && shown.tokens <= 8000 - 1000, JSON.stringify(shown));
  assert.ok(wholeText(review).length / 4 < 7000);
  assert.ok(h.requests().every((request) => !/summar/i.test(wholeText(request).slice(0, 400))), "nothing was compacted for it");
});

test("a prompt the provider finds too long is sent again with half the chat", async (t) => {
  covers(t, "smart-planner#planner-fits-window");
  const { mount, at } = await onClock(t);
  const h = await supervise(t, { lead: [work("a"), heavy("one", 4000), at("10:10", heavy("two", 4000)), done("made"), say("Made.")], planner: [plan(["One"]), overflow(), goOn()] }, { mount });
  await h.send("Make it.");
  const [, long, short] = plannerRequests(h);
  assert.ok(reviewIn(short).length <= reviewIn(long).length);
  assert.deepEqual(records(h, "review").map((record) => [record.why, record.error, record.requests]), [["start", null, 1], ["minutes", null, 2], ["delivery", null, 1]]);
});

test("a session continued in a new node finds its goal, its tasks, and the current one", async (t) => {
  covers(t, "smart-planner#found-after-restart");
  const h = await supervise(t, {
    lead: [work("a"), done("one stands"), hang(), work("b"), done("two stands"), say("Both stand.")],
    planner: [plan(["One", "Two"], { goal: "Two things stand." }), goOn(), letThrough()],
  });
  void h.send("Make two things.");
  await h.requested(4);
  const session = h.node.session;
  await h.node.close();
  const again = await h.open({ session });
  assert.equal((await again.send("Go on.")).text, "Both stand.");
  const delivery = plannerRequests(h).at(-1);
  assert.match(reviewIn(delivery), /\n# What it was asked\n\nMake two things\.\n\nThen: Go on\.\n\n# Its chat\n\nuser: Make two things\./, "what was asked and the chat before");
  assert.match(reviewIn(delivery), /Goal: Two things stand\.\nTasks:\n1\. \[done\] One -> one stands\n2\. \[done\] Two -> two stands/);
  assert.match(toolResults(ownRequests(h).at(-1)).at(-1).text, /^Done: Two\./, "and the current task was the second");
});

test("a node closed while an agent is reviewed leaves nothing hanging", async (t) => {
  const h = await supervise(t, { lead: [work("a")], planner: [hang()] });
  void h.send("Make it.");
  await h.requested(2);
  await h.node.close();
});
