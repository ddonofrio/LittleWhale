// What Agent training's view and window show, as plain functions without DOM, so they are tested alone
// (web/tests/training-display.test.mjs): what the one button says is missing, the preview's rows and call counts,
// a training's line, the charts' configurations, the rounds, and the frozen sheet's closing sentence. The drawing
// modules, trainings.js and training-window.js, only draw what these return.
//
// A training is training.json as GET /api/trainings/<id> gives it ({id, name, state, setup, summary, applied, ...}).
// The routes add to it (routes-as-built of module H): `workflowId`, `nodeId`, `agentId`, `model` (the model trained),
// `models` (the four), `agentName`, `workflowName`, `outdated` (its place changed since it was trained), `inUse` (it
// is the training that applies now), and `line`, which the server makes with `lineOf`.
// A context is what the window has read: {workflows, harnesses, swarms, agents, sets, boards, providers, trainings},
// from GET /api/workflows, /api/harnesses, /api/swarms, /api/agents, /api/problem-sets, /api/boards,
// /api/providers/status and /api/trainings.

import { modelKey } from "./model-key.js";
import { LIMITS as RUN_LIMITS } from "./run.js";

/** The four roles of a training, in the order the screen names them. */
export const ROLES = ["trained", "reference", "judge", "adjuster"];
export const ROLE_LABELS = { trained: "Model to train", reference: "Reference", judge: "Judge", adjuster: "Adjuster" };
export const SIDES = ["train", "aside", "out"];
export const SIDE_LABELS = { train: "Train", aside: "Aside", out: "Out" };
/**
 * The first numbers of a set-up (design, choice 24); the person changes each, and none is capped. `atOnce` is the calls
 * at once on the provider of the model under training, 1 for a model served on one machine; `othersAtOnce` the calls at
 * once on each other provider, 4: a hosted provider serves several requests at once, and four keeps a problem's two
 * reference runs and those of a second problem going together while staying well under what a key is commonly allowed.
 */
export const DEFAULTS = {
  rounds: 5,
  runs: 3,
  certainty: 50,
  patience: 2,
  atOnce: 1,
  othersAtOnce: 4,
  // The person is played by the set-up: an agent that asks is answered as a person would answer, and sent back to
  // its own judgement; a run that asks past `answered` questions ends on the next one.
  answer: "I cannot answer your questions now. Decide each of them yourself, from what you were asked and what you found, and go on with the work.",
  answered: 3,
};
/**
 * The longest answer the person gives in a training (`setup.answer`): what a person's answer to a question in a run
 * holds (run.js `LIMITS.feedback`), which also fits a note on a ticket.
 */
export const ANSWER_LIMIT = RUN_LIMITS.feedback;
/** The two parameters of how the person is played, as the window labels them, each with its help. */
export const QUESTION_FIELDS = {
  answer: {
    label: "The person's answer",
    help: "Given when an agent asks the person something, as your own answer would be. Empty: nobody answers, and a question ends the run, which is a legitimate end, not a fault.",
  },
  answered: { label: "Questions answered in a run", help: "How many questions of one run get that answer. A question past them ends the run on that question." },
};
/** The reference runs each problem twice, fixed (design, choice 19). */
const REFERENCE_RUNS = 2;

/** A model's name for a person: its name, else its id. */
export const modelName = (model) => model?.name || model?.modelId || null;

/**
 * A model as a set-up keeps it, from a model the selectors give ({providerId, modelId, name, vendor, providerName,
 * effort?}): with its key, which matches it in any home, and nothing else. Null for none.
 */
export function setupModel(entry) {
  if (!entry) return null;
  const { providerId, modelId, name, vendor, providerName, effort } = entry;
  return { key: modelKey(vendor ?? "", modelId), providerId, providerName: providerName ?? "", modelId, name: name ?? "", vendor: vendor ?? "", effort: effort || null };
}

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const two = (value) => (Number.isFinite(value) ? value.toFixed(2) : null);
const one = (value) => (Number.isFinite(value) ? value.toFixed(1) : null);
const round3 = (value) => Math.round(value * 1000) / 1000;

/** How many problems of a set-up stand on each side. */
export function sideCounts(setup) {
  const counts = { train: 0, aside: 0, out: 0 };
  for (const side of Object.values(setup?.sides ?? {})) if (side in counts) counts[side] += 1;
  return counts;
}

