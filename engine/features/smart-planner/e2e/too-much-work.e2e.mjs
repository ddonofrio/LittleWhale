// Work that is too much for one launched agent goes back to the agent that launched it: the tasks its planner writes
// beyond the most an agent has. The lead, which nobody launched, keeps all it has.
import assert from "node:assert/strict";
import { covers, test } from "../../../testing/index.mjs";
import { calls, done, launch, letThrough, onClock, ownRequests, plan, plannerRequests, records, resultsOf, reviewIn, say, sessionOf, supervise, task, team, toolResults, wholeText, work } from "./scripts.mjs";

const titles = (count, from = 1) => Array.from({ length: count }, (_, index) => `Task ${index + from}`);
const MORE = (name) => `This was more work than one agent takes. ${name} did what its answer says; each of these is still to do, and is for a fresh agent:`;
const item = (title) => `- ${title}. Do ${title.toLowerCase()} and see that it works.`;
const add = (...names) => calls([{ name: "add_tasks", args: { tasks: names.map((name) => task(name)) } }, { name: "finish_review", args: {} }]);

test("a launched agent whose planner writes 14 tasks keeps the first ten and works on, and its parent reads the other four", async (t) => {
  covers(t, "smart-planner#too-many-tasks-go-back", "smart-planner.mostOpenTasks:typical");
  const h = await team(t, {
    lead: [work("plan"), launch("coder", "Do the fourteen."), launch("coder", "Do task 11."), done("made"), say("Done so far.")],
    planner: [plan(["All"])],
    others: { coder: [work("a"), ...titles(10).map((title) => done(title)), say("Ten are done."), say("Eleven.")] },
    plannersOf: { coder: [plan(titles(14)), letThrough()] },
  }, { agents: [{ tools: ["write", "subagent"] }, { id: "coder", tools: ["write"] }, { id: "tester", tools: ["write"] }] });
  assert.equal((await h.send("Fourteen things, please.")).text, "Done so far.");
  assert.ok(resultsOf(h)[1].endsWith(`Ten are done.\n</task_result>\n</task>\n\ncoder-1 leaves this to you.\n\n${MORE("coder-1")}\n${titles(4, 11).map(item).join("\n")}`), resultsOf(h)[1]);

  const session = sessionOf(h, "coder");
  assert.equal(h.sessionEvents(session).findLast((event) => event.type === "turn/end").data.reason.kind, "completed", "it was not stopped");
  const own = ownRequests(h, "coder").slice(0, 12);
  assert.match(wholeText(own[1]), /Your current task \(task 1 of 10\): Task 1\./);
  assert.ok(own.every((request) => !/Task 11|went back/i.test(wholeText(request))), "the agent is told nothing of it");
  const [first, delivery] = plannerRequests(h, "coder");
  assert.equal(plannerRequests(h, "coder").length, 2, "the plan costs no request more");
  assert.ok(reviewIn(first).length);
  assert.match(reviewIn(delivery), /10\. \[done\] Task 10 -> Task 10\nWent back to whoever launched it, for fresh agents\. Not this agent's work any more, and not missing from its answer:\n- Task 11\n- Task 12\n- Task 13\n- Task 14\n/);
  assert.match(records(h, "review", session)[0].text, /wrote 14 tasks: [^|]*; went back to whoever launched it: Task 11; Task 12; Task 13; Task 14 \|/);
  const last = reviewIn(plannerRequests(h).at(-1));
  assert.ok(last.includes(`${MORE("coder-1")}\n${item("Task 11")}`), "the parent's planner reads it too");
  assert.doesNotMatch(last, /\[blocked\]/, "as new work, which blocks nothing");
});

test("the lead keeps every task its planner writes", async (t) => {
  covers(t, "smart-planner#lead-keeps-its-tasks");
  const h = await supervise(t, { lead: [work("a"), ...titles(14).map((title) => done(title)), say("All are done.")], planner: [plan(titles(14))] });
  assert.equal((await h.send("Fourteen things.")).text, "All are done.");
  assert.match(toolResults(ownRequests(h).at(-1))[1].text, /\(task 2 of 14\)/);
});

test("with a full plan, tasks added later go back, and stay gone when room opens", async (t) => {
  covers(t, "smart-planner#gone-back-stays-gone", "smart-planner.mostOpenTasks:min");
  const { mount, at } = await onClock(t);
  const h = await team(t, {
    options: { mostOpenTasks: 1 },
    lead: [launch("coder", "Do it."), say("Good.")],
    others: { coder: [work("a"), at("10:10", work("b")), done("one"), say("One is done.")] },
    plannersOf: { coder: [plan(["One"]), add("Two"), calls([{ name: "add_tasks", args: { tasks: [task("Two")] } }, { name: "let_through", args: {} }]), letThrough()] },
  }, { mount });
  await h.send("Do it.");
  const requests = plannerRequests(h, "coder");
  assert.deepEqual(records(h, "review", sessionOf(h, "coder")).map((review) => review.why), ["start", "minutes", "delivery"]);
  assert.match(toolResults(requests.at(-1)).at(-2).text, /^Not taken, as they went back to whoever launched this agent, for fresh agents: Two\. No task is open now\.$/);
  assert.ok(resultsOf(h)[0].endsWith(`${MORE("coder-1")}\n${item("Two")}`), "given once");
});

test("with no limit a launched agent keeps all its tasks", async (t) => {
  covers(t, "smart-planner.mostOpenTasks:unlimited");
  const h = await team(t, {
    options: { mostOpenTasks: null },
    lead: [launch("coder", "Do the fourteen."), say("Good.")],
    others: { coder: [work("a"), ...titles(14).map((title) => done(title)), say("All are done.")] },
    plannersOf: { coder: [plan(titles(14))] },
  });
  await h.send("Do them.");
  assert.match(resultsOf(h)[0], /All are done\.\n<\/task_result>\n<\/task>$/);
});

test("an agent that was launched and launches others gets back what is too much for them, and gives back what is too much for it", async (t) => {
  covers(t, "smart-planner#too-many-tasks-go-back");
  const h = await team(t, {
    options: { mostOpenTasks: 2 },
    lead: [launch("coder", "Build it."), say("Good.")],
    others: { coder: [work("a"), launch("tester", "Test it."), done("one"), done("two"), say("Built.")], tester: [work("t"), done("one"), done("two"), say("Tested.")] },
    plannersOf: { coder: [plan(["Walls", "Roof", "Door"])], tester: [plan(["Open", "Close", "Lock"])] },
  }, { options: { subagents: { maxDepth: 2 } } });
  await h.send("Build it.");
  assert.ok(resultsOf(h, "coder")[1].endsWith(`${MORE("tester-1")}\n${item("Lock")}`));
  assert.ok(resultsOf(h)[0].endsWith(`${MORE("coder-1")}\n${item("Door")}`));
  assert.doesNotMatch(resultsOf(h)[0], /Lock/, "each reads what its own agent gave back");
});
