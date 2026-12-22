// What the plan section of a run shows (public/plan-outline.js), as a function of the plan tree: what is in sight, what
// is folded, and under which task each agent goes. e2e/plan.e2e.mjs shows it drawn, in the journal and in the chat.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LEAD, NEWEST, PAGE, RECORDS_KEPT, mergePlans, planOutline } from "../public/plan-outline.js";

const task = (id, status, outcome = "") => ({ id, title: `Task ${id}`, status, outcome });
const agent = (key, fields = {}) => ({ agent: key, name: key, parent: LEAD, serves: null, asked: "", goal: `Goal of ${key}`, tasks: [], left: [], closed: null, ...fields });
const lead = (fields = {}) => agent(LEAD, { name: "lead", parent: null, goal: "A shop.", tasks: [task(1, "done", "Built."), task(2, "current"), task(3, "pending")], ...fields });
const planOf = (...agents) => mergePlans({}, { h: { id: "p", changes: 1, agents, seen: 0, records: [] } }).plans.h;
const helper = (key, on, fields) => agent(key, { serves: { agent: LEAD, task: on }, ...fields });
/** The outline of the lead's plan, or of another agent's, with what the user opened and asked for more of. */
const outline = (plan, { of = LEAD, active = true, over = false, opened = {}, more = {} } = {}) =>
  planOutline(plan, of, { active, over, opened: new Map(Object.entries(opened)), more: new Map(Object.entries(more)) });
const open = { opened: { [`plan:${LEAD}`]: true } };
const names = (rows) => rows.map((row) => (row.kind === "agent" ? row.name : row.kind === "more" ? row.label : row.kind));

test("the goal, the current task, and the count are in sight, and the list is folded", () => {
  const plan = planOf(lead({ tasks: [task(1, "done"), task(2, "blocked", "A key."), task(3, "current"), task(4, "pending"), task(5, "cancelled")], left: ["A key.", "A name."] }));
  const { goal, now, count, open: isOpen, items } = outline(plan);
  assert.equal(goal, "A shop.");
  assert.equal(now, "Now: Task 3");
  assert.equal(count, "1 of 4 done · 1 blocked · 2 waiting for you", "a cancelled task is not one to do");
  assert.deepEqual([isOpen, items], [false, []]);
});

test("open, it lists the tasks in order with their states, and what waits for the user", () => {
  const { items } = outline(planOf(lead({ tasks: [task(1, "done", "Built."), task(2, "blocked", "A key."), task(3, "cancelled", "Not wanted."), task(4, "current"), task(5, "pending")], left: ["A key."] })), open);
  assert.deepEqual(items.filter((row) => row.kind === "task").map((row) => [row.title, row.word, row.outcome]), [
    ["1. Task 1", "Done", "Built."], ["2. Task 2", "Blocked", "A key."], ["3. Task 3", "Cancelled", "Not wanted."], ["4. Task 4", "Now", ""], ["5. Task 5", "To do", ""],
  ]);
  assert.deepEqual(items.at(-1), { kind: "left", key: `left:${LEAD}`, title: "Waiting for you", items: ["A key."] });
});

test("a goal too long for the line that stays in sight is whole at the top of the list", () => {
  const goal = "A shop with walls. ".repeat(12).trim();
  assert.deepEqual(outline(planOf(lead({ goal })), open).items[0], { kind: "goal", key: `goal:${LEAD}`, text: goal });
  assert.equal(outline(planOf(lead()), open).items[0].kind, "task");
});

test("each agent is under the task it was launched for, to any depth, and one launched for none comes after the tasks", () => {
  const plan = planOf(
    lead(),
    helper("scout", null, { serves: null, closed: "delivered" }),
    helper("builder", 2, { tasks: [task(1, "current")] }),
    agent("tester", { parent: "builder", serves: { agent: "builder", task: 1 }, tasks: [task(1, "current")], left: ["A port."] }),
  );
  const { items } = outline(plan, open);
  assert.deepEqual(items.map((row) => row.kind), ["task", "task", "task", "others"]);
  assert.deepEqual([items[3].title, names(items[3].agents)], ["Launched for no task", ["scout"]]);
  const [builder] = items[1].agents;
  assert.equal(builder.open, true, "one at work is open");
  const [tester] = builder.items[0].agents;
  assert.equal(tester.count, "0 of 1 done · 1 left for builder");
  assert.equal(tester.items.at(-1).title, "Left for builder");
});

test("an agent that has finished is a line, unless the user opened it", () => {
  const plan = planOf(lead(), helper("builder", 1, { closed: "delivered", tasks: [task(1, "done", "Made.")] }));
  const row = (options) => outline(plan, options).items[0].agents[0];
  assert.deepEqual([row(open).open, row(open).items, row(open).count], [false, [], "1 of 1 done"]);
  assert.equal(row({ opened: { ...open.opened, "agent:builder": true } }).items.length, 1);
});