/** The side that decides which version is best: the problems kept aside when there are any (design 3.6). */
export const decidingSide = (sides) => (Object.values(sides ?? {}).includes("aside") ? "aside" : "train");

/** A set's default sides, by problem folder. */
export const sidesOf = (set) => Object.fromEntries((set?.problems ?? []).map((problem) => [problem.dir, problem.side]));

/** "1 trained on · 1 kept aside", with the problems left out when there are any. */
export function problemsLine(setup) {
  const counts = sideCounts(setup);
  const parts = [`${counts.train} trained on`, `${counts.aside} kept aside`];
  if (counts.out) parts.push(`${counts.out} left out`);
  return parts.join(" · ");
}

/**
 * The agents a training can train in a workflow: those that lead one of its harness nodes, that is, start on
 * launch in one of the node's harness's swarms. Each as {nodeId, agentId, label: "<agent> in <node label>"}.
 */
export function placesOf(workflow, { harnesses = [], swarms = [], agents = [] } = {}) {
  const places = [];
  for (const node of workflow?.nodes ?? []) {
    if (node.kind !== "harness") continue;
    const harness = harnesses.find((each) => each.id === node.harnessId);
    for (const swarmId of harness?.swarmIds ?? []) {
      for (const member of swarms.find((each) => each.id === swarmId)?.agents ?? []) {
        if (!member.startOnLaunch || places.some((place) => place.nodeId === node.id && place.agentId === member.agentId)) continue;
        const agent = agents.find((each) => each.id === member.agentId);
        if (agent) places.push({ nodeId: node.id, agentId: agent.id, label: `${agent.name} in ${node.label}` });
      }
    }
  }
  return places;
}

/** The reference, judge and adjuster models of the person's newest training of their own, or nulls. */
export function lastModels(trainings) {
  const newest = (trainings ?? []).find((training) => !training.builtin && training.models);
  return { reference: newest?.models.reference ?? null, judge: newest?.models.judge ?? null, adjuster: newest?.models.adjuster ?? null };
}

/** A new set-up: the workflow and model it is opened with, the person's last role models, and the first numbers. */
export function newSetup({ workflowId = null, model = null, last = {} } = {}) {
  return {
    workflowId,
    nodeId: null,
    agentId: null,
    models: { trained: model, reference: last.reference ?? null, judge: last.judge ?? null, adjuster: last.adjuster ?? null },
    problemSet: null,
    sides: {},
    ...DEFAULTS,
  };
}

/**
 * Why a set does not reach the place, or null when it does. A message reaches the node's lead; a board arrival
 * reaches it when a team of that board running this workflow takes that type of ticket in that column.
 */
export function reachOf(set, setup, { boards = [], workflows = [] } = {}) {
  const arrives = set?.arrives;
  if (!arrives || arrives.on !== "board") return null;
  const board = boards.find((each) => each.id === arrives.board);
  if (!board) return `The set arrives on a board that is not there (${arrives.board}).`;
  const column = board.columns?.find((each) => each.role === arrives.column);
  const columnLabel = column?.name ?? arrives.column;
  const workflow = workflows.find((each) => each.id === setup.workflowId);
  const takes = (board.actors ?? []).some(
    (actor) => actor.kind === "team" && actor.workflowId === setup.workflowId && (actor.takes ?? []).some((take) => column && take.column === column.id && take.type === arrives.type),
  );
  return takes ? null : `No team of ${board.name} that runs ${workflow?.name ?? "this workflow"} takes ${arrives.type} tickets in ${columnLabel}.`;
}

/**
 * Whether Train would call the reference model: unless the person measures again, not when every problem it runs takes
 * its reference from the library (`taken`, as POST /api/trainings/taken answers; not known yet when empty).
 */
export function needsReference(setup, { taken = {}, again = false } = {}) {
  if (again) return true;
  const running = Object.entries(setup?.sides ?? {}).filter(([, side]) => side === "train" || side === "aside").map(([dir]) => dir);
  return !running.length || running.some((dir) => !taken?.[dir]?.reference);
}

/**
 * What a set-up still lacks before Train, in the order the one button names it (design 5.2): each {label, detail?}.
 * Empty when it lacks nothing. The reference model is asked for only when Train would call it (`needsReference`).
 */
