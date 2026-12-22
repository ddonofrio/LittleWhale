// Work that is too much for one launched agent goes back to the agent that launched it: the tasks its planner writes
// beyond the most an agent has, and all of it when its context was compacted too often, of which it is warned each time
// before. The lead, which nobody launched, keeps all it has.
import assert from "node:assert/strict";
import { covers, fail, overflow, test } from "../../../testing/index.mjs";
import { recordsOf, smallAgent } from "../../compaction-strategy/e2e/helpers.mjs";
import { call, calls, compacting, done, heavy, lastText, launch, letThrough, onClock, ownRequests, plan, plannerRequests, records, resultsOf, reviewIn, say, sessionOf, smallTeam, supervise, task, team, toolResults, wholeText, work } from "./scripts.mjs";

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

/** As many compactions in a turn as it takes, as Mini Coder has it. */
const UNBOUND = { "compaction-limits-and-refusals": { compactionAttempts: null, whenContextCannotFit: "sendAnyway", refuseToolCallsWithoutRoom: false } };
const heavies = (count) => Array.from({ length: count }, (_, index) => heavy(`h${index}`));
const compactions = (h, session) => recordsOf(h, "compaction-strategy", session).filter((record) => record.changed).length;
const warnings = (h, session) => records(h, "told", session).filter((record) => record.what === "compacted");
const endOf = (h, session) => h.sessionEvents(session).findLast((event) => event.type === "turn/end").data.reason.kind;
const WARNED = (times) => `Your context has been compacted ${times}: this work is very big for one agent, and it is taking too long. Consider whether you can finish it. If you cannot, give it back to whoever launched you: answer now with what you have done, ask for the rest to be split, and leave what is left with leave_pending.`;
const STOPPED = (times) => `This work was too much for one subagent: its context was compacted ${times} and it could not finish, so it was stopped.`;
const UNDIVIDED = (what) => `What is left was not divided. This is ${what}, which may be out of date: some of it may be done already. Launch what is really left again divided into small pieces, a fresh subagent for each:`;
/** A coder that works until its context was compacted twice, then does what the steps say. */
const untilTwice = (...then) => {
  let twice = false;
  return Array.from({ length: 30 }, (_, index) => (request) => {
    twice ||= wholeText(request).includes(WARNED("twice"));
    return twice ? then.shift() : heavy(`h${index}`);
  });
};

test("a launched agent compacted once and twice reads the warning each time after where it is, its planner knows, and it goes on", async (t) => {
  covers(t, "smart-planner#warned-at-compaction", "smart-planner#planner-knows-compactions", "smart-planner.compactionsBeforeReturn:typical");
  const h = await smallTeam(t, {
    lead: [launch("coder", "Build the walls."), say("Good.")],
    others: { coder: untilTwice(done("made"), say("The walls stand.")) },
    plannersOf: { coder: [plan(["Walls"]), call("orient", { needed: "North is up." }), call("orient", { needed: "South is up." }), letThrough()] },
  });
  await h.send("Walls, please.");
  const session = sessionOf(h, "coder");
  assert.equal(compactions(h, session), 2);
  assert.deepEqual(warnings(h, session).map((record) => [record.compactions, record.message]), [[1, WARNED("once")], [2, WARNED("twice")]]);
  const told = ownRequests(h, "coder").map(lastText).filter((text) => text.startsWith("Part of your earlier conversation was cleared"));
  assert.equal(told.length, 2);
  assert.ok(told[0].includes("What you need to go on: North is up.") && told[0].endsWith(`call task_done.\n\n${WARNED("once")}`), told[0]);
  assert.ok(told[1].endsWith(`\n\n${WARNED("twice")}`));
  const [, first, second, delivery] = plannerRequests(h, "coder");
  assert.deepEqual(first.body.tools.map((tool) => tool.function.name), ["orient", "split_work"]);
  assert.match(reviewIn(first), /Its context has been compacted once, which shows very big work\. At 3 compactions it is stopped[\s\S]*call split_work instead\.$/);
  for (const review of [second, delivery]) assert.match(reviewIn(review), /Its context has been compacted twice, /);
  assert.match(resultsOf(h)[0], /^<task id="coder-1" state="completed">[\s\S]*The walls stand\./);
});

