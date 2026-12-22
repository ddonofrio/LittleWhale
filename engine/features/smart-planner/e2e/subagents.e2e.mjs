// Planners of launched agents: each has its own, its plan hangs under the task it was launched for, what it leaves
// reaches the agent that launched it, and work too large for one agent comes back to be split.
import assert from "node:assert/strict";
import { covers, fail, test } from "../../../testing/index.mjs";
import { call, done, launch, letThrough, plan, plannerOf, plannerRequests, records, resultsOf, reviewIn, say, sessionOf, team, work } from "./scripts.mjs";

test("a subagent has a planner of its own, and what it leaves reaches the agent that launched it", async (t) => {
  covers(t, "smart-planner#pending-to-parent", "smart-planner#recorded");
  const h = await team(t, {
    lead: [launch("coder", "Find the shop."), launch("coder", "Build the shop."), done("built"), say("The shop is built.")],
    planner: [plan(["Build the shop"], { goal: "A shop that sells." }), letThrough()],
    others: { coder: [say("It is in shop.txt."), work("shop"), call("leave_pending", { item: "Which prices?", blocks_task: true }), done("made"), say("Built, without prices.")] },
    plannersOf: { coder: [plan(["Prices", "Walls"]), letThrough()] },
  });
  assert.equal((await h.send("I want a shop.")).text, "The shop is built.");
  const [first, second] = resultsOf(h);
  assert.match(first, /It is in shop\.txt\.\n<\/task_result>\n<\/task>$/, "one that only talked leaves nothing");
  assert.match(second, /Built, without prices\.\n<\/task_result>\n<\/task>\n\ncoder-2 leaves this to you\.\n\nWaiting for you:\n- Which prices\?\n\nNot finished:\n- Prices$/);
  const [review] = plannerRequests(h, "coder");
  assert.equal(plannerOf(review), "coder-2");
  assert.match(reviewIn(review), /^# What its work is part of\n\nGoal of lead: A shop that sells\.\nThe task it helps with: Build the shop\n\n# What it was asked\n\nBuild the shop\.\n\n# Its chat\n\nwhoever launched it: /);
  assert.match(reviewIn(plannerRequests(h).at(-1)), /whoever|1\. \[done\] Build the shop -> built/);
});

test("a launched agent's long answer reaches its parent's planner whole, and another tool's long result is cut", async (t) => {
  covers(t, "smart-planner#launched-answer-whole", "smart-planner.plannerResultChars:typical");
  const answer = `Result: PASS. ${"I walked on and looked. ".repeat(125)}I reached the north end.`;
  assert.ok(answer.length > 3000);
  const page = `${"line of the log\n".repeat(200)}the end of the log\n`;
  const h = await team(t, {
    lead: [call("read", { file_path: "log.txt" }), launch("coder", "Go to the north end."), done("reached"), say("It is reached.")],
    planner: [plan(["Reach the north end"]), letThrough()],
    others: { coder: [work("a"), done("reached"), say(answer)] },
    plannersOf: { coder: [plan(["Walk north"]), letThrough()] },
  }, { agents: [{ tools: ["read", "subagent"] }, { id: "coder", tools: ["write"] }, { id: "tester", tools: ["write"] }], files: { "log.txt": page } });
  assert.equal((await h.send("Is the north end reached?")).text, "It is reached.");
  assert.ok(resultsOf(h)[0].includes("the end of the log"), "the lead itself reads the whole file");
  const review = reviewIn(plannerRequests(h).at(-1));
  assert.ok(review.includes(`<task_result>\n${answer}\n</task_result>`), "the answer is whole");
  assert.ok(review.includes("line of the log"));
  assert.ok(!review.includes("the end of the log"), "the file is cut");
  assert.ok(reviewIn(plannerRequests(h, "coder").at(-1)).includes(`agent: ${answer}`), "and its own planner judged the whole answer");
});

test("a subagent whose work is too much is stopped, and its parent reads the parts to launch", async (t) => {
  covers(t, "smart-planner#splits-work", "smart-planner.callsBeforeSplit:typical");
  const split = call("split_work", { why: "Each wall takes long.", parts: ["Build the north wall in north.txt", "Build the south wall in south.txt"] });
  const h = await team(t, {
    options: { callsBeforeSplit: 2 },
    lead: [launch("coder", "Build the walls."), launch("coder", "Build the north wall."), launch("coder", "Build the south wall."), say("Both walls stand.")],
    others: { coder: [work("a"), done("dug"), work("b"), work("c"), say("North."), say("South.")] },
    plannersOf: { coder: [plan(["Dig", "Walls"]), split] },
  });
  assert.equal((await h.send("Walls, please.")).text, "Both walls stand.");
  const [stopped, north] = resultsOf(h);
  assert.equal(stopped, [
    '<task id="coder-1" state="stopped">',
    "This work was too much for one subagent, so its planner stopped it. Each wall takes long.",
    "Finished before that:",
    "- Dig (dug)",
    "Launch what is left again, split: a fresh subagent for each part.",
    "- Build the north wall in north.txt",
    "- Build the south wall in south.txt",
    "</task>",
  ].join("\n"));
  assert.match(north, /North\./);
  assert.match(reviewIn(plannerRequests(h, "coder")[1]), /The agent has made 2 tool calls on its current task\. That is a lot for one task\. Decide whether its work is too much for one agent\./);
  const session = sessionOf(h, "coder");
  assert.equal(records(h, "split", session).length, 1);
  assert.equal(h.sessionEvents(session).findLast((event) => event.type === "turn/end").data.reason.kind, "aborted");
  assert.ok(h.eventsOf("notice").some((event) => /^coder-1 was stopped by its planner/.test(event.text)));
});

test("a subagent can be split when it wants to deliver", async (t) => {
  const h = await team(t, {
    lead: [launch("coder", "Build the walls."), say("Later.")],
    others: { coder: [work("a"), say("It is a lot.")] },
    plannersOf: { coder: [plan([]), call("split_work", { why: "Two walls.", parts: ["North", "South"] })] },
  });
  await h.send("Walls, please.");
  assert.match(resultsOf(h)[0], /^<task id="coder-1" state="stopped">\n[\s\S]*Nothing of it was reported finished[\s\S]*- North\n- South\n<\/task>$/);
});

test("a subagent that ends in an error still gives what it left, with no offer to resume it", async (t) => {
  const h = await team(t, {
    lead: [launch("coder", "Build it."), say("It failed.")],
    others: { coder: [work("a"), call("leave_pending", { item: "a key", blocks_task: false }), fail(400, { message: "broken" })] },
    plannersOf: { coder: [plan(["One"])] },
  });
  await h.send("Build it.");
  assert.match(resultsOf(h)[0], /^<task id="coder-1" state="error">[\s\S]*<\/task>\n\ncoder-1 leaves this to you\.\n\nWaiting for you:\n- a key$/);
  assert.doesNotMatch(resultsOf(h)[0], /can be resumed/);
});

test("a subagent whose reply was cut goes on, and its parent reads a completed task", async (t) => {
  covers(t, "smart-planner#cut-answer-goes-on");
  const h = await team(t, { lead: [launch("coder", "Build it."), say("Good.")], others: { coder: [work("a"), say("I wi", { finish: "length" }), work("b"), say("Built.")] } });
  await h.send("Build it.");
  assert.match(resultsOf(h)[0], /^<task id="coder-1" state="completed">\n<task_result>\nBuilt\.\n/);
});

test("a subagent's subagent has its own planner, under the task it was launched for", async (t) => {
  covers(t, "smart-planner#nested-plan");
  const h = await team(
    t,
    {
      lead: [launch("coder", "Build it."), say("Built.")],
      others: { coder: [work("a"), launch("tester", "Test a.txt."), done("tested"), say("Built and tested.")], tester: [work("t"), done("ran"), call("leave_pending", { item: "a bigger screen", blocks_task: false }), say("It works.")] },
      plannersOf: { coder: [plan(["Test it"], { goal: "A thing that works." }), letThrough()], tester: [plan(["Run it"]), letThrough()] },
    },
    { options: { subagents: { maxDepth: 2 } } },
  );
  await h.send("Build it.");
  assert.match(reviewIn(plannerRequests(h, "tester")[0]), /Goal of coder-1: A thing that works\.\nThe task it helps with: Test it/);
  assert.match(resultsOf(h, "coder")[1], /tester-1 leaves this to you\.\n\nWaiting for you:\n- a bigger screen$/);
  const plans = h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/smart-planner" && event.data.change?.op === "open").map((event) => [event.data.change.name, event.data.change.serves?.task ?? null]);
  assert.deepEqual(plans, [["lead", null], ["coder-1", null], ["tester-1", 1]], "one tree, in the root's log");
  assert.ok(!/leaves this/.test(resultsOf(h)[0]), "what the tester left is its parent's to pass on");
});

test("a subagent launched in the background tells its parent what it leaves", async (t) => {
  const h = await team(
    t,
    {
      lead: [launch("coder", "Build it."), say("It is under way."), say("I read it."), say("I read it.")],
      others: { coder: [work("a"), call("leave_pending", { item: "a key", blocks_task: false }), say("Built.")] },
    },
    { options: { subagents: { subagentResult: "background" } } },
  );
  await h.send("Build it.");
  await h.seen("session", (event) => event.event.type === "user/message" && /coder-1 leaves this to you\.\n\nWaiting for you:\n- a key/.test(event.event.data.content[0].text));
});