export function missingOf(setup, context, { taken = {}, again = false } = {}) {
  const missing = [];
  const add = (label, detail) => missing.push(detail ? { label, detail } : { label });
  const workflow = context.workflows?.find((each) => each.id === setup.workflowId);
  if (!workflow) add("Choose a workflow");
  const placed = workflow && placesOf(workflow, context).some((place) => place.nodeId === setup.nodeId && place.agentId === setup.agentId);
  if (!placed) add("Choose the agent to train");
  if (!setup.models?.trained) add("Choose the model to train");
  if (!setup.models?.reference && needsReference(setup, { taken, again })) add("Choose the reference model");
  if (!setup.models?.judge) add("Choose the judge model");
  if (!setup.models?.adjuster) add("Choose the adjuster model");
  const set = context.sets?.find((each) => each.slug === setup.problemSet);
  if (!set) add("Choose a problem set");
  else if (set.problem) add("Repair the problem set", set.problem);
  else {
    const dirs = new Set(set.problems.map((problem) => problem.dir));
    if (!Object.entries(setup.sides ?? {}).some(([dir, side]) => side === "train" && dirs.has(dir))) add("Choose a problem to train on");
    const why = workflow && reachOf(set, setup, context);
    if (why) add("This set does not reach this agent", why);
  }
  const offline = new Set();
  for (const role of ROLES) {
    const model = setup.models?.[role];
    if (model && context.providers?.[model.providerId]?.online === false && !offline.has(model.providerId)) {
      offline.add(model.providerId);
      add(`Start ${model.providerName || "the provider"}`, `${ROLE_LABELS[role]}: ${modelName(model)} runs on ${model.providerName}, which is offline.`);
    }
  }
  return missing;
}

/** The one button: Train when nothing is missing; otherwise disabled, its label the first thing missing, its title all. */
export function buttonOf(setup, context, reference = {}) {
  const missing = missingOf(setup, context, reference);
  if (!missing.length) return { label: "Train", disabled: false, title: `Train ${agentNameOf(setup, context) ?? "the agent"} for ${modelName(setup.models.trained)}` };
  return { label: missing[0].label, disabled: true, title: missing.map((each) => (each.detail ? `${each.label}: ${each.detail}` : each.label)).join("\n") };
}

const agentNameOf = (setup, context) => context.agents?.find((agent) => agent.id === setup.agentId)?.name ?? null;

/**
 * How many calls a set-up makes at most (design 3.6 to 3.9): the reference's runs and lists of matters; the runs of
 * the model under training in round 0, in every round with its win confirmed, and in the closing measure; the
 * judgements of those runs, round 0's twice, with the reference's own runs judged once each; one adjustment a round.
 * Less what it takes from earlier trainings (`taken`, by problem, as POST /api/trainings/taken answers).
 */
export function callCounts(setup, taken = {}) {
  const counts = sideCounts(setup);
  const problems = counts.train + counts.aside;
  const deciding = counts.aside || counts.train;
  const { runs, rounds } = setup;
  const start = problems * runs;
  const perRound = problems * runs + deciding * runs;
  const closing = 2 * deciding * runs;
  const referenceRuns = REFERENCE_RUNS * problems;
  const spared = { references: 0, runs: 0, judgements: 0 };
  for (const [dir, part] of Object.entries(taken ?? {})) {
    if (!["train", "aside"].includes(setup.sides?.[dir]) || !part?.reference) continue;
    spared.references += 1;
    spared.runs += Math.min(part.runs?.count ?? 0, runs);
    spared.judgements += (part.ceiling ? REFERENCE_RUNS : 0) + 2 * Math.min(part.judgements?.count ?? 0, runs);
  }
  return {
    referenceRuns: referenceRuns - REFERENCE_RUNS * spared.references,
    matterLists: problems - spared.references,
    runs: start + rounds * perRound + closing - spared.runs,
    judgements: 2 * start + referenceRuns + rounds * perRound + closing - spared.judgements,
    adjustments: rounds,
  };
}

const listed = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);

/** A time of a record as the screen shows it: `2026-12-15 10:34`. */
const when = (at) => String(at).slice(0, 16).replace("T", " ");

/** Why a reference is measured rather than taken from the library, by `measure` (POST /api/trainings/taken). */
const MEASURE_REASONS = {
  none: "the reference library has no reference of this workflow for this problem",
  texts: "the workflow's texts changed since its reference in the library was made",
  problem: "the problem changed since its reference in the library was made",
  again: "you chose to measure it again",
};