test("at the third compaction a launched agent is stopped, and its parent reads what its planner says is done by then and left, not the plan", async (t) => {
  covers(t, "smart-planner#goes-back-after-compactions");
  const h = await smallTeam(t, {
    lead: [launch("coder", "Build the walls."), say("I will split it.")],
    others: { coder: [work("a"), done("dug"), ...heavies(30)] },
    plannersOf: { coder: [plan(["Dig", "North", "South"]), call("orient", { needed: "x" }), call("orient", { needed: "x" }), call("give_back", { done: "The ground is dug.\nThe north wall stands in h0.txt.", parts: ["South wall, west half, in south.txt.", "South wall, east half, in south.txt."] })] },
  });
  assert.equal((await h.send("Walls, please.")).text, "I will split it.");
  const session = sessionOf(h, "coder");
  assert.equal(compactions(h, session), 3);
  assert.equal(warnings(h, session).length, 2);
  assert.equal(endOf(h, session), "aborted");
  assert.equal(resultsOf(h)[0], [
    '<task id="coder-1" state="stopped">', STOPPED("3 times"), "Finished before that:", "- The ground is dug.", "- The north wall stands in h0.txt.", "Launch what is left again, split: a fresh subagent for each part.",
    "- South wall, west half, in south.txt.", "- South wall, east half, in south.txt.", "</task>",
  ].join("\n"));
  const requests = plannerRequests(h, "coder");
  assert.equal(requests.length, 4, "the plan, two orientations, and one request in place of the third");
  assert.deepEqual(requests.at(-1).body.tools.map((tool) => tool.function.name), ["give_back"]);
  assert.match(reviewIn(requests.at(-1)), /agent called write: .*h0\.txt[\s\S]*\[current, [^\]]*\] North[\s\S]*\[open\] South/, "it reads the chat and the plan's open tasks");
  const [split] = records(h, "split", session);
  assert.deepEqual([split.compactions, split.parts.length], [3, 2]);
  assert.ok(h.eventsOf("notice").some((event) => /^coder-1 was stopped: its context was compacted 3 times, so its work is too much for one agent\./.test(event.text)));
});

test("when the planner fails at the third compaction, the parent reads the plan's tasks, that they may be out of date, and that they are to be divided", async (t) => {
  covers(t, "smart-planner#undivided-when-planner-fails");
  const h = await smallTeam(t, {
    lead: [launch("coder", "Build the walls."), say("I will split it.")],
    others: { coder: [work("a"), done("dug"), ...heavies(30)] },
    plannersOf: { coder: [plan(["Dig", "North", "South"]), call("orient", { needed: "x" }), call("orient", { needed: "x" }), fail(400, { message: "broken" })] },
  });
  assert.equal((await h.send("Walls, please.")).text, "I will split it.");
  assert.equal(plannerRequests(h, "coder").length, 4, "it is asked once");
  assert.ok(resultsOf(h)[0].endsWith(`Finished before that:\n- Dig (dug)\n${UNDIVIDED("its plan as it was last written")}\n${item("North")}\n${item("South")}\n</task>`), resultsOf(h)[0]);
});