test("what an agent did not finish says so once it has ended, or its run has", () => {
  const ended = planOf(lead(), helper("builder", 2, { closed: "stopped", tasks: [task(1, "current")] }));
  const shown = outline(ended, { opened: { ...open.opened, "agent:builder": true } }).items[1].agents[0];
  assert.deepEqual([shown.word, shown.now, shown.items[0].word], ["Stopped", "Not finished: Task 1", "Not finished"]);
  assert.equal(outline(planOf(lead()), { active: false, over: true }).now, "Not finished: Task 2");
  assert.equal(outline(planOf(lead()), { active: false }).now, "Current task: Task 2", "on the user's turn it is still the task at hand");
});

test("an agent whose planner has not come in shows what it was asked", () => {
  const { items } = outline(planOf(lead(), helper("scout", 2, { goal: "", asked: "Look around." })), open);
  assert.deepEqual([items[1].agents[0].goal, items[1].agents[0].count], ["Look around.", ""]);
});

test("nothing is shown of an agent with no plan, nor of a lead that only talked", () => {
  assert.equal(planOutline(undefined, LEAD, { opened: new Map(), more: new Map() }), null);
  assert.equal(outline(planOf(lead({ goal: "", tasks: [], asked: "Hello" }))), null);
  assert.equal(outline(planOf(lead()), { of: "nobody" }), null);
  assert.equal(outline(planOf(lead({ goal: "", tasks: [] }), helper("scout", 1))).goal, "No goal yet");
});

test("of many agents on a task, the newest are listed and the rest load on asking", () => {
  const many = Array.from({ length: 200 }, (_, index) => helper(`a${index}`, 2, { closed: index === 5 ? null : "delivered" }));
  const at = (options = {}) => outline(planOf(lead(), ...many), { opened: { ...open.opened, ...options.opened }, more: options.more }).items[1].agents;
  assert.deepEqual(names(at()), [`Show ${PAGE} of ${200 - NEWEST} earlier agents (1 working)`, "a197", "a198", "a199"]);
  assert.equal(names(at({ opened: { "agent:a3": true } })).includes("a3"), true, "one the user opened stays");
  const more = at({ more: { "more:root/2": PAGE } });
  assert.equal(more.filter((row) => row.kind === "agent").length, NEWEST + PAGE);
  assert.equal(more.at(-1).label, "Show fewer agents");
});

test("once a task with many agents has ended they are one line, and at work together they stay folded", () => {
  const many = Array.from({ length: 12 }, (_, index) => helper(`a${index}`, 1, { closed: "delivered" }));
  assert.deepEqual(names(outline(planOf(lead(), ...many), open).items[0].agents), ["Show 12 agents"]);
  const working = Array.from({ length: 12 }, (_, index) => helper(`a${index}`, 2, { tasks: [task(1, "current")] }));
  assert.deepEqual(outline(planOf(lead(), ...working), open).items[1].agents.map((row) => row.open), [undefined, false, false, false]);
});

/** What the server answers of a node's plan. */
const answer = (id, changes, agents, seen = 0, records = []) => ({ h: { id, changes, agents, seen, records } });

test("an answer of the server adds to the plan held, and one of another plan takes its place", () => {
  const first = mergePlans({}, answer("p", 2, [lead(), helper("a", 2)]));
  const same = mergePlans(first.plans, answer("p", 2, []));
  assert.equal(same.changed, false);
  const next = mergePlans(same.plans, answer("p", 3, [helper("a", 2, { goal: "New" })]));
  assert.deepEqual([next.changed, next.plans.h.changes, next.plans.h.agents.size, next.plans.h.agents.get("a").goal], [true, 3, 2, "New"]);
  const other = mergePlans(next.plans, answer("q", 1, [lead()]));
  assert.deepEqual([other.changed, other.plans.h.agents.size], [true, 1]);
  assert.deepEqual(mergePlans(other.plans, {}), { plans: {}, changed: true, acted: true });
});

test("what the planners did is added to what is held, which keeps the newest", () => {
  const first = mergePlans({}, answer("p", 1, [lead()], 2, ["one", "two"]));
  const quiet = mergePlans(first.plans, answer("p", 1, [], 2));
  assert.deepEqual([quiet.changed, quiet.acted, quiet.plans.h.records], [false, false, ["one", "two"]]);
  const more = mergePlans(quiet.plans, answer("p", 1, [], 3, ["three"]));
  assert.deepEqual([more.changed, more.acted, more.plans.h.seen, more.plans.h.records], [false, true, 3, ["one", "two", "three"]]);
  const many = mergePlans(more.plans, answer("p", 1, [], 3 + RECORDS_KEPT, Array(RECORDS_KEPT).fill("later")));
  assert.deepEqual([many.plans.h.records.length, many.plans.h.records[0]], [RECORDS_KEPT, "later"]);
  assert.deepEqual(mergePlans(many.plans, answer("q", 1, [lead()], 1, ["new"])).plans.h.records, ["new"]);
});