/**
 * One line per problem of where its reference comes from (`taken`, by problem): `A 3D building: LittleWhale's
 * reference, made by <model> on 2026-12-15 10:34.`, or `your reference`, or that it is measured by the reference model
 * and why. `done` words it as a sheet does, once it was measured; `reference` is the set-up's reference model.
 */
export function referenceLines(taken, { reference = null, done = false } = {}) {
  const lines = [];
  for (const part of Object.values(taken ?? {})) {
    if (!part?.name) continue;
    if (part.reference) {
      const whose = part.reference.library === "littlewhale" ? "LittleWhale's reference" : "your reference";
      lines.push(`${part.name}: ${whose}, made by ${modelName(part.reference.by)} on ${when(part.reference.at)}.`);
    } else {
      const by = modelName(reference) ?? "the reference model";
      lines.push(`${part.name}: ${done ? "measured" : "measured now"} by ${by}: ${MEASURE_REASONS[part.measure] ?? MEASURE_REASONS.none}.`);
    }
  }
  return lines;
}

/**
 * The sheet's lines of what a training took from earlier ones: one per training that measured it, the time it was
 * measured, and the kind of thing, naming the problems. None when it took nothing.
 */
export function takenLines(training) {
  const kinds = [
    ["ceiling", () => "the judgements of the reference's runs"],
    ["runs", (count) => `${plural(count, "run")} of version 0`],
    ["judgements", (count) => `the judgements of ${plural(count, "run")} of version 0`],
  ];
  const lines = [];
  for (const [kind, what] of kinds) {
    const groups = new Map();
    for (const [dir, part] of Object.entries(training.taken ?? {})) {
      const origin = part?.[kind];
      if (!origin) continue;
      const key = `${origin.id}\n${origin.at}`;
      const group = groups.get(key) ?? { origin, dirs: [], count: 0 };
      group.dirs.push(dir);
      group.count += origin.count ?? 0;
      groups.set(key, group);
    }
    for (const { origin, dirs, count } of groups.values()) {
      lines.push(`Taken from ${origin.name}, measured ${when(origin.at)}: ${what(count)} of ${listed(dirs)}.`);
    }
  }
  return lines;
}

/** The Calls row of the preview. */
export function callsLine(setup, taken = {}) {
  const calls = callCounts(setup, taken);
  return [
    `${plural(calls.referenceRuns, "run")} and ${plural(calls.matterLists, "list")} of matters of the reference`,
    `up to ${plural(calls.runs, "run")} of the model under training`,
    `up to ${plural(calls.judgements, "judgement")}`,
    `up to ${plural(calls.adjustments, "adjustment")}`,
  ].join(", ");
}

/**
 * The At once row of the preview: the calls at once on the provider of the model under training, with the roles whose
 * model shares it, and the calls at once on each other provider, with theirs.
 */
export function atOnceLine(setup) {
  const models = setup.models ?? {};
  const trained = models.trained;
  const names = { trained: "the model under training", reference: "the reference", judge: "the judge", adjuster: "the adjuster" };
  if (!trained) return `at most ${plural(setup.atOnce, "call")} on the provider of the model under training, at most ${setup.othersAtOnce} on each other provider`;
  const chosen = ROLES.filter((role) => models[role]);
  const same = chosen.filter((role) => models[role].providerId === trained.providerId);
  const others = chosen.filter((role) => !same.includes(role));
  const here = `at most ${plural(setup.atOnce, "call")} on ${trained.providerName || trained.providerId}`;
  if (same.length === ROLES.length) return `${here} (every model)`;
  const list = (roles) => roles.map((role) => names[role]).join(", ");
  return `${here} (${list(same)}), at most ${setup.othersAtOnce} on each other provider${others.length ? ` (${list(others)})` : ""}`;
}

/** The Questions row of the preview: whether the person's questions are answered, and how many of a run. */
export function questionsLine(setup) {
  if (!setup.answer?.trim()) return "not answered: a question ends the run";
  return `answered, at most ${setup.answered} in a run; past ${setup.answered === 1 ? "it" : "them"}, a question ends the run`;
}