test("with one open task the planner divides what is left, and when it fails the parent reads the task and is asked to divide it", async (t) => {
  covers(t, "smart-planner#goes-back-after-compactions", "smart-planner#undivided-when-planner-fails", "smart-planner.compactionsBeforeReturn:min");
  const run = async (answer) => {
    const h = await smallTeam(t, {
      options: { compactionsBeforeReturn: 1 },
      lead: [launch("coder", "Build the walls."), say("I will split it.")],
      others: { coder: heavies(30) },
      plannersOf: { coder: [plan(["Walls"]), answer] },
    });
    await h.send("Walls, please.");
    assert.equal(warnings(h, sessionOf(h, "coder")).length, 0, "it is stopped at the first");
    return h;
  };
  const divided = await run(call("give_back", { done: "The floor is in floor.txt.", parts: ["North on floor.txt", "South on floor.txt"] }));
  assert.equal(resultsOf(divided)[0], ['<task id="coder-1" state="stopped">', STOPPED("once"), "Finished before that:", "- The floor is in floor.txt.", "Launch what is left again, split: a fresh subagent for each part.", "- North on floor.txt", "- South on floor.txt", "</task>"].join("\n"));
  const review = plannerRequests(divided, "coder").at(-1);
  assert.deepEqual(review.body.tools.map((tool) => tool.function.name), ["give_back"]);
  assert.match(reviewIn(review), /agent called write: .*h0\.txt[\s\S]*The agent's context was compacted once and it has not finished, so it is stopped\.$/);
  const whole = await run(fail(400, { message: "broken" }));
  assert.ok(resultsOf(whole)[0].endsWith(`${UNDIVIDED("its plan as it was last written")}\n${item("Walls")}\n</task>`), resultsOf(whole)[0]);
});

test("a launched agent whose planner has not started is warned and stopped all the same, and its brief goes back when nothing divides it", async (t) => {
  covers(t, "smart-planner#warned-at-compaction", "smart-planner#goes-back-after-compactions", "smart-planner#undivided-when-planner-fails");
  const h = await smallTeam(t, {
    options: { plannerStartsAfterMinutes: null, plannerStartsAfterCalls: null, compactionsBeforeReturn: 2 },
    lead: [launch("coder", "Build the walls."), done("x"), say("I will split it.")],
    others: { coder: heavies(30) },
    plannersOf: { coder: [fail(400, { message: "broken" })] },
  });
  await h.send("Walls, please.");
  assert.equal(ownRequests(h, "coder").filter((request) => lastText(request) === WARNED("once")).length, 1, "the warning alone, as there is no plan");
  assert.ok(resultsOf(h)[0].endsWith(`Nothing of it was reported finished; some may be there already.\n${UNDIVIDED("what it was asked")}\n- Build the walls.\n</task>`), resultsOf(h)[0]);
});

test("a warned agent that answers with tasks open is judged, and what it leaves and what is open reach its parent", async (t) => {
  covers(t, "smart-planner#gives-back-itself");
  const h = await smallTeam(t, {
    lead: [launch("coder", "Build the walls."), say("I will split it.")],
    others: { coder: untilTwice(call("leave_pending", { item: "The south wall, in south.txt.", blocks_task: false }), say("The north wall stands. Split the rest, please.")) },
    plannersOf: { coder: [plan(["North", "South"]), call("orient", { needed: "x" }), call("orient", { needed: "x" }), letThrough(), letThrough()] },
  });
  await h.send("Walls, please.");
  assert.equal(records(h, "held", sessionOf(h, "coder")).length, 0);
  assert.match(reviewIn(plannerRequests(h, "coder")[3]), /it was told that it may give back what it cannot finish, to be split\. When its answer does that, let it through: what is open is given as not finished\.$/);
  assert.match(resultsOf(h)[0], /Split the rest, please\.\n<\/task_result>\n<\/task>\n\ncoder-1 leaves this to you\.\n\nWaiting for you:\n- The south wall, in south\.txt\.\n\nNot finished:\n- North\n- South$/);
});

test("a planner may split the work right after a compaction", async (t) => {
  covers(t, "smart-planner#planner-knows-compactions", "smart-planner#splits-work");
  const h = await smallTeam(t, {
    lead: [launch("coder", "Build the walls."), say("I will split it.")],
    others: { coder: heavies(30) },
    plannersOf: { coder: [plan(["Walls"]), call("split_work", { why: "Two long walls.", done: "The ground is dug in h0.txt.", parts: ["North", "South"] })] },
  });
  await h.send("Walls, please.");
  const session = sessionOf(h, "coder");
  assert.deepEqual([compactions(h, session), warnings(h, session).length, endOf(h, session)], [1, 0, "aborted"]);
  assert.match(resultsOf(h)[0], /so its planner stopped it\. Two long walls\.\nFinished before that:\n- The ground is dug in h0\.txt\.\n[^\n]*\n- North\n- South\n<\/task>$/);
});

test("a compaction in the middle of a step counts too, and stops the agent before its request is sent again", async (t) => {
  covers(t, "smart-planner#goes-back-after-compactions");
  const h = await smallTeam(t, {
    options: { compactionsBeforeReturn: 1 },
    lead: [launch("coder", "Build the walls."), say("I will split it.")],
    others: { coder: [work("a"), heavy("one", 8400), heavy("two", 8400), overflow()] },
    plannersOf: { coder: [plan(["North", "South"]), call("give_back", { done: "", parts: ["North", "South"] })] },
  }, { "compaction-triggers": { autoCompact: true, thresholdPercent: 95, overflowRetries: 2 } });
  assert.equal((await h.send("Walls, please.")).text, "I will split it.");
  const session = sessionOf(h, "coder");
  assert.deepEqual([compactions(h, session), endOf(h, session), ownRequests(h, "coder").length], [1, "aborted", 4]);
  assert.ok(resultsOf(h)[0].includes(STOPPED("once")));
});

test("the lead goes on after three compactions, and is not warned", async (t) => {
  covers(t, "smart-planner#lead-compacts-on");
  const h = await supervise(t, { lead: [...heavies(12), done("made"), say("Made.")], planner: [plan(["One"])] }, { agents: [smallAgent({ tools: ["write"], contextWindow: 6000 })], ...compacting(UNBOUND) });
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.ok(compactions(h) >= 3, `it compacted ${compactions(h)} times`);
  assert.equal(warnings(h).length, 0);
  assert.ok(plannerRequests(h).every((request) => !/has been compacted|split_work/.test(JSON.stringify(request.body))));
});

test("with no limit a launched agent goes on after three compactions, and is not warned", async (t) => {
  covers(t, "smart-planner.compactionsBeforeReturn:unlimited");
  const h = await smallTeam(t, {
    options: { compactionsBeforeReturn: null },
    lead: [launch("coder", "Build the walls."), say("Good.")],
    others: { coder: [...heavies(12), done("made"), say("The walls stand.")] },
    plannersOf: { coder: [plan(["Walls"])] },
  }, UNBOUND);
  await h.send("Walls, please.");
  const session = sessionOf(h, "coder");
  assert.ok(compactions(h, session) >= 3, `it compacted ${compactions(h, session)} times`);
  assert.equal(warnings(h, session).length, 0);
  assert.match(resultsOf(h)[0], /The walls stand\.\n<\/task_result>\n<\/task>$/);
});
