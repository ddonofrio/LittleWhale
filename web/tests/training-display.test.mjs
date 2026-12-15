// What Agent training's view and window show, worked out without a DOM: what the one button says is missing, the
// preview's rows and its call counts, a training's line, the chart's configuration from its rounds, the frozen
// sheet's closing sentence, and, read from the source, where the location and the desktop icon stand.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  DEFAULTS, QUESTION_FIELDS, askedLine, buttonOf, callCounts, costLine, dotOf, setupModel, unansweredLine, chartOf, closingOf, decidingSide, failuresChartOf, lastModels, lineOf, missingOf, needsReference, newSetup, placesOf, previewOf, referenceLines, roundViews, sideCounts, sidesOf, stateLine, standingOf, takenLines,
} from "../public/training-display.js";

const root = new URL("../../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

// Every model here is invented.
const model = (modelId, name, providerId = "p1", providerName = "Lab box") => ({ key: `lab\n${modelId}`, providerId, providerName, modelId, name, vendor: "Lab", effort: null });
const SMALL = model("small-1b", "Small One");
const BIG = model("big-9t", "Big Nine");
const JUDGE = model("judge-2", "Judge Two");
const TUNER = model("tuner-3", "Tuner Three", "p2", "Far box");

const WORKFLOW = {
  id: "w1",
  name: "Flow",
  nodes: [
    { id: "user", kind: "user", label: "User" },
    { id: "team", kind: "harness", harnessId: "h1", label: "Team" },
  ],
};
const ITEMS = {
  harnesses: [{ id: "h1", swarmIds: ["s1"] }],
  swarms: [{ id: "s1", agents: [{ agentId: "a1", startOnLaunch: true }, { agentId: "a2", startOnLaunch: false }] }],
  agents: [{ id: "a1", name: "Planner" }, { id: "a2", name: "Helper" }],
};
const SET = {
  slug: "tiny",
  name: "Tiny set",
  kind: "Small pages a person opens with a double click.",
  arrives: { on: "message" },
  builtin: false,
  problems: [
    { dir: "one", name: "One", side: "train", title: "One page" },
    { dir: "two", name: "Two", side: "aside", title: "Two pages" },
  ],
  problem: null,
};

function context(change = {}) {
  return { workflows: [WORKFLOW], ...ITEMS, sets: [SET], boards: [], providers: { p1: { online: true }, p2: { online: true } }, trainings: [], ...change };
}

function ready(change = {}) {
  return {
    workflowId: "w1", nodeId: "team", agentId: "a1",
    models: { trained: SMALL, reference: BIG, judge: JUDGE, adjuster: TUNER },
    problemSet: "tiny", sides: { one: "train", two: "aside" },
    rounds: 5, runs: 3, certainty: 50, patience: 2, atOnce: 1, othersAtOnce: 4, answer: DEFAULTS.answer, answered: 3,
    ...change,
  };
}

const firstMissing = (setup, ctx = context()) => missingOf(setup, ctx)[0]?.label ?? null;

test("a set-up with everything chosen is missing nothing, and its button is Train", () => {
  assert.deepEqual(missingOf(ready(), context()), []);
  assert.deepEqual(buttonOf(ready(), context()), { label: "Train", disabled: false, title: "Train Planner for Small One" });
});

test("missingOf 1: Choose a workflow", () => {
  assert.equal(firstMissing(ready({ workflowId: null })), "Choose a workflow");
  assert.equal(firstMissing(ready({ workflowId: "gone" })), "Choose a workflow");
});

test("missingOf 2: Choose the agent to train", () => {
  assert.equal(firstMissing(ready({ nodeId: null, agentId: null })), "Choose the agent to train");
  assert.equal(firstMissing(ready({ agentId: "a2" })), "Choose the agent to train", "a helper does not lead the node");
});

test("missingOf 3: Choose the model to train", () => {
  assert.equal(firstMissing(ready({ models: { ...ready().models, trained: null } })), "Choose the model to train");
});

test("missingOf 4: Choose the reference model", () => {
  assert.equal(firstMissing(ready({ models: { ...ready().models, reference: null } })), "Choose the reference model");
});

test("missingOf 5: Choose the judge model", () => {
  assert.equal(firstMissing(ready({ models: { ...ready().models, judge: null } })), "Choose the judge model");
});

test("missingOf 6: Choose the adjuster model", () => {
  assert.equal(firstMissing(ready({ models: { ...ready().models, adjuster: null } })), "Choose the adjuster model");
});

test("missingOf 7: Choose a problem set", () => {
  assert.equal(firstMissing(ready({ problemSet: null })), "Choose a problem set");
  assert.equal(firstMissing(ready({ problemSet: "gone" })), "Choose a problem set");
});

test("missingOf 8: Repair the problem set, its title giving the set's first problem", () => {
  const broken = { ...SET, problem: "set.json: problems[1].side is train, aside, or out" };
  const missing = missingOf(ready(), context({ sets: [broken] }));
  assert.equal(missing[0].label, "Repair the problem set");
  assert.match(buttonOf(ready(), context({ sets: [broken] })).title, /problems\[1\]\.side is train, aside, or out/);
});

test("missingOf 9: Choose a problem to train on", () => {
  assert.equal(firstMissing(ready({ sides: { one: "aside", two: "out" } })), "Choose a problem to train on");
});

test("missingOf 10: This set does not reach this agent, the title saying why", () => {
  const onBoard = { ...SET, arrives: { on: "board", board: "b1", column: "refinement", type: "story" } };
  const board = (workflowId) => ({
    id: "b1",
    name: "Board",
    columns: [{ id: "refine", role: "refinement", name: "Refinement" }],
    actors: [{ id: "t", kind: "team", name: "Team", workflowId, takes: [{ column: "refine", type: "story" }] }],
  });
  assert.equal(firstMissing(ready(), context({ sets: [onBoard], boards: [board("w1")] })), null, "a team of the board runs this workflow and takes the story");
  const missing = missingOf(ready(), context({ sets: [onBoard], boards: [board("other")] }));
  assert.equal(missing[0].label, "This set does not reach this agent");
  assert.match(missing[0].detail, /No team of Board that runs Flow takes story tickets in Refinement/);
  assert.equal(firstMissing(ready(), context({ sets: [onBoard], boards: [] })), "This set does not reach this agent");
});

test("missingOf 11: Start the provider of a role's model that is offline", () => {
  assert.equal(firstMissing(ready(), context({ providers: { p1: { online: true }, p2: { online: false } } })), "Start Far box");
});

test("the button names the first thing missing and its title all of them, in order", () => {
  const button = buttonOf(ready({ workflowId: null, problemSet: null }), context());
  assert.equal(button.label, "Choose a workflow");
  assert.equal(button.disabled, true);
  assert.deepEqual(button.title.split("\n"), ["Choose a workflow", "Choose the agent to train", "Choose a problem set"]);
});

test("the agents that lead a harness node are the places, each named in its node", () => {
  assert.deepEqual(placesOf(WORKFLOW, ITEMS), [{ nodeId: "team", agentId: "a1", label: "Planner in Team" }]);
});

test("a new set-up takes the workflow and model it is opened with, the person's last role models, and the first numbers", () => {
  const trainings = [
    { id: "x", builtin: true, models: { trained: null, reference: null, judge: null, adjuster: null } },
    { id: "y", builtin: false, models: { trained: SMALL, reference: BIG, judge: JUDGE, adjuster: TUNER } },
  ];
  assert.deepEqual(lastModels(trainings), { reference: BIG, judge: JUDGE, adjuster: TUNER });
  const setup = newSetup({ workflowId: "w1", model: SMALL, last: lastModels(trainings) });
  assert.deepEqual(setup, {
    workflowId: "w1", nodeId: null, agentId: null,
    models: { trained: SMALL, reference: BIG, judge: JUDGE, adjuster: TUNER },
    problemSet: null, sides: {}, rounds: 5, runs: 3, certainty: 50, patience: 2, atOnce: 1, othersAtOnce: 4, answer: DEFAULTS.answer, answered: 3,
  });
  assert.equal(DEFAULTS.othersAtOnce, 4);
  assert.equal(DEFAULTS.answer, "I cannot answer your questions now. Decide each of them yourself, from what you were asked and what you found, and go on with the work.");
  assert.deepEqual(sidesOf(SET), { one: "train", two: "aside" });
  assert.deepEqual(sideCounts(ready()), { train: 1, aside: 1, out: 0 });
});

test("the preview's rows of a set-up", () => {
  const preview = previewOf({ name: "Tiny", state: "set-up", setup: ready() }, context());
  assert.equal(preview.pill, "Ready");
  assert.equal(preview.heading, "Planner for Small One");
  assert.deepEqual(preview.rows, [
    ["Workflow", "Flow"],
    ["Problems", "1 trained on · 1 kept aside"],
    ["Rounds", "at most 5, stops after 2 without gain"],
    ["Runs", "3 of each problem per round"],
    ["At once", "at most 1 call on Lab box (the model under training, the reference, the judge), at most 4 on each other provider (the adjuster)"],
    ["Reference", "Big Nine · twice"],
    ["Judge", "Judge Two"],
    ["Adjuster", "Tuner Three"],
    ["Certainty", "50%"],
    ["Questions", "answered, at most 3 in a run; past them, a question ends the run"],
    ["Starts from", "the agent as it is"],
    ["Calls", "4 runs and 2 lists of matters of the reference, up to 57 runs of the model under training, up to 67 judgements, up to 5 adjustments"],
  ]);
  assert.deepEqual(preview.warnings, []);

  const pending = previewOf({ name: "Tiny", state: "set-up", setup: ready({ agentId: null, nodeId: null, models: { ...ready().models, trained: null } }) }, context());
  assert.equal(pending.pill, "Not ready");
  assert.equal(pending.heading, "Agent pending · Model pending");
  assert.deepEqual(pending.rows[4], ["At once", "at most 1 call on the provider of the model under training, at most 4 on each other provider"]);
  const oneProvider = previewOf({ name: "Tiny", state: "set-up", setup: ready({ atOnce: 2, models: { ...ready().models, adjuster: JUDGE } }) }, context());
  assert.deepEqual(oneProvider.rows[4], ["At once", "at most 2 calls on Lab box (every model)"]);

  const lonely = previewOf({ name: "Tiny", state: "set-up", setup: ready({ sides: { one: "train", two: "out" }, runs: 1 }) }, context());
  assert.deepEqual(lonely.warnings, ["A gain cannot be told from the case learnt: keep a problem aside.", "With one run per problem the noise cannot be measured."]);

  const earlier = { id: "t0", name: "Tiny before", workflowId: "w1", agentId: "a1", model: SMALL, state: "finished", applied: true, outdated: false, inUse: true };
  assert.deepEqual(previewOf({ name: "Tiny", state: "set-up", setup: ready() }, context({ trainings: [earlier] })).rows[10], ["Starts from", "Tiny before"]);
  assert.deepEqual(previewOf({ name: "Tiny", state: "set-up", setup: ready({ answered: 1 }) }, context()).rows[9], ["Questions", "answered, at most 1 in a run; past it, a question ends the run"]);
  assert.deepEqual(previewOf({ name: "Tiny", state: "set-up", setup: ready({ answer: "  " }) }, context()).rows[9], ["Questions", "not answered: a question ends the run"]);
  assert.equal(previewOf({ name: "Tiny", state: "training", setup: ready() }, context()).pill, "Training");
});

test("the call counts in the preview", () => {
  // Two problems, one kept aside, three runs, five rounds: round 0 runs the start on both and judges it twice, and
  // judges each reference run once; each round runs both and confirms on the one aside; the closing measure runs
  // the start and the best on the one aside.
  assert.deepEqual(callCounts(ready()), { referenceRuns: 4, matterLists: 2, runs: 57, judgements: 67, adjustments: 5 });
  // Only the problems kept aside are confirmed and closed on, however many are trained on.
  assert.deepEqual(callCounts(ready({ sides: { one: "train", two: "train", three: "aside" }, runs: 1, rounds: 1 })), {
    referenceRuns: 6, matterLists: 3, runs: 3 + (3 + 1) + 2, judgements: 6 + 6 + (3 + 1) + 2, adjustments: 1,
  });
  // Nothing aside: the problems trained on decide, so they are the ones confirmed and closed on.
  assert.deepEqual(callCounts(ready({ sides: { one: "train", two: "train" }, runs: 2, rounds: 1 })), {
    referenceRuns: 4, matterLists: 2, runs: 4 + 4 + 4 + 8, judgements: 8 + 4 + 8 + 8, adjustments: 1,
  });
  assert.deepEqual(callCounts(ready({ sides: { one: "train", two: "out" }, runs: 1, rounds: 2 })), {
    referenceRuns: 2, matterLists: 1, runs: 1 + 2 * 2 + 2, judgements: 2 + 2 + 2 * 2 + 2, adjustments: 2,
  });
});

test("the call counts drop by what is taken from earlier trainings, and the preview counts only the calls it will make", () => {
  const earlier = (count, judged) => ({
    name: "One",
    source: count || judged ? "t0" : null,
    reference: { library: "own", entry: "w1/tiny/one", by: BIG, at: "2026-12-14T09:10:00.000Z" },
    measure: null,
    ceiling: judged ? { id: "t0", name: "Tiny before", at: "2026-12-14T09:20:00.000Z" } : null,
    runs: count ? { id: "t0", name: "Tiny before", at: "2026-12-14T10:00:00.000Z", count } : null,
    judgements: count && judged ? { id: "t0", name: "Tiny before", at: "2026-12-14T10:00:00.000Z", count } : null,
  });
  const whole = { one: earlier(3, true), two: earlier(3, true) };
  // Round 0 whole is taken: no reference call, no run of the start, no judgement of round 0.
  assert.deepEqual(callCounts(ready(), whole), { referenceRuns: 0, matterLists: 0, runs: 57 - 6, judgements: 67 - 4 - 12, adjustments: 5 });
  // The reference only, on one problem; another judge: the runs taken are judged again.
  assert.deepEqual(callCounts(ready(), { one: earlier(0, false) }), { referenceRuns: 2, matterLists: 1, runs: 57, judgements: 67, adjustments: 5 });
  assert.deepEqual(callCounts(ready(), { one: earlier(2, false) }), { referenceRuns: 2, matterLists: 1, runs: 55, judgements: 67, adjustments: 5 });
  // A problem left out takes nothing.
  assert.deepEqual(callCounts(ready({ sides: { one: "train", two: "out" } }), whole), callCounts(ready({ sides: { one: "train", two: "out" } }), { one: whole.one }));
  const preview = previewOf({ name: "Tiny", state: "set-up", setup: ready() }, context(), { taken: whole });
  assert.deepEqual(preview.rows.at(-1), ["Calls", "0 runs and 0 lists of matters of the reference, up to 51 runs of the model under training, up to 51 judgements, up to 5 adjustments"]);
});

test("the sheet names what a training took and from which training, and when it was measured", () => {
  const library = { library: "littlewhale", entry: "w1/tiny/one", by: BIG, at: "2026-12-13T08:00:00.000Z" };
  const taken = {
    one: { name: "One", source: "t1", reference: library, measure: null, ceiling: { id: "t1", name: "Tiny before", at: "2026-12-14T09:20:00.000Z" }, runs: { id: "t1", name: "Tiny before", at: "2026-12-14T10:00:00.000Z", count: 3 }, judgements: null },
    two: { name: "Two", source: null, reference: library, measure: null, ceiling: null, runs: null, judgements: null },
  };
  assert.deepEqual(takenLines({ taken }), [
    "Taken from Tiny before, measured 2026-12-14 09:20: the judgements of the reference's runs of one.",
    "Taken from Tiny before, measured 2026-12-14 10:00: 3 runs of version 0 of one.",
  ]);
  assert.deepEqual(takenLines({ taken: {} }), []);
  assert.deepEqual(takenLines({ taken: null }), []);
});

const FINISHED = {
  id: "t1",
  name: "Tiny",
  agentName: "Planner",
  state: "finished",
  setup: ready(),
  summary: {
    round: 4,
    best: 2,
    reference: { train: 0.93, aside: 0.95, agreement: 0.8 },
    judgeFlips: 0.12,
    noise: { nearness: 0.06, failures: 1.4 },
    marks: { train: 0.71, aside: 0.64, failures: 2.3 },
    closing: { start: 0.48, kept: 0.66, band: 0.05, shown: true },
  },
  applied: true,
  inUse: true,
};

test("lineOf names every model, the rounds and the nearness", () => {
  assert.equal(lineOf(FINISHED), "Planner for Small One · reference Big Nine · judge Judge Two · adjuster Tuner Three · 4 rounds · nearness 0.66 kept aside (reference 0.95) · in use");
  assert.match(lineOf({ ...FINISHED, applied: false, inUse: false }), / · no gain$/);
  assert.match(lineOf({ ...FINISHED, inUse: false }), / · replaced by a newer training$/);
  assert.match(lineOf({ ...FINISHED, outdated: true }), / · made on an earlier form of this place$/);
  assert.match(lineOf({ ...FINISHED, state: "training" }), / · training$/);
  assert.match(lineOf({ ...FINISHED, state: "stopped" }), / · stopped$/);
  const trainedOnly = { ...FINISHED, setup: ready({ sides: { one: "train", two: "out" } }), summary: { ...FINISHED.summary, round: 1, closing: null } };
  assert.equal(lineOf(trainedOnly), "Planner for Small One · reference Big Nine · judge Judge Two · adjuster Tuner Three · 1 round · nearness 0.71 trained on (reference 0.93) · in use");
  assert.equal(decidingSide({ one: "train" }), "train");
});

const ROUNDS = [
  { round: 0, version: 0, change: null, marks: { train: { nearness: 0.5, failures: 3 }, aside: { nearness: 0.48, failures: 3.5 } }, band: { nearness: 0.05, failures: 0.9 }, better: null, confirmed: null, best: 0, flags: [] },
  { round: 1, version: 1, change: { reason: "Shorter steps.", expect: "Fewer loops.", wanted: null }, marks: { train: { nearness: 0.6, failures: 2 }, aside: { nearness: 0.45, failures: 3 } }, band: { nearness: 0.05, failures: 0.9 }, better: false, confirmed: null, best: 0, flags: [] },
  { round: 2, version: 2, change: { reason: "One tool fewer.", expect: "Nearer output.", wanted: "A tool that lists the board." }, marks: { train: { nearness: 0.71, failures: 2 }, aside: { nearness: 0.66, failures: 2.3 } }, band: { nearness: 0.04, failures: 0.8 }, better: true, confirmed: true, best: 2, flags: ["names one problem"] },
];

test("the chart's configuration from rounds", () => {
  const chart = chartOf(ROUNDS, FINISHED.summary, FINISHED.setup.sides);
  assert.equal(chart.type, "line");
  assert.deepEqual(chart.data.labels, ["0", "1", "2"]);
  const set = (label) => chart.data.datasets.find((each) => each.label === label)?.data;
  assert.deepEqual(set("Trained on"), [0.5, 0.6, 0.71]);
  assert.deepEqual(set("Kept aside"), [0.48, 0.45, 0.66]);
  assert.deepEqual(set("Reference"), [0.95, 0.95, 0.95], "the reference's line is the side that decides");
  // The band of noise around the best so far, on the side that decides, with that round's band.
  assert.deepEqual(set("Best + noise"), [0.53, 0.53, 0.7]);
  assert.deepEqual(set("Best − noise"), [0.43, 0.43, 0.62]);
  const noAside = chartOf(ROUNDS, FINISHED.summary, { one: "train" });
  assert.equal(noAside.data.datasets.find((each) => each.label === "Kept aside"), undefined);
  assert.deepEqual(noAside.data.datasets.find((each) => each.label === "Reference").data, [0.93, 0.93, 0.93]);
  const failures = failuresChartOf(ROUNDS, FINISHED.setup.sides);
  assert.equal(failures.type, "bar");
  assert.deepEqual(failures.data.datasets.map((each) => [each.label, each.data]), [["Trained on", [3, 2, 2]], ["Kept aside", [3.5, 3, 2.3]]]);
});

test("the rounds, newest first, with each change, its reason, what it wanted, its marks, and whether it was kept", () => {
  const views = roundViews(ROUNDS, FINISHED.setup.sides);
  assert.deepEqual(views.map((view) => view.title), ["Round 2 · kept", "Round 1 · not kept", "Round 0 · the start"]);
  assert.deepEqual(views[0], {
    round: 2, title: "Round 2 · kept", reason: "One tool fewer.", expect: "Nearer output.", wanted: "A tool that lists the board.",
    marks: "nearness 0.71 trained on · 0.66 kept aside · tool failures 2.0 trained on · 2.3 kept aside", flags: ["names one problem"], diff: true,
  });
  assert.equal(views[2].reason, "The agent as it is, measured before anything changed.");
  assert.equal(views[2].diff, false);
});

test("the sheet says the gain held on fresh runs of the problems kept aside, and names the set's kind", () => {
  const closing = closingOf(FINISHED, SET);
  assert.equal(closing.sentence, "nearness 0.66 against 0.48 at the start, band 0.05: the gain held on fresh runs of the problems kept aside (1)");
  assert.equal(closing.kind, `The problems are of one kind: "${SET.kind}" The measure says nothing about other kinds of work.`);
  const lost = closingOf({ ...FINISHED, applied: false, summary: { ...FINISHED.summary, closing: { start: 0.48, kept: 0.5, band: 0.05, shown: false } } }, SET);
  assert.equal(lost.sentence, "nearness 0.50 against 0.48 at the start, band 0.05: the gain did not hold on fresh runs of the problems kept aside (1)");
  const none = closingOf({ ...FINISHED, applied: false, summary: { ...FINISHED.summary, best: 0, closing: null } }, SET);
  assert.equal(none.sentence, "No version did better than the start: nothing applies.");
  const trainedOnly = closingOf({ ...FINISHED, setup: ready({ sides: { one: "train", two: "out" } }) }, SET);
  assert.match(trainedOnly.sentence, /the gain held on fresh runs of the problems trained on \(1\); with no problem kept aside, a gain cannot be told from the case learnt$/);
});

test("the window's parameters hold the person's answer and the questions answered in a run, each with its help", async () => {
  assert.deepEqual(QUESTION_FIELDS.answer, {
    label: "The person's answer",
    help: "Given when an agent asks the person something, as your own answer would be. Empty: nobody answers, and a question ends the run, which is a legitimate end, not a fault.",
  });
  assert.deepEqual(QUESTION_FIELDS.answered, { label: "Questions answered in a run", help: "How many questions of one run get that answer. A question past them ends the run on that question." });
  const source = await read("web/public/training-window.js");
  assert.match(source, /field\(QUESTION_FIELDS\.answer\.label, answerControl\(\), \{ help: QUESTION_FIELDS\.answer\.help \}\)/);
  assert.match(source, /field\(QUESTION_FIELDS\.answered\.label, numberControl\("answered"\), \{ help: QUESTION_FIELDS\.answered\.help \}\)/);
});

test("the source holds the location in the Build group and the desktop icon", async () => {
  const favorites = await import("../public/favorites.js");
  const build = favorites.LOCATION_GROUPS.find((group) => group.label === "Build");
  assert.deepEqual(build.ids.slice(0, 3), ["workflows", "kanban", "training"], "Agent training stands after Kanban");
  assert.ok(favorites.isFavoriteLocation("training"));
  const whale = await read("web/public/my-little-whale.js");
  assert.match(whale, /id: "training",\s*label: "Agent training",\s*icon: "dumbbell",/);
  assert.match(whale, /view: renderTrainings/);
  assert.match(whale, /\n  dumbbell:/);
  const desktop = await read("web/public/desktop.js");
  assert.match(desktop, /id: "agent-training",\s*label: "Agent training",/);
  assert.match(desktop, /open: \(\) => openAgentTraining\(\)/);
  const page = await read("web/public/index.html");
  assert.match(page, /<link rel="stylesheet" href="\/training.css" \/>/);
});

test("a chosen model becomes a set-up's model with its key, and a training's cost and unanswered calls read in one line", () => {
  assert.deepEqual(setupModel({ providerId: "p1", providerName: "Lab box", modelId: "org/Small-1B", name: "Small One", vendor: "Lab", effortCaps: null }), {
    key: "Lab\nsmall-1b", providerId: "p1", providerName: "Lab box", modelId: "org/Small-1B", name: "Small One", vendor: "Lab", effort: null,
  });
  assert.equal(setupModel(null), null);
  assert.equal(costLine({ reference: 1.5, trained: null, judge: 0.25 }), "model under training unpriced · reference $1.50 · judge $0.25 · adjuster unpriced");
  assert.equal(unansweredLine({ unanswered: { approvals: 2, questions: 0 } }), "Nobody was there to answer: 2 approvals refused, 0 questions cancelled.");
  assert.equal(unansweredLine({ unanswered: { approvals: 0, questions: 0 } }), null);
  assert.equal(askedLine({ asked: { answered: 4, endedOnQuestion: 2 } }), "Questions to the person: 4 answered with the set-up's answer; 2 runs ended on a question, a legitimate end of a run.");
  assert.equal(askedLine({ asked: { answered: 1, endedOnQuestion: 0 } }), "Questions to the person: 1 answered with the set-up's answer.");
  assert.equal(askedLine({ asked: { answered: 0, endedOnQuestion: 1 } }), "Questions to the person: 1 run ended on a question, a legitimate end of a run.");
  assert.equal(askedLine({ asked: { answered: 0, endedOnQuestion: 0 } }), null);
  assert.deepEqual([{ state: "training" }, { state: "stopped" }, { state: "finished", applied: true }, { state: "finished", applied: false }, { state: "set-up" }].map(dotOf), ["running", "stopped", "gain", "no-gain", null]);
});

// ---- The reference library ----------------------------------------------------------------------------------------

const fromLibrary = (name, library = "littlewhale") => ({ name, reference: { library, entry: `w1/tiny/${name.toLowerCase()}`, by: BIG, at: "2026-12-15T10:34:00.000Z" }, measure: null, source: null, ceiling: null, runs: null, judgements: null });
const measured = (name, measure) => ({ name, reference: null, measure, source: null, ceiling: null, runs: null, judgements: null });

test("the reference model is not asked for when every problem's reference comes from the library, unless the person measures again", () => {
  const noReference = ready({ models: { ...ready().models, reference: null } });
  const all = { one: fromLibrary("One"), two: fromLibrary("Two", "own") };
  assert.equal(needsReference(noReference, { taken: all }), false);
  assert.deepEqual(missingOf(noReference, context(), { taken: all }), []);
  assert.equal(buttonOf(noReference, context(), { taken: all }).label, "Train");
  assert.equal(firstMissing(noReference), "Choose the reference model", "not known yet: asked for");
  assert.equal(missingOf(noReference, context(), { taken: { one: fromLibrary("One"), two: measured("Two", "none") } })[0].label, "Choose the reference model", "one problem to measure");
  assert.equal(missingOf(noReference, context(), { taken: all, again: true })[0].label, "Choose the reference model", "measure again");
  assert.equal(needsReference(ready({ sides: { one: "train", two: "out" } }), { taken: { one: fromLibrary("One") } }), false, "a problem left out needs none");
});

test("the preview says, per problem, which entry of the library it takes, or that the reference measures it and why", () => {
  const taken = { one: fromLibrary("One"), two: measured("Two", "texts") };
  const preview = previewOf({ name: "Tiny", state: "set-up", setup: ready() }, context(), { taken });
  assert.deepEqual(preview.references, [
    "One: LittleWhale's reference, made by Big Nine on 2026-12-15 10:34.",
    "Two: measured now by Big Nine: the workflow's texts changed since its reference in the library was made.",
  ]);
  assert.deepEqual(preview.rows[5], ["Reference", "Big Nine · twice"]);
  const all = previewOf({ name: "Tiny", state: "set-up", setup: ready({ models: { ...ready().models, reference: null } }) }, context(), { taken: { one: fromLibrary("One"), two: fromLibrary("Two", "own") } });
  assert.equal(all.pill, "Ready");
  assert.deepEqual(all.rows[5], ["Reference", "from the reference library"]);
  assert.deepEqual(all.references[1], "Two: your reference, made by Big Nine on 2026-12-15 10:34.");
  assert.match(all.rows.at(-1)[1], /^0 runs and 0 lists of matters of the reference/);
  const again = previewOf({ name: "Tiny", state: "set-up", setup: ready() }, context(), { taken, again: true });
  assert.deepEqual(again.references, ["One: measured now by Big Nine: you chose to measure it again.", "Two: measured now by Big Nine: you chose to measure it again."]);
  assert.match(again.rows.at(-1)[1], /^4 runs and 2 lists of matters/);
  assert.deepEqual(referenceLines({ one: measured("One", "none"), two: measured("Two", "problem") }, { reference: null }), [
    "One: measured now by the reference model: the reference library has no reference of this workflow for this problem.",
    "Two: measured now by the reference model: the problem changed since its reference in the library was made.",
  ]);
});

test("the sheet says where each problem's reference came from, and a training's line names who made a reference it took", () => {
  const taken = { one: fromLibrary("One"), two: measured("Two", "none") };
  assert.deepEqual(referenceLines(taken, { reference: BIG, done: true }), [
    "One: LittleWhale's reference, made by Big Nine on 2026-12-15 10:34.",
    "Two: measured by Big Nine: the reference library has no reference of this workflow for this problem.",
  ]);
  const line = lineOf({ ...FINISHED, setup: ready({ models: { ...ready().models, reference: null } }), taken: { one: fromLibrary("One"), two: fromLibrary("Two") } });
  assert.match(line, / · reference Big Nine · judge Judge Two · /);
});

test("a training stopped during its closing measure says so: on its sheet, in its line, and while it stops", () => {
  const stopped = { state: "finished", applied: false, summary: { closing: { start: null, kept: null, band: null, gain: 0, shown: false, stopped: true } } };
  assert.equal(stateLine(stopped), "Finished: stopped during the closing measure, so nothing applies.");
  assert.equal(standingOf(stopped), "stopped in the closing measure");
  const measured = { state: "finished", applied: false, summary: { closing: { ...stopped.summary.closing, stopped: false } } };
  assert.equal(stateLine(measured), "Finished: no gain, nothing applies.");
  assert.equal(standingOf(measured), "no gain");
  assert.equal(stateLine({ state: "stopping", closingCause: "rounds" }), "Stopping during the closing measure, after the calls under way; nothing will apply.");
  assert.equal(stateLine({ state: "stopping", closingCause: null }), "Stopping after the run under way; the closing measure runs next.");
});