/** The training in use for the set-up's workflow, agent and model, which a new training starts from. */
export function startsFromOf(setup, trainings) {
  const key = setup.models?.trained?.key;
  if (!key) return null;
  return (trainings ?? []).find((training) => training.inUse && training.workflowId === setup.workflowId && training.agentId === setup.agentId && training.model?.key === key) ?? null;
}

const PILLS = { training: "Training", stopping: "Stopping", stopped: "Stopped", finished: "Finished" };

/**
 * The preview beside the cards (design 5.2): its pill, its heading ("<agent> for <model>", or what is pending), its
 * rows of label and value, and the warnings under them. Its calls leave out what `taken` says is taken.
 */
export function previewOf(training, context, { taken = {}, again = false } = {}) {
  const setup = training.setup;
  const agent = agentNameOf(setup, context);
  const model = modelName(setup.models?.trained);
  const pending = [!agent && "Agent pending", !model && "Model pending"].filter(Boolean);
  const workflow = context.workflows?.find((each) => each.id === setup.workflowId);
  const counts = sideCounts(setup);
  const from = training.state === "set-up" ? startsFromOf(setup, context.trainings) : null;
  const rows = [
    ["Workflow", workflow?.name ?? "pending"],
    ["Problems", problemsLine(setup)],
    ["Rounds", `at most ${setup.rounds}, stops after ${setup.patience} without gain`],
    ["Runs", `${setup.runs} of each problem per round`],
    ["At once", atOnceLine(setup)],
    ["Reference", needsReference(setup, { taken, again }) ? `${modelName(setup.models?.reference) ?? "pending"} · twice` : "from the reference library"],
    ["Judge", modelName(setup.models?.judge) ?? "pending"],
    ["Adjuster", modelName(setup.models?.adjuster) ?? "pending"],
    ["Certainty", `${setup.certainty}%`],
    ["Questions", questionsLine(setup)],
    ["Starts from", from?.name ?? (training.startedFrom ? "an earlier training" : "the agent as it is")],
    ["Calls", callsLine(setup, again ? {} : taken)],
  ];
  const warnings = [];
  if (!counts.aside) warnings.push("A gain cannot be told from the case learnt: keep a problem aside.");
  if (setup.runs === 1) warnings.push("With one run per problem the noise cannot be measured.");
  const pill = PILLS[training.state] ?? (missingOf(setup, context, { taken, again }).length ? "Not ready" : "Ready");
  const references = training.state === "set-up" ? referenceLines(again ? Object.fromEntries(Object.entries(taken).map(([dir, part]) => [dir, { name: part.name, reference: null, measure: "again" }])) : taken, { reference: setup.models?.reference }) : [];
  return { pill, heading: pending.length ? pending.join(" · ") : `${agent} for ${model}`, rows, warnings, references };
}

/** The last word of a training's line: where it stands. */
export function standingOf(training) {
  if (training.state === "training" || training.state === "stopping") return "training";
  if (training.state === "stopped") return "stopped";
  if (training.state === "set-up") return "not started";
  if (training.summary?.closing?.stopped) return "stopped in the closing measure";
  if (!training.applied) return "no gain";
  if (training.outdated) return "made on an earlier form of this place";
  return training.inUse ? "in use" : "replaced by a newer training";
}

/**
 * One line with every model a training used, the rounds and the nearness reached (design 5.3):
 * "Architect for <model> · reference <model> · judge <model> · adjuster <model> · 4 rounds · nearness 0.66 kept aside (reference 0.95) · in use".
 * The nearness is the closing measure's when there is one, else the best's mark, on the side that decides.
 */
export function lineOf(training) {
  const setup = training.setup ?? {};
  const models = setup.models ?? {};
  const makers = [...new Set(Object.values(training.taken ?? {}).map((part) => modelName(part?.reference?.by)).filter(Boolean))];
  const name = (role) => modelName(models[role]) ?? (role === "reference" && makers.length ? makers.join(" and ") : "no model chosen");
  const parts = [`${training.agentName || "The agent"} for ${name("trained")}`];
  for (const role of ROLES.slice(1)) parts.push(`${role} ${name(role)}`);
  const summary = training.summary ?? {};
  if (Number.isInteger(summary.round)) parts.push(plural(summary.round, "round"));
  const side = decidingSide(setup.sides);
  const reached = two(summary.closing?.kept ?? summary.marks?.[side]);
  if (reached) {
    const ceiling = two(summary.reference?.[side]);
    parts.push(`nearness ${reached} ${side === "aside" ? "kept aside" : "trained on"}${ceiling ? ` (reference ${ceiling})` : ""}`);
  }
  parts.push(standingOf(training));
  return parts.join(" · ");
}

const LINE_COLORS = { train: "#BDAAF1", aside: "#7FD4B4", reference: "#8FB8F2", band: "#6E6A80" };

/**
 * The nearness chart (design 5.2), a Chart.js configuration for chart-svg.js: per round, the problems trained on and
 * those kept aside, the reference's own nearness on the side that decides as the top line, and the band of noise
 * around the best version so far.
 */
export function chartOf(rounds, summary, sides) {
  const side = decidingSide(sides);
  const hasAside = side === "aside";
  const nearness = (round, which) => round.marks?.[which]?.nearness ?? null;
  const bestMark = (round) => nearness(rounds.find((each) => each.round === round.best) ?? round, side);
  const ceiling = summary?.reference?.[side] ?? null;
  const datasets = [{ label: "Trained on", data: rounds.map((round) => nearness(round, "train")), borderColor: LINE_COLORS.train }];
  if (hasAside) datasets.push({ label: "Kept aside", data: rounds.map((round) => nearness(round, "aside")), borderColor: LINE_COLORS.aside });
  if (Number.isFinite(ceiling)) datasets.push({ label: "Reference", data: rounds.map(() => ceiling), borderColor: LINE_COLORS.reference });
  const edge = (sign) => rounds.map((round) => {
    const best = bestMark(round);
    const band = round.band?.nearness;
    return Number.isFinite(best) && Number.isFinite(band) ? round3(best + sign * band) : null;
  });
  datasets.push({ label: "Best + noise", data: edge(1), borderColor: LINE_COLORS.band }, { label: "Best − noise", data: edge(-1), borderColor: LINE_COLORS.band });
  return { type: "line", data: { labels: rounds.map((round) => String(round.round)), datasets } };
}

/** The tool failures chart: per round, the mean failures of a run on each side. */
export function failuresChartOf(rounds, sides) {
  const datasets = [{ label: "Trained on", data: rounds.map((round) => round.marks?.train?.failures ?? null), backgroundColor: LINE_COLORS.train }];
  if (decidingSide(sides) === "aside") datasets.push({ label: "Kept aside", data: rounds.map((round) => round.marks?.aside?.failures ?? null), backgroundColor: LINE_COLORS.aside });
  return { type: "bar", data: { labels: rounds.map((round) => String(round.round)), datasets } };
}

/** A round's marks in one line: nearness, then tool failures, per side. */
function marksLine(round, sides) {
  const shown = decidingSide(sides) === "aside" ? ["train", "aside"] : ["train"];
  const label = { train: "trained on", aside: "kept aside" };
  const of = (field, format) => shown.map((side) => format(round.marks?.[side]?.[field])).map((value, i) => `${value ?? "–"} ${label[shown[i]]}`).join(" · ");
  return `nearness ${of("nearness", two)} · tool failures ${of("failures", one)}`;
}

/**
 * The rounds, newest first (design 5.2): each change with its reason, what it expected and what it wanted beyond
 * the levers, its marks, whether it was kept, its flags, and whether it has a diff to open.
 */
export function roundViews(rounds, sides) {
  return [...rounds].reverse().map((round) => {
    const start = round.round === 0;
    const kept = !start && round.best === round.round;
    const noChange = !start && !round.change;
    return {
      round: round.round,
      title: `Round ${round.round} · ${start ? "the start" : noChange ? "no change" : kept ? "kept" : "not kept"}`,
      reason: start ? "The agent as it is, measured before anything changed." : round.change?.reason ?? "The adjuster made no change.",
      expect: round.change?.expect ?? null,
      wanted: round.change?.wanted ?? null,
      marks: marksLine(round, sides),
      flags: round.flags ?? [],
      diff: !start && Boolean(round.change),
    };
  });
}

/** The wanted of every round, in order: what the adjuster judged necessary and no lever could make. */
export const wantedOf = (rounds) => rounds.filter((round) => round.change?.wanted).map((round) => ({ round: round.round, wanted: round.change.wanted }));

/**
 * The frozen sheet's closing measure (design 3.9, 5.2): the sentence of what fresh runs showed, and the set's kind
 * with the sentence that the measure says nothing about other kinds of work.
 */
export function closingOf(training, set) {
  const side = decidingSide(training.setup?.sides);
  const count = sideCounts(training.setup)[side];
  const closing = training.summary?.closing;
  const kind = set?.kind ? `The problems are of one kind: "${set.kind}" The measure says nothing about other kinds of work.` : null;
  if (!closing) {
    const ended = training.state === "finished" && training.summary?.best === 0;
    return { sentence: ended ? "No version did better than the start: nothing applies." : null, kind };
  }
  const where = side === "aside" ? `the problems kept aside (${count})` : `the problems trained on (${count}); with no problem kept aside, a gain cannot be told from the case learnt`;
  const held = closing.shown ? "the gain held" : "the gain did not hold";
  return { sentence: `nearness ${two(closing.kept)} against ${two(closing.start)} at the start, band ${two(closing.band)}: ${held} on fresh runs of ${where}`, kind };
}

/** The sheet's state line: where the training stands, and why it stopped. */
export function stateLine(training) {
  if (training.state === "finished") {
    if (training.summary?.closing?.stopped) return "Finished: stopped during the closing measure, so nothing applies.";
    if (!training.applied) return "Finished: no gain, nothing applies.";
    if (training.outdated) return "Finished: made on an earlier form of this place, so it no longer applies.";
    return training.inUse ? "Finished: in use for this model." : "Finished: replaced by a newer training of this agent for this model.";
  }
  if (training.state === "stopped") return `Stopped: ${training.stopReason ?? "no reason recorded"}. Continue resumes it.`;
  if (training.state === "stopping") return training.closingCause ? "Stopping during the closing measure, after the calls under way; nothing will apply." : "Stopping after the run under way; the closing measure runs next.";
  if (training.state === "training") return "Training.";
  return "Not started.";
}

/** The reference's agreement with itself and the judge's flips, as one line, when round 0 has measured them. */
export function noiseLine(summary) {
  const parts = [];
  if (Number.isFinite(summary?.reference?.agreement)) parts.push(`the reference agrees with itself on ${Math.round(summary.reference.agreement * 100)}% of the matters`);
  if (Number.isFinite(summary?.judgeFlips)) parts.push(`the judge changed ${Math.round(summary.judgeFlips * 100)}% of its classes when asked twice`);
  if (Number.isFinite(summary?.noise?.nearness)) parts.push(`one run's nearness moves by ${two(summary.noise.nearness)} by chance`);
  return parts.length ? `${parts.join("; ")}.` : null;
}

/** Approvals and questions nobody answered, as one line, or null when there were none. */
export function unansweredLine(summary) {
  const { approvals = 0, questions = 0 } = summary?.unanswered ?? {};
  if (!approvals && !questions) return null;
  return `Nobody was there to answer: ${plural(approvals, "approval")} refused, ${plural(questions, "question")} cancelled.`;
}

/**
 * The questions the agent put to the person, as one line, or null when it put none: how many the set-up answered, and
 * how many runs ended on a question, which is a legitimate end of a run.
 */
export function askedLine(summary) {
  const { answered = 0, endedOnQuestion = 0 } = summary?.asked ?? {};
  if (!answered && !endedOnQuestion) return null;
  const parts = [answered ? `${answered} answered with the set-up's answer` : null, endedOnQuestion ? `${plural(endedOnQuestion, "run")} ended on a question, a legitimate end of a run` : null].filter(Boolean);
  return `Questions to the person: ${parts.join("; ")}.`;
}

/** What each role cost, as one line: a number is dollars; null, or a role left out, is a model with no price. */
export function costLine(cost) {
  if (!cost) return null;
  const price = (value) => (Number.isFinite(value) ? "$" + value.toFixed(2) : "unpriced");
  return ROLES.map((role) => `${role === "trained" ? "model under training" : role} ${price(cost[role])}`).join(" · ");
}

/** A tile's status dot (design 5.1): running, stopped, finished with its gain shown, or finished without. */
export function dotOf(training) {
  if (training.state === "training" || training.state === "stopping") return "running";
  if (training.state === "stopped") return "stopped";
  if (training.state === "finished") return training.applied ? "gain" : "no-gain";
  return null;
}
