// The trainer's loop (web/trainer.mjs), with a stand-in place and stand-in roles: round 0, the adjuster's folder and
// session, a change refused and sent back, a win confirmed before it becomes the best, the stops, the closing measure,
// and a training resumed at its first unfinished step. A run's output says a score; the stand-in judge marks that many
// of eight matters whole. Every model is invented. The same loop on the engine and its scripted model is in
// e2e/training.e2e.mjs.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { basename, join, relative, sep } from "node:path";
import { test } from "node:test";
import { checkDefinition } from "../../engine/definition/check.mjs";
import { PRESETS, presetValues } from "../../engine/definition/presets.mjs";
import { features } from "../../engine/features/index.mjs";
import { families } from "../../engine/tools/index.mjs";
import { descriptionOf } from "../../engine/tools/library.mjs";
import { readBuiltins } from "../builtins.mjs";
import { boardsApi } from "../boards-api.mjs";
import { modelKey } from "../public/model-key.js";
import { addedTexts, createTrainer, nowText, traceText } from "../trainer.mjs";
import { NAMES_SCHEMA, adjusterFirstMessage } from "../training-roles.mjs";
import { createTraining, readRounds, readTraining, trainingDir } from "../training-store.mjs";

const MATTERS = 8;
const model = (id, name) => ({ key: `invented/${id}`, providerId: "invented", providerName: "Invented", modelId: id, name, vendor: "Invented", effort: null });
const MODELS = { trained: model("small", "Invented Small"), reference: model("strong", "Invented Strong"), judge: model("judge", "Invented Judge"), adjuster: model("adjuster", "Invented Adjuster") };
const FAKE_ENGINE = { options: () => [], presets: () => [], tools: () => [], check: () => ({ ok: true, problems: [] }), sessions: async () => [], removeSession: async () => {} };
/** An engine with one option set for a whole harness and one set per agent. */
const OPTIONS_ENGINE = {
  ...FAKE_ENGINE,
  options: () => [
    { id: "pace", title: "Pace", options: [{ id: "wait", kind: "number", label: "Wait" }] },
    { id: "texts", title: "Texts", options: [{ id: "note", kind: "text", label: "Note", perAgent: true }] },
  ],
};
const GENERAL = ["You make what is asked in the folder you are given. Check every file you wrote before you finish. Make it better, at level 1 2 3 4 5 6 7 8. A fluke. Add a note."];

/** The place's items: one agent leading its node, with a collaborator it launches, in a workflow from the user to it. */
function placeItems() {
  const agent = { id: randomUUID(), name: "Lamp maker", description: "", toolDescription: "Makes what is asked.", models: [], prompts: [{ text: "You make what is asked, in the folder you are given." }], tools: ["vendor/deepseek-harness/files/read.json", "littlewhale/agents/subagent.json"] };
  const tester = { id: randomUUID(), name: "Lamp tester", description: "", toolDescription: "Checks what was made.", models: [], prompts: [{ text: "You check what was made." }], tools: ["vendor/deepseek-harness/files/read.json"] };
  const memory = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: "none" };
  const swarm = { id: randomUUID(), name: "Solo", agents: [{ agentId: agent.id, startOnLaunch: true, memory }, { agentId: tester.id, startOnLaunch: false, memory }], switchModel: false, switchEffort: false, subagents: { enabled: true, agentIds: [tester.id], parallel: 1, serial: 4 }, messaging: false };
  const harness = { id: randomUUID(), name: "Maker", swarmIds: [swarm.id], options: {}, agentOptions: {} };
  const workflow = {
    id: randomUUID(),
    name: "Lamps",
    startId: "u",
    nodes: [
      { id: "u", kind: "user", label: "User", x: 0, y: 0 },
      { id: "h", kind: "harness", harnessId: harness.id, label: "Maker", x: 200, y: 0 },
    ],
    edges: [
      { from: "u", to: "h" },
      { from: "h", to: "u" },
    ],
  };
  return { workflows: [workflow], harnesses: [harness], swarms: [swarm], agents: [agent, tester], prompts: new Map() };
}

/** A problem set of two lamps in the home: the desk lamp trained on, the porch lamp kept aside. */
async function writeSet(home, arrives = { on: "message" }) {
  const folder = join(home, "problem-sets", "lamps");
  const problems = { desk: "# A desk lamp\nMake a desk lamp that lights a desk.", porch: "# A porch lamp\nMake a porch lamp that lights a porch at night." };
  for (const [dir, text] of Object.entries(problems)) {
    await mkdir(join(folder, "problems", dir), { recursive: true });
    await writeFile(join(folder, "problems", dir, "problem.md"), `${text}\n`);
  }
  const set = { name: "Lamps", kind: "Lamps that light a room.", arrives, problems: [{ dir: "desk", name: "A desk lamp", side: "train" }, { dir: "porch", name: "A porch lamp", side: "aside" }] };
  await writeFile(join(folder, "set.json"), JSON.stringify(set));
}

/** The level a version's prompt asks for ("level N"), 2 when it names none. */
const levelOf = (prompt) => Number(/level (\d)/.exec(prompt ?? "")?.[1] ?? 2);
/** The index of a run, from its folder. */
const indexOf = (folder) => Number(basename(folder));
/** A run's score: the reference does every matter; a version its level, one more on every second run (the noise). */
function defaultScore({ candidate, folder }) {
  if (!candidate) return MATTERS;
  return Math.min(MATTERS, levelOf(leadPrompt(candidate.version)) + (indexOf(folder) % 2 === 0 ? 1 : 0));
}

/** The folders of the place's agents in a version. */
const LEAD = "lamp-maker";
const TESTER = "lamp-tester";
/** The trained agent's prompt in a version. */
const leadPrompt = (version) => version.agents[LEAD].prompt;
/** Writes an agent's prompt, the trained agent's by default, in the adjuster's version/. */
async function edit(folder, prompt, agent = LEAD) {
  await writeFile(join(folder, "version", "agents", agent, "prompt.md"), prompt);
}
const BASE_PROMPT = "You make what is asked, in the folder you are given.";
const answer = { reason: "The model stops early.", expect: "More of the work is done." };

/**
 * A trainer over a home with the lamps, its stand-ins recording every call. `adjust(input, call)` is the adjuster:
 * it edits `input.folder`'s version/ and answers.
 */
async function setUp(t, { setup = {}, score = defaultScore, adjust, names = () => ({ names: false, where: "" }), onRun = async () => {}, onRole = async () => {}, arrives, readBoard, items: given = null, engine = FAKE_ENGINE, runtime = null, root = null, asked = () => ({ answered: 0, endedOnQuestion: false }) } = {}) {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-trainer-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  await writeSet(home, arrives);
  const items = given ?? placeItems();
  const calls = { place: [], roles: [], adjuster: [] };
  let trainer;
  const place = async (input) => {
    calls.place.push(input);
    await onRun(input, trainer);
    const scored = score(input);
    if (typeof scored === "object") return { counted: false, stop: scored.stop };
    const { folder } = input;
    await mkdir(join(folder, "files"), { recursive: true });
    await writeFile(join(folder, "output.md"), `# Answer\nscore ${scored}\n`);
    // As a run of the whole workflow leaves it: each harness node's part of the trace, and the nodes that worked.
    const worked = input.place.workflow.nodes.filter((node) => node.kind === "harness").map((node) => ({ id: node.id, label: node.label }));
    await writeFile(join(folder, "trace.jsonl"), worked.map((node) => `${JSON.stringify({ node: node.id, sessionId: `s-${node.id}`, type: "tool/call", data: { name: "read", arguments: "{}" } })}\n`).join(""));
    await writeFile(join(folder, "run.json"), JSON.stringify({ worked, messages: [] }));
    await writeFile(join(folder, "failures.json"), "[]\n");
    await writeFile(join(folder, "stats.json"), JSON.stringify({ cost: null, unanswered: { approvals: 0, questions: 0 }, asked: asked(input) }));
    return { counted: true, stop: null };
  };
  const role = async (input) => {
    calls.roles.push(input);
    await onRole(input, trainer);
    if (input.role === "matterLister") return { answer: { matters: Array.from({ length: MATTERS }, (_, index) => ({ text: `Matter ${index + 1}`, in1: true, in2: true })) }, error: null, session: "lister", cost: null };
    if (input.role === "judge" && input.schema === NAMES_SCHEMA) return { answer: names(input), error: null, session: "names", cost: null };
    if (input.role === "judge") {
      const score = Number(/score (\d+)/.exec(await readFile(join(input.folder, "judged", "output.md"), "utf8"))[1]);
      const matters = Object.fromEntries(Array.from({ length: MATTERS }, (_, index) => [String(index + 1), { has: index < score ? "whole" : "none", repeated: 0 }]));
      return { answer: { matters, beyond: [], remark: "It does less." }, error: null, session: "judge", cost: null };
    }
    calls.adjuster.push(input);
    const answered = await adjust(input, calls.adjuster.length);
    return { answer: answered, error: null, session: input.session ?? "adjuster-session", cost: null };
  };
  trainer = createTrainer({
    home,
    engine: async () => engine,
    engineHome: home,
    ...(root ? { root } : {}),
    runtime: runtime ?? (async () => ({ providers: [], listings: async () => ({}), modelSettings: {}, env: {}, mcpSecrets: {} })),
    items: async () => items,
    ...(readBoard ? { readBoard: (id) => readBoard(id, items) } : {}),
    place,
    role,
    checkDefinition: async () => [],
    general: async () => GENERAL,
    random: () => 0,
  });
  const [workflow] = items.workflows;
  const training = await createTraining(home, {
    name: "Lamps",
    setup: { workflowId: workflow.id, nodeId: "h", agentId: items.agents[0].id, models: MODELS, problemSet: "lamps", sides: { desk: "train", porch: "aside" }, rounds: 2, runs: 2, certainty: 50, patience: 2, atOnce: 1, othersAtOnce: 4, answer: "", answered: 1, ...setup },
  });
  const run = async () => {
    await trainer.start(training.id);
    await trainer.whenIdle(training.id);
  };
  const dir = trainingDir(home, training.id);
  /** Another training in the same home, its set-up the first's with `more`, run to its end: its calls only. */
  const another = async ({ setup: more = {}, again = false } = {}) => {
    const first = await readTraining(home, training.id);
    const made = await createTraining(home, { name: "Lamps again", setup: { ...first.setup, ...more } });
    const before = { place: calls.place.length, roles: calls.roles.length };
    await trainer.start(made.id, again ? { again } : {});
    await trainer.whenIdle(made.id);
    const roles = calls.roles.slice(before.roles);
    return {
      id: made.id,
      dir: trainingDir(home, made.id),
      place: calls.place.slice(before.place),
      references: calls.place.slice(before.place).filter((input) => input.candidate === null),
      zero: calls.place.slice(before.place).filter((input) => input.folder.split(sep).join("/").includes("/runs/0/")),
      lists: roles.filter((input) => input.role === "matterLister"),
      judgements: roles.filter((input) => input.role === "judge" && input.schema !== NAMES_SCHEMA),
      rounds: () => readRounds(home, made.id),
      training: () => readTraining(home, made.id),
    };
  };
  return { home, id: training.id, dir, items, calls, trainer, run, another, rounds: () => readRounds(home, training.id), training: () => readTraining(home, training.id) };
}

const exists = (path) => readdir(path).then(() => true, () => false);
const placeCalls = (calls, part) => calls.place.filter((input) => input.folder.split(sep).join("/").includes(part));

/** Every file of a folder, path → text. */
async function allFiles(folder) {
  const files = new Map();
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) files.set(relative(folder, join(entry.parentPath, entry.name)).split(sep).join("/"), await readFile(join(entry.parentPath, entry.name), "utf8"));
  }
  return files;
}

test("round 0 runs the reference twice and judges version 0 twice", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: async () => ({ ...answer, wanted: "Nothing yet." }) });
  await s.run();
  const references = s.calls.place.filter((input) => input.candidate === null);
  assert.equal(references.length, 4, "two runs of each problem");
  assert.ok(references.every((input) => input.reasoning === true && input.model.modelId === "strong"));
  assert.equal(s.calls.roles.filter((input) => input.role === "matterLister").length, 2, "the matters are listed once per problem");
  for (const problem of ["desk", "porch"]) {
    for (const index of [1, 2]) {
      const judged = JSON.parse(await readFile(join(s.dir, "runs", "0", problem, String(index), "judgements.json"), "utf8"));
      assert.equal(judged.judgements.length, 2, "each run of version 0 judged twice");
      const ceiling = JSON.parse(await readFile(join(s.dir, "reference", problem, String(index), "judgements.json"), "utf8"));
      assert.equal(ceiling.judgements.length, 1, "each reference run judged once, for the ceiling");
    }
  }
  const [zero] = await s.rounds();
  assert.equal(zero.round, 0);
  assert.equal(zero.best, 0);
  assert.ok(zero.noise.nearness > 0, "the noise is measured");
  assert.equal(zero.judgeFlips, 0);
  const training = await s.training();
  assert.equal(training.summary.reference.agreement, 1);
  assert.equal(training.summary.reference.aside, 1);
});

test("the adjuster's folder and messages hold no problem kept aside, only its numbers", async (t) => {
  let seen;
  const s = await setUp(t, {
    setup: { rounds: 2, patience: 5 },
    adjust: async (input, call) => {
      seen = await allFiles(input.folder);
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level ${call === 1 ? 7 : 1}.\n`);
      return answer;
    },
  });
  await s.run();
  for (const { message } of s.calls.adjuster) assert.doesNotMatch(message, /porch|at night/i, "its messages name nothing of the problem kept aside");
  assert.ok(seen.has("problems/desk/problem.md"));
  assert.ok(seen.has("problems/desk/reference-1/output.md"));
  assert.ok(seen.has("rounds/0/desk/1/judgement.md"));
  assert.ok(seen.has("version/agents/lamp-maker/prompt.md"));
  assert.ok(seen.has("version/agents/lamp-tester/prompt.md"), "the collaborator's files are the adjuster's to edit");
  assert.ok(seen.has("place/agent.md"));
  assert.match(seen.get("rounds/1/summary.md"), /^Its change was kept/m);
  assert.match(seen.get("rounds/1/summary.md"), /^The 1 problem kept aside, which you never see: nearness \d\.\d\d/m);
  for (const [path, text] of seen) {
    assert.doesNotMatch(path, /porch/, path);
    assert.doesNotMatch(text, /porch/i, `${path} names nothing of the problem kept aside`);
  }
});

/** The lamps' items in a workflow of two harness nodes: Maker, whose answer goes to Checking, whose answer is the end's. */
function chainItems() {
  const items = placeItems();
  const checker = { id: randomUUID(), name: "Lamp checker", description: "", toolDescription: "", models: [], prompts: [{ text: "You check the lamp." }], tools: ["vendor/deepseek-harness/files/read.json"] };
  const memory = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: "none" };
  const swarm = { id: randomUUID(), name: "Checks", agents: [{ agentId: checker.id, startOnLaunch: true, memory }], switchModel: false, switchEffort: false, subagents: { enabled: false, agentIds: [checker.id], parallel: 1, serial: 4 }, messaging: false };
  const harness = { id: randomUUID(), name: "Checking", swarmIds: [swarm.id], options: {}, agentOptions: {} };
  const [workflow] = items.workflows;
  workflow.startId = "h";
  workflow.nodes = [workflow.nodes[1], { id: "c", kind: "harness", harnessId: harness.id, label: "Check", x: 400, y: 0 }, { id: "e", kind: "user", label: "Done", x: 600, y: 0 }];
  workflow.edges = [{ from: "h", to: "c" }, { from: "c", to: "e" }];
  return { ...items, harnesses: [...items.harnesses, harness], swarms: [...items.swarms, swarm], agents: [...items.agents, checker] };
}

test("the adjuster's folder shows the whole workflow: an index of every node and where each part is, and every run's trace with each node's part", async (t) => {
  let seen;
  const s = await setUp(t, {
    items: chainItems(),
    setup: { rounds: 1 },
    adjust: async (input) => {
      seen = await allFiles(input.folder);
      return { ...answer, wanted: "Nothing yet." };
    },
  });
  await s.run();
  assert.match(seen.get("README.md"), /`place\/workflow\.md`: start here/);
  const workflow = seen.get("place/workflow.md");
  assert.match(workflow, /It starts at Maker \(`h`\), where the problem arrives; it ends at Done \(`e`\), where its result goes\./);
  assert.match(workflow, /Look first at the node Maker \(`h`\), the agent you train: version\/agents\/lamp-maker\//);
  assert.match(workflow, /^- Maker \(`h`\): harnesses\/maker\/, swarms\/solo\/ \[lamp-maker \(starts\), lamp-tester\]\.$/m);
  assert.match(workflow, /^- Check \(`c`\): harnesses\/checking\/, swarms\/checks\/ \[lamp-checker \(starts\)\]\.$/m);
  assert.match(workflow, /^- Done \(`e`\): a user\.$/m);
  assert.match(workflow, /^- Maker \(`h`\) → Check \(`c`\)$/m);
  for (const path of ["version/workflow.json", "version/harnesses/maker/options.json", "version/harnesses/checking/harness.json", "version/swarms/checks/swarm.json", "version/agents/lamp-checker/prompt.md"]) assert.ok(seen.has(path), path);
  const trace = seen.get("rounds/0/desk/1/trace.md");
  assert.ok(trace.indexOf("# Node Maker") >= 0 && trace.indexOf("# Node Check") > trace.indexOf("# Node Maker"), trace);
  assert.match(seen.get("problems/desk/reference-1/trace.md"), /# Node Check/);
});

test("every run is given the set-up's answer and number of questions answered; the sheet counts the questions answered and the runs that ended on a question, and the adjuster is told both are rightful", async (t) => {
  let seen;
  const endedIn = (input) => input.folder.split(sep).join("/").endsWith("/runs/0/desk/2");
  const s = await setUp(t, {
    setup: { rounds: 1, answer: "Decide it yourself, and go on.", answered: 2 },
    asked: (input) => (endedIn(input) ? { answered: 2, endedOnQuestion: true } : { answered: 1, endedOnQuestion: false }),
    adjust: async (input) => {
      seen = await allFiles(input.folder);
      return { ...answer, wanted: "Nothing yet." };
    },
  });
  await s.run();
  for (const input of s.calls.place) assert.deepEqual(input.person, { answer: "Decide it yourself, and go on.", answered: 2 }, input.folder);
  const { summary } = await s.training();
  const runs = s.calls.place.length;
  assert.deepEqual(summary.asked, { answered: runs + 1, endedOnQuestion: 1 });
  const agent = seen.get("place/agent.md");
  assert.ok(agent.includes("## Questions to the person"), agent);
  assert.ok(agent.includes('In this training, the person answers up to 2 questions of a run with: "Decide it yourself, and go on."'), agent);
  assert.ok(agent.includes("A run that ended on a question ended rightly: asking the person is a legitimate end of the work, not a fault to train away."), agent);
  assert.match(seen.get("rounds/0/summary.md"), /^- desk: .*; run 2 ended on a question to the person, a legitimate end$/m);
  assert.match(seen.get("rounds/0/desk/2/asked.md"), /^It asked the person 3 questions: 2 were answered, and it ended on the next one\. Asking is a legitimate end of a run, not a fault\.$/m);
  assert.match(seen.get("rounds/0/desk/1/asked.md"), /^It asked the person 1 question, which was answered\.$/m);
  assert.match(seen.get("README.md"), /`asked\.md`/);
});

test("with no answer set, the adjuster is told that nobody answers and that a question ends a run rightly", async (t) => {
  let seen;
  const s = await setUp(t, {
    setup: { rounds: 1, answer: "", answered: 2 },
    adjust: async (input) => {
      seen = await allFiles(input.folder);
      return { ...answer, wanted: "Nothing yet." };
    },
  });
  await s.run();
  const agent = seen.get("place/agent.md");
  assert.ok(agent.includes("In this training, nobody answers the person's questions: a question ends the run."), agent);
  assert.ok(agent.includes("A run that ended on a question ended rightly"), agent);
});

test("version 0's runs are taken from an earlier training only when its answer and its number of questions answered are this one's", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1, answer: "Decide.", answered: 2 }, adjust: async () => ({ ...answer, wanted: "Nothing yet." }) });
  await s.run();
  const otherAnswer = await s.another({ setup: { answer: "Ask again later." } });
  assert.equal(otherAnswer.references.length, 0, "the reference is taken as before");
  assert.equal(otherAnswer.zero.length, 4, "another answer: version 0 runs");
  assert.equal((await otherAnswer.training()).taken.desk.runs, null);
  const otherCount = await s.another({ setup: { answered: 3 } });
  assert.equal(otherCount.zero.length, 4, "another number of questions answered: version 0 runs");
  const same = await s.another();
  assert.equal(same.zero.length, 0, "the same two: taken");
});

test("the adjuster's first message names the model under training and the reference", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: async () => ({ ...answer, wanted: "Nothing yet." }) });
  await s.run();
  assert.equal(s.calls.adjuster[0].message, adjusterFirstMessage({ agent: "Lamp maker", workflow: "Lamps", model: MODELS.trained, references: [MODELS.reference] }));
  assert.match(s.calls.adjuster[0].message, /Invented Small \(Invented\)[\s\S]*Invented Strong \(Invented\)/);
});

test("the round's note says whether the change was kept and why, with the numbers of the problems kept aside", async (t) => {
  const s = await setUp(t, {
    setup: { rounds: 3, patience: 5 },
    adjust: async (input, call) => {
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level ${call === 1 ? 7 : 1}.\n`);
      return answer;
    },
  });
  await s.run();
  const [, kept, lost] = s.calls.adjuster.map((input) => input.message);
  const lines = await s.rounds();
  assert.equal(lines[1].best, 1, "round 1 was kept");
  assert.equal(lines[2].best, 1, "round 2 was not");
  const numbers = (round) => `^Round ${round} is measured\\.\\n(.+)\\nProblems trained on: nearness \\d\\.\\d\\d \\(the best before it: \\d\\.\\d\\d; the noise band: \\d\\.\\d\\d\\), tool failures 0 \\(the best before it: 0\\)\\.\\nThe 1 problem kept aside, which you never see: nearness \\d\\.\\d\\d \\(the best before it: \\d\\.\\d\\d; the noise band: \\d\\.\\d\\d\\), tool failures 0 \\(the best before it: 0\\)\\.\\nrounds/${round}/ holds its runs\\. version/ holds the best version\\. Make the next change\\.$`;
  assert.match(kept, new RegExp(numbers(1)));
  assert.match(kept, /^Its change was kept: it did better than the best version, beyond the noise, on the problems kept aside, and again on more runs\.$/m);
  assert.match(lost, new RegExp(numbers(2)));
  assert.match(lost, /^Its change was not kept: it did not do better than the best version, beyond the noise, on the problems kept aside\.$/m);
});

test("a change that helps the problems trained on and not those kept aside is told so, in its note and in its round's summary", async (t) => {
  let summary;
  const s = await setUp(t, {
    setup: { rounds: 2, patience: 5 },
    // The change raises the desk lamp and lowers the porch lamp: it fits the case it sees.
    score: (input) => (input.candidate && /Fit the case/.test(leadPrompt(input.candidate.version)) ? (input.problem.title === "A desk lamp" ? 6 : 1) : defaultScore(input)),
    adjust: async (input, call) => {
      if (call === 2) summary = await readFile(join(input.folder, "rounds", "1", "summary.md"), "utf8");
      await edit(input.folder, `${BASE_PROMPT}\nFit the case.${call === 2 ? " Add a note." : ""}\n`);
      return answer;
    },
  });
  await s.run();
  const sentence = "It helped the problems you can see and not the ones you cannot: the sign of a change that fits these problems rather than the work.";
  const note = s.calls.adjuster[1].message;
  assert.ok(note.includes(sentence), note);
  assert.match(note, /^Its change was not kept/m);
  assert.ok(summary.includes(sentence), summary);
  assert.match(summary, /^Its change was not kept/m);
  assert.match(summary, /^The 1 problem kept aside, which you never see: nearness 0\.13 \(the best before it: 0\.31/m);
  for (const text of [note, summary]) assert.doesNotMatch(text, /porch|at night/i);
});

test("a refused change goes back on the same session", async (t) => {
  const s = await setUp(t, {
    setup: { rounds: 1 },
    adjust: async (input, call) => {
      await edit(input.folder, call === 1 ? `${BASE_PROMPT}\nCheck the porch.\n` : `${BASE_PROMPT}\nMake it better, at level 6.\n`);
      return answer;
    },
  });
  await s.run();
  const [first, second] = s.calls.adjuster;
  assert.equal(first.session, null);
  assert.equal(second.session, "adjuster-session", "the refusal goes back on the session the change came from");
  assert.match(second.message, /^Your change was not taken:\n- Your change names something particular to the problems: 'porch'/);
  assert.doesNotMatch(second.message, /A porch lamp|at night/);
  const [, line] = await s.rounds();
  assert.equal(line.version, 1);
  assert.deepEqual(line.flags, [{ type: "word", words: "porch" }]);
  assert.equal(line.refused.length, 1);
  assert.match(await readFile(join(s.dir, "versions", "1", "agents", LEAD, "prompt.md"), "utf8"), /level 6/);
});

const SOFTWARE = "1e0a0240-0000-4000-8000-000000000001";
const ARCHITECT_FLOW = "1e0a0230-0000-4000-8000-000000000002";
/** The Software development board, its Architect running the lamps' workflow: a story in Refinement reaches node h. */
async function softwareBoard(id, items) {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-trainer-board-"));
  try {
    const boards = boardsApi({ home, readJson: async () => null, json: () => {}, writeState: async () => {}, serialize: (job) => job(), readPredefined: () => readBuiltins("boards") });
    const board = await boards.readBoard(id);
    return { ...board, actors: board.actors.map((actor) => (actor.workflowId === ARCHITECT_FLOW ? { ...actor, workflowId: items.workflows[0].id } : actor)) };
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}
/** An adjuster that gives the agent an alias of the board's board_read. */
const boardAliasAdjuster = async (input) => {
  const alias = { name: "look_at_board", description: "Look at the board.", parameters: { type: "object", properties: {} }, calls: "board_read", arguments: {}, replaces: false };
  await writeFile(join(input.folder, "version", "agents", LEAD, "tool-aliases.json"), JSON.stringify([alias]));
  return answer;
};

test("a change whose alias calls a board's tool is taken when the problems arrive on a board, and refused when they arrive as a message", async (t) => {
  const onBoard = await setUp(t, { setup: { rounds: 1 }, arrives: { on: "board", board: SOFTWARE, column: "refinement", type: "story" }, readBoard: softwareBoard, adjust: boardAliasAdjuster });
  await onBoard.run();
  assert.equal((await onBoard.training()).stop ?? null, null, JSON.stringify(await onBoard.training()));
  const [, taken] = await onBoard.rounds();
  assert.deepEqual(taken.refused, []);
  assert.equal(taken.version, 1);
  assert.equal(onBoard.calls.adjuster.length, 1);

  const asMessage = await setUp(t, { setup: { rounds: 1 }, adjust: boardAliasAdjuster });
  await asMessage.run();
  assert.match(asMessage.calls.adjuster[1].message, /the tool alias "look_at_board" calls board_read, which Lamp maker does not have/);
});

test("the same folder twice ends the round with no change", async (t) => {
  const s = await setUp(t, {
    setup: { rounds: 1 },
    adjust: async (input, call) => {
      if (call === 1) await writeFile(join(input.folder, "version", "plan.md"), "A plan.\n");
      return answer;
    },
  });
  await s.run();
  assert.equal(s.calls.adjuster.length, 2);
  assert.match(s.calls.adjuster[1].message, /version\/ has no file plan\.md/);
  const [, line] = await s.rounds();
  assert.equal(line.version, null);
  assert.equal(line.refused.length, 2);
  assert.match(line.noChange, /as it was refused/);
  assert.equal(await exists(join(s.dir, "versions", "1")), false);
  assert.equal(placeCalls(s.calls, "runs/1/").length, 0, "nothing is measured");
});

test("an answer's wanted is on the round's line; with no edit it ends the round with no change", async (t) => {
  const wanted = "A hook that runs the tests after every edit.";
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: async () => ({ ...answer, wanted }) });
  await s.run();
  const [, line] = await s.rounds();
  assert.equal(line.version, null);
  assert.equal(line.change.wanted, wanted);
  assert.match(line.noChange, /wanted a change/);
  assert.equal(placeCalls(s.calls, "runs/1/").length, 0);
});

test("a win becomes the best only once confirmed on more runs", async (t) => {
  const s = await setUp(t, {
    setup: { rounds: 2, patience: 5 },
    // Round 1's version wins its first runs and loses on the runs that confirm; round 2's wins on both.
    score: (input) => (input.candidate && /fluke/.test(leadPrompt(input.candidate.version)) && indexOf(input.folder) > 2 ? 0 : defaultScore(input)),
    adjust: async (input, call) => {
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level ${call === 1 ? "3. A fluke." : "7."}\n`);
      return answer;
    },
  });
  await s.run();
  const [, fluke, win] = await s.rounds();
  assert.equal(fluke.better, true);
  assert.equal(fluke.confirmed, false);
  assert.equal(fluke.best, 0);
  assert.equal(placeCalls(s.calls, "runs/1/porch/").length, 4, "the side that decides ran its runs again");
  assert.equal(placeCalls(s.calls, "runs/1/desk/").length, 2, "the side trained on did not");
  assert.equal(win.better, true);
  assert.equal(win.confirmed, true);
  assert.equal(win.best, 2);
  assert.equal(win.anchor, 2);
  assert.equal(Object.values(win.marks.aside.problems)[0].runs.length, 4, "its marks stand on every run of it");
});

test("every round starts from the best", async (t) => {
  const versions = [];
  const s = await setUp(t, {
    setup: { rounds: 3, patience: 5 },
    adjust: async (input, call) => {
      versions.push(await readFile(join(input.folder, "version", "agents", LEAD, "prompt.md"), "utf8"));
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level ${[1, 7, 5][call - 1]}.\n`);
      return answer;
    },
  });
  await s.run();
  assert.equal(versions[0], BASE_PROMPT, "round 1 starts from version 0");
  assert.equal(versions[1], BASE_PROMPT, "round 2 starts from version 0: round 1 lost");
  assert.match(versions[2], /level 7/, "round 3 starts from round 2's version, the best");
  assert.match(await readFile(join(s.dir, "versions", "1", "agents", LEAD, "prompt.md"), "utf8"), /level 1/, "a candidate that lost stays in versions/");
});

test("it stops after the rounds without gain", async (t) => {
  const s = await setUp(t, {
    setup: { rounds: 9, patience: 2 },
    adjust: async (input, call) => {
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level 1. ${"A note. ".repeat(call)}\n`);
      return answer;
    },
  });
  await s.run();
  assert.equal((await s.rounds()).length, 3, "round 0 and two rounds without gain");
  const training = await s.training();
  assert.equal(training.state, "finished");
  assert.equal(training.stopReason, "2 rounds in a row without gain.");
  assert.equal(training.applied, false);
});

test("Stop ends after the run under way and runs the closing measure", async (t) => {
  let stopped = false;
  const s = await setUp(t, {
    setup: { rounds: 5, patience: 5 },
    onRun: async (input, trainer) => {
      if (!stopped && input.folder.split(sep).join("/").includes("runs/2/")) {
        stopped = true;
        await trainer.stop(basename(join(input.folder, "..", "..", "..", "..")));
      }
    },
    adjust: async (input, call) => {
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level 7.${call > 1 ? " Add a note." : ""}\n`);
      return answer;
    },
  });
  await s.run();
  assert.equal(placeCalls(s.calls, "runs/2/").length, 1, "the run under way ended, and no other started");
  assert.equal((await s.rounds()).length, 2, "the round under way is not counted");
  const training = await s.training();
  assert.equal(training.state, "finished");
  assert.equal(training.stopReason, "Stopped by the person.");
  assert.equal(placeCalls(s.calls, "closing/").length, 4, "the closing measure ran: version 0 and the best, twice on the problem kept aside");
  assert.equal(training.applied, true);
});

test("Stop pressed during the closing measure ends each run after its call under way, and nothing applies", async (t) => {
  let stopped = false;
  const closingCalls = new Map();
  const s = await setUp(t, {
    setup: { rounds: 1 },
    // In the closing measure the team never gives a verdict, on a board with no limit: it is called until Stop.
    onRun: async (input, trainer) => {
      if (!input.folder.split(sep).join("/").includes("closing/")) return;
      for (let number = 1; ; number += 1) {
        input.onCall(number);
        closingCalls.set(input.folder, number);
        if (!stopped && number === 3) {
          stopped = true;
          await trainer.stop(basename(join(input.folder, "..", "..", "..", "..")));
        }
        if (await input.stopping()) return;
        assert.ok(number < 50, "Stop reaches the run");
      }
    },
    adjust: async (input) => {
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level 7.\n`);
      return answer;
    },
  });
  await s.run();
  assert.equal(stopped, true, "the closing measure ran");
  assert.deepEqual([...closingCalls.values()], [3], "the run under way ended after its call under way, and no other run started");
  const training = await s.training();
  assert.equal(training.state, "finished");
  assert.equal(training.applied, false, "the best does not come into use");
  assert.equal(training.stopReason, "Stopped by the person during the closing measure, so nothing applies.");
  assert.equal(training.summary.closing.stopped, true);
  assert.equal(JSON.parse(await readFile(join(s.dir, "closing.json"), "utf8")).stopped, true);
});

test("a training stopped before its closing measure runs it whole, and the person can stop it there", async (t) => {
  let stopped = 0;
  const s = await setUp(t, {
    setup: { rounds: 5, patience: 5 },
    onRun: async (input, trainer) => {
      const where = input.folder.split(sep).join("/");
      const id = basename(join(input.folder, "..", "..", "..", ".."));
      if (stopped === 0 && where.includes("runs/2/")) {
        stopped = 1;
        await trainer.stop(id);
      } else if (where.includes("closing/")) {
        assert.equal(await input.stopping(), false, "the earlier Stop does not cut the closing measure");
        assert.equal((await trainer.status(id)).state, "training", "Stop can be pressed again");
      }
    },
    adjust: async (input, call) => {
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level 7.${call > 1 ? " Add a note." : ""}\n`);
      return answer;
    },
  });
  await s.run();
  assert.equal(placeCalls(s.calls, "closing/").length, 4, "the closing measure ran whole");
  const training = await s.training();
  assert.equal(training.stopReason, "Stopped by the person.");
  assert.equal(training.summary.closing.stopped, false);
});

test("best is version 0: no gain, nothing applied", async (t) => {
  const s = await setUp(t, {
    setup: { rounds: 1 },
    adjust: async (input) => {
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level 1.\n`);
      return answer;
    },
  });
  await s.run();
  const training = await s.training();
  assert.equal(training.state, "finished");
  assert.equal(training.applied, false);
  assert.equal(training.summary.closing.shown, false);
  assert.equal(placeCalls(s.calls, "closing/").length, 0, "no fresh runs for version 0 against itself");
});

test("a gain that does not hold on fresh runs is not applied", async (t) => {
  const s = await setUp(t, {
    setup: { rounds: 1 },
    score: (input) => (input.folder.split(sep).join("/").includes("closing/") && input.candidate && /level 7/.test(leadPrompt(input.candidate.version)) ? 2 + (indexOf(input.folder) % 2 === 0 ? 1 : 0) : defaultScore(input)),
    adjust: async (input) => {
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level 7.\n`);
      return answer;
    },
  });
  await s.run();
  const lines = await s.rounds();
  assert.equal(lines[1].best, 1, "it won in its round");
  const training = await s.training();
  assert.equal(training.applied, false);
  assert.equal(training.summary.closing.shown, false);
  assert.equal(placeCalls(s.calls, "closing/1/").length, 2);
});

test("a training stopped mid-round resumes at its first unfinished step, and a round whose version exists does not call the adjuster again", async (t) => {
  let failed = false;
  const s = await setUp(t, {
    setup: { rounds: 1 },
    score: (input) => {
      if (!failed && input.folder.split(sep).join("/").includes("runs/1/porch/1")) {
        failed = true;
        return { stop: "The provider of Invented Small failed: down" };
      }
      return defaultScore(input);
    },
    adjust: async (input) => {
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level 7.\n`);
      return answer;
    },
  });
  await s.run();
  let training = await s.training();
  assert.equal(training.state, "stopped");
  assert.equal(training.stopReason, "The provider of Invented Small failed: down");
  assert.equal(placeCalls(s.calls, "runs/1/porch/2").length, 0, "no run starts after the provider failed");
  await s.trainer.continue(s.id);
  await s.trainer.whenIdle(s.id);
  training = await s.training();
  assert.equal(training.state, "finished");
  assert.equal(s.calls.adjuster.length, 1, "the round's version exists: the adjuster is not called again");
  assert.equal(placeCalls(s.calls, "runs/1/desk/1").length, 1, "a finished run is kept");
  assert.equal(placeCalls(s.calls, "runs/1/porch/1").length, 2, "the failed run runs again");
  assert.equal(placeCalls(s.calls, "runs/0/").length, 4, "round 0 is not run again");
});

test("a training whose copy of its problem set no longer reads stops when it starts or resumes, with the reader's sentence", async (t) => {
  let failed = false;
  const s = await setUp(t, {
    setup: { rounds: 1 },
    score: (input) => {
      if (!failed && input.folder.split(sep).join("/").includes("runs/1/porch/1")) {
        failed = true;
        return { stop: "The provider of Invented Small failed: down" };
      }
      return defaultScore(input);
    },
    adjust: async (input) => {
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level 7.\n`);
      return answer;
    },
  });
  await s.run();
  assert.equal((await s.training()).state, "stopped");
  // A file of an earlier form of a problem set, left in the training's copy.
  await writeFile(join(s.dir, "problems", "problems", "desk", "above.json"), "[]");
  const before = s.calls.place.length;
  await s.trainer.continue(s.id);
  await s.trainer.whenIdle(s.id);
  const training = await s.training();
  assert.equal(training.state, "stopped");
  assert.equal(training.stopReason, "The training's copy of its problem set does not read: problems/desk/above.json: no part of a problem, which holds problem.md, folder/, before.json and the folders its work entries name");
  assert.equal(s.calls.place.length, before, "no run starts");
});

test("an earlier training whose copy of its problem set no longer reads gives nothing to take, and a new training measures what it would have taken", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await s.run();
  await writeFile(join(s.dir, "problems", "problems", "desk", "above.json"), "[]");
  const third = await s.another();
  assert.equal(third.zero.length, 4, "version 0's runs on the same whole place are measured: nothing is taken from the training whose copy does not read");
  assert.equal(third.references.length, 0, "the references are the library's, which the copy does not touch");
  assert.equal((await third.training()).state, "finished");
});

test("a closing measure under way runs again", async (t) => {
  let failed = false;
  const s = await setUp(t, {
    setup: { rounds: 1 },
    score: (input) => {
      if (!failed && input.folder.split(sep).join("/").includes("closing/1/porch/1")) {
        failed = true;
        return { stop: "The provider of Invented Small failed: down" };
      }
      return defaultScore(input);
    },
    adjust: async (input) => {
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level 7.\n`);
      return answer;
    },
  });
  await s.run();
  assert.equal((await s.training()).state, "stopped");
  assert.equal(placeCalls(s.calls, "closing/0/porch/1").length, 1);
  await s.trainer.continue(s.id);
  await s.trainer.whenIdle(s.id);
  const training = await s.training();
  assert.equal(training.state, "finished");
  assert.equal(placeCalls(s.calls, "closing/0/porch/1").length, 2, "the closing measure ran again whole, on fresh runs");
  assert.equal(training.applied, true);
  assert.equal(training.summary.closing.shown, true);
});

test("a change the judge says names a problem goes back, quoting the change's words only", async (t) => {
  let asked = 0;
  const s = await setUp(t, {
    setup: { rounds: 1 },
    names: () => (asked++ === 0 ? { names: true, where: "a porch lantern glowing at night" } : { names: false, where: "" }),
    adjust: async (input, call) => {
      await edit(input.folder, call === 1 ? `${BASE_PROMPT}\nAdd a glowing lantern near the door.\n` : `${BASE_PROMPT}\nMake it better, at level 6.\n`);
      return answer;
    },
  });
  await s.run();
  const names = s.calls.roles.filter((input) => input.schema === NAMES_SCHEMA);
  assert.equal(names.length, 2, "the judge reads every change the guard let through");
  assert.match(names[0].message, /Add a glowing lantern near the door\./);
  assert.match(names[0].message, /A porch lamp/, "beside every problem's text, the one kept aside included");
  const second = s.calls.adjuster[1];
  assert.equal(second.session, "adjuster-session");
  assert.match(second.message, /Your change names a particular problem or its answer: 'Add a glowing lantern near the door\.'/);
  assert.doesNotMatch(second.message, /porch|night/);
  const [, line] = await s.rounds();
  assert.equal(line.version, 1);
  assert.deepEqual(line.flags, [{ type: "judge", words: "Add a glowing lantern near the door." }]);
});

test("Train refuses a set-up that is not ready, naming what is missing in the button's order", async (t) => {
  const s = await setUp(t, { adjust: async () => answer });
  const { createTraining: make } = await import("../training-store.mjs");
  const blank = await make(s.home, { name: "Blank", setup: { workflowId: null, nodeId: null, agentId: null, models: { trained: null, reference: null, judge: null, adjuster: null }, problemSet: null, sides: {}, rounds: 1, runs: 1, certainty: 50, patience: 1, atOnce: 1, othersAtOnce: 4, answer: "", answered: 1 } });
  await assert.rejects(s.trainer.start(blank.id), (error) => {
    assert.equal(error.status, 409);
    assert.deepEqual(error.missing, ["Choose a workflow", "Choose the model to train", "Choose the reference model", "Choose the judge model", "Choose the adjuster model", "Choose a problem set"]);
    return true;
  });
});

test("status answers unchanged until something changes, and says what is happening now", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: async () => ({ ...answer, wanted: "Nothing yet." }) });
  const before = await s.trainer.status(s.id);
  assert.equal(before.state, "set-up");
  assert.deepEqual(await s.trainer.status(s.id, before.signature), { unchanged: true });
  await s.run();
  const after = await s.trainer.status(s.id, before.signature);
  assert.equal(after.state, "finished");
  assert.equal(after.rounds.length, 2);
  assert.equal(after.now, null);
  // The window lays the status over the training it shows: whether it applies and why it stopped come with it.
  assert.equal(after.applied, false);
  assert.equal(typeof after.stopReason, "string");
  assert.equal(before.applied, false);
  assert.equal(before.stopReason, null);
  assert.equal(nowText([{ round: 3, problem: "A desk lamp", run: 2, of: 3, role: "trained" }]), "Round 3 · A desk lamp · run 2 of 3 · the model under training");
});

test("what a change adds: new prompt lines of every agent and new string values, not the files' keys", () => {
  const agent = (prompt, toolDescription) => ({ prompt, agent: { name: "A", toolDescription, tools: ["a"], effort: null, sampling: {}, memory: {}, options: {} }, toolTexts: {}, reminders: [], sanitizer: [], aliases: [] });
  const base = { options: {}, swarm: { launches: [], parallel: 1, serial: 4 }, agents: { lead: agent("One.\nTwo.", "Old."), helper: agent("Help.", "Helps.") } };
  const next = { ...base, options: { notes: { text: "Said once." } }, agents: { lead: agent("One.\nNew line.\nTwo.", "New."), helper: agent("Help.\nHelp well.", "Helps.") } };
  assert.deepEqual(addedTexts(base, next), ["New line.", "Help well.", "Said once.", "New."]);
  assert.deepEqual(addedTexts(base, base), []);
});

test("a trace written out for reading names each session, step, call and result", () => {
  const text = traceText([
    { sessionId: "a", type: "littlewhale/agent", data: { name: "Lamp maker" } },
    { sessionId: "a", type: "step/start", data: {} },
    { sessionId: "a", type: "assistant/message", data: { message: { content: [{ type: "reasoning", text: "I should read." }, { type: "text", text: "Reading." }] } } },
    { sessionId: "a", type: "tool/call", data: { name: "read", arguments: '{"file_path":"a"}' } },
    { sessionId: "a", type: "tool/result", data: { message: { isError: true, content: [{ type: "text", text: "No such file." }] } } },
  ]);
  assert.equal(text, '# Lamp maker\n\n## Step 1\n\nReasoning:\nI should read.\n\nText:\nReading.\n\nCall read: {"file_path":"a"}\n\nResult (error):\nNo such file.\n');
});

test("a round whose change touches only a collaborator's prompt is a change: it is measured, and its diff shows that file", async (t) => {
  const s = await setUp(t, {
    setup: { rounds: 1 },
    adjust: async (input) => {
      await edit(input.folder, "You check what was made, twice: once as it was asked, once as it works.\n", TESTER);
      return answer;
    },
  });
  await s.run();
  const [, line] = await s.rounds();
  assert.equal(line.version, 1);
  assert.equal(line.noChange, undefined);
  assert.deepEqual(line.refused, []);
  assert.match(line.change.diff, /^--- a\/agents\/lamp-tester\/prompt\.md\n\+\+\+ b\/agents\/lamp-tester\/prompt\.md\n/);
  assert.doesNotMatch(line.change.diff, /lamp-maker/);
  assert.equal(placeCalls(s.calls, "runs/1/").length, 4, "the change is measured");
  assert.match(placeCalls(s.calls, "runs/1/")[0].candidate.version.agents[TESTER].prompt, /twice/);
});

test("a collaborator's change that names one problem is caught by the guard, as the trained agent's is", async (t) => {
  const s = await setUp(t, {
    setup: { rounds: 1 },
    adjust: async (input, call) => {
      await edit(input.folder, call === 1 ? "You check what was made.\nCheck the porch.\n" : "You check what was made, twice.\n", TESTER);
      return answer;
    },
  });
  await s.run();
  assert.match(s.calls.adjuster[1].message, /^Your change was not taken:\n- Your change names something particular to the problems: 'porch'/);
  const [, line] = await s.rounds();
  assert.deepEqual(line.flags, [{ type: "word", words: "porch" }]);
  assert.equal(line.version, 1);
});

test("a collaborator's change that breaks an item check is refused with a sentence that names the collaborator", async (t) => {
  const alias = { name: "run_lamp", description: "Run the lamp.", parameters: { type: "object", properties: {} }, calls: "bash", arguments: {}, replaces: false };
  const s = await setUp(t, {
    setup: { rounds: 1 },
    adjust: async (input, call) => {
      if (call === 1) await writeFile(join(input.folder, "version", "agents", TESTER, "tool-aliases.json"), JSON.stringify([alias]));
      return { ...answer, wanted: "Nothing more." };
    },
  });
  await s.run();
  assert.match(s.calls.adjuster[1].message, /version\/agents\/lamp-tester\/tool-aliases\.json: the tool alias "run_lamp" calls bash, which Lamp tester does not have/);
});

/** An engine stand-in with the engine's own options, presets, tools and check, which opens nothing. */
const REGISTRY_ENGINE = {
  ...FAKE_ENGINE,
  options: () => features.map((feature) => ({ id: feature.id, title: feature.title, summary: feature.summary, options: feature.options, behaviors: feature.behaviors ?? [] })),
  presets: () => PRESETS.map((preset) => ({ ...preset, values: presetValues(features, preset.id) })),
  tools: () => families.map((family) => ({ id: family.id, title: family.title, tools: family.tools.map((tool) => ({ id: tool.id, needs: tool.needs ?? {} })) })),
  check: (definition) => checkDefinition(definition, { features, families }),
};
/** The server's runtime, holding the invented models' provider. */
const INVENTED_RUNTIME = async () => ({ providers: [{ id: "invented", kind: "custom", api: "openai", name: "Invented", baseURL: "http://127.0.0.1:9/v1", apiKey: "" }], listings: async () => ({}), modelSettings: {}, env: {}, mcpSecrets: {} });
/** A tool's description in the prompt library, as its prompt file gives it. */
const libraryDescription = async (prompt) => descriptionOf(await readFile(join(import.meta.dirname, "..", "..", "prompts", prompt), "utf8"));

test("each tool's sheet in the adjuster's folder holds what each agent's model reads: the library's text filled in as a run fills it, an agent's own text over it, a board's tools; no text is an object or undefined", async (t) => {
  const items = placeItems();
  const [lead, tester] = items.agents;
  lead.tools.push("vendor/deepseek-harness/files/glob.json", "vendor/deepseek-harness/planning/todo-write.json");
  items.swarms[0].agents[0].memory = { ...items.swarms[0].agents[0].memory, plans: "readwrite" };
  items.harnesses[0].agentOptions = { [tester.id]: { "tool-texts": { toolTexts: [{ tool: "read", parameter: "", text: "Open one lamp's file." }, { tool: "read", parameter: "file_path", text: "The lamp's file." }] } } };
  let seen;
  const s = await setUp(t, {
    items,
    engine: REGISTRY_ENGINE,
    runtime: INVENTED_RUNTIME,
    setup: { rounds: 1 },
    arrives: { on: "board", board: SOFTWARE, column: "refinement", type: "story" },
    readBoard: softwareBoard,
    adjust: async (input) => {
      seen = await allFiles(input.folder);
      return { ...answer, wanted: "Nothing yet." };
    },
  });
  await s.run();
  for (const [path, text] of seen) {
    assert.doesNotMatch(text, /\[object Object\]/, `${path} prints an object as text`);
    assert.doesNotMatch(text, /\bundefined\b/, `${path} prints undefined as text`);
  }

  // An engine tool with a plain description: the library's text; the agent with a text of its own reads that.
  const read = seen.get("place/tools/read.md");
  assert.ok(read.includes(`## As Lamp maker (the agent you train) reads it\n\nDescription:\n\n${await libraryDescription("vendor/deepseek-harness/tools/read.md")}\n`), read);
  assert.match(read, /- `file_path` \(string, required\): Path to read, resolved by the filesystem backend\./);
  assert.match(read, /## As Lamp tester reads it\n\nDescription:\n\nOpen one lamp's file\.\n\nParameters:\n\n- `file_path` \(string, required\): The lamp's file\./);

  // subagent: the list of the agents it may launch, as the engine appends it for this swarm, and only the parameters
  // this harness offers.
  const subagent = seen.get("place/tools/subagent.md");
  assert.match(subagent, /^# subagent\n\n## As Lamp maker \(the agent you train\) reads it\n\nDescription:\n\nLaunch another agent of your swarm/);
  assert.match(subagent, /\n\nAvailable agent types and the tools they have access to:\n- lamp-tester: Checks what was made\.\n/);
  assert.doesNotMatch(subagent, /The harness appends/);
  assert.match(subagent, /- `agent` \(string, required\): Which agent to launch: one of those listed/);
  assert.doesNotMatch(subagent, /`output_schema`/, "no agent it launches has structured_output");

  // Parts the engine fills in from its settings: glob's cap and over-cap wording, todo_write's clause.
  const glob = seen.get("place/tools/glob.md");
  assert.match(glob, /Returns up to 100 paths in modification-time order; a larger result keeps the first paths and reports where the complete list was saved\./);
  assert.doesNotMatch(glob, /\{\{|## When/);
  assert.match(seen.get("place/tools/todo_write.md"), /Add one todo per concrete step before you start\. While work remains, keep exactly one todo `in_progress`\. Mark each todo `completed`/);

  // The board's tools, as the board declares them to the agent it gives them to.
  for (const tool of ["board_read", "ticket_create", "ticket_note", "ticket_finish", "ticket_ask"]) assert.ok(seen.has(`place/tools/${tool}.md`), tool);
  const create = seen.get("place/tools/ticket_create.md");
  assert.match(create, /^# ticket_create\n\n## As Lamp maker \(the agent you train\) reads it\n\nOffered by the board the problems arrive on\.\n\nDescription:\n\nCreate a ticket in your own column, under your story, written as a user story\./);
  assert.match(create, /- `accepted` \(string, required\): What the user can do or see when it is done\./);
});

test("a run's judgement for the adjuster gives each matter's text beside its class, and the remark", async (t) => {
  let seen;
  const s = await setUp(t, {
    setup: { rounds: 1 },
    adjust: async (input) => {
      seen = await allFiles(input.folder);
      return { ...answer, wanted: "Nothing yet." };
    },
  });
  await s.run();
  const judgement = seen.get("rounds/0/desk/1/judgement.md");
  assert.match(judgement, /\n1\. whole: Matter 1\n/);
  assert.match(judgement, /\n8\. none: Matter 8\n/);
  assert.match(judgement, /Remark: It does less\./);
});

// ---- The roles run with reasoning on ---------------------------------------------------------------------------

/** A provider no table knows, and one of a kind whose models the tables know. */
const REASONING_PROVIDERS = [
  { id: "invented", kind: "custom", api: "openai", name: "Invented", baseURL: "https://models.invalid/v1", apiKey: "" },
  { id: "tabled", kind: "openai", name: "Tabled", baseURL: "", apiKey: "" },
];
/** A runtime of those providers, with the model settings `settings()` gives when it is read. */
const reasoningRuntime = (settings) => async () => ({ providers: REASONING_PROVIDERS, listings: async () => ({}), modelSettings: settings(), env: {}, mcpSecrets: {} });
const TABLED = { ...model("gpt-5.1", "Tabled"), providerId: "tabled", providerName: "Tabled", vendor: "OpenAI" };
/** Each distinct effort the calls were made at, in order. */
const effortsOf = (calls) => [...new Set(calls.map((input) => input.model.effort ?? null))];

test("the roles that measure and adjust run with reasoning on where their models reason; the model under training at the effort chosen for it", async (t) => {
  const declared = { [modelKey("Invented", "judge")]: { reasoning: "effort" }, [modelKey("Invented", "small")]: { reasoning: "effort" } };
  const models = { ...MODELS, trained: { ...MODELS.trained, effort: "low" }, adjuster: TABLED };
  const s = await setUp(t, { setup: { rounds: 1, models }, adjust: NO_CHANGE, runtime: reasoningRuntime(() => declared) });
  await s.run();
  const roles = (name) => s.calls.roles.filter((input) => input.role === name);
  assert.deepEqual(effortsOf(roles("judge")), ["medium"], "a model declared to take an effort: its default level, never off");
  assert.deepEqual(effortsOf(roles("adjuster")), ["high"], "a model the tables know: its default level there");
  assert.deepEqual(effortsOf(roles("matterLister")), [null], "a model that does not reason: no effort");
  assert.deepEqual(effortsOf(s.calls.place.filter((input) => input.candidate === null)), [null], "the reference, on the same model, as the Matter Lister");
  assert.deepEqual(effortsOf(s.calls.place.filter((input) => input.candidate !== null)), ["low"], "the model under training at the effort chosen for it");
  assert.deepEqual((await s.training()).efforts, { reference: null, judge: "medium", adjuster: "high" }, "the sheet says the effort each role ran at");
});

test("judgements an earlier training made at another effort of the judge are not taken; its runs of version 0 are", async (t) => {
  let declared = {};
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE, runtime: reasoningRuntime(() => declared) });
  await s.run();
  // The same judge model, now declared to take an effort: it runs at its default level, where it ran with none.
  declared = { [modelKey("Invented", "judge")]: { reasoning: "effort" } };
  const second = await s.another();
  assert.equal(second.zero.length, 0, "version 0's runs are taken");
  assert.equal(second.judgements.length, 12, "they and the reference's runs are judged again, at the judge's effort");
  assert.deepEqual(effortsOf(second.judgements), ["medium"]);
  const { taken } = await second.training();
  assert.deepEqual([taken.desk.runs?.count, taken.desk.judgements, taken.desk.ceiling], [2, null, null]);
  const third = await s.another();
  assert.equal(third.judgements.length, 0, "at the same effort, the judgements are taken");
});

// ---- What a training takes from an earlier one ----------------------------------------------------------------

const NO_CHANGE = async () => ({ ...answer, wanted: "Nothing yet." });
const other = (id, name) => ({ ...model(id, name) });

test("a second training of the same place, problems and models takes round 0 whole: no reference run, no run of version 0, no judgement", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await s.run();
  const second = await s.another();
  assert.equal(second.references.length, 0, "no reference run");
  assert.equal(second.lists.length, 0, "no list of matters");
  assert.equal(second.zero.length, 0, "no run of version 0");
  assert.equal(second.judgements.length, 0, "no judgement");
  const [first] = await s.rounds();
  const [zero] = await second.rounds();
  assert.deepEqual(zero.marks, first.marks, "round 0's marks are the first's");
  assert.deepEqual(zero.noise, first.noise);
  assert.equal(zero.judgeFlips, first.judgeFlips);
  for (const path of ["reference/desk/matters.json", "reference/porch/1/output.md", "reference/porch/2/judgements.json", "runs/0/desk/2/trace.jsonl", "runs/0/porch/1/judgements.json"]) {
    assert.equal(await readFile(join(second.dir, path), "utf8"), await readFile(join(s.dir, path), "utf8"), `${path} is copied into the new training`);
  }
  const { taken } = await second.training();
  const at = JSON.parse((await readFile(join(s.dir, "rounds.jsonl"), "utf8")).split("\n")[0]).endedAt;
  for (const problem of ["desk", "porch"]) {
    assert.equal(taken[problem].reference.library, "own", "the reference comes from the person's library");
    assert.equal(taken[problem].reference.entry, `${s.items.workflows[0].id}/lamps/${problem}`);
    assert.deepEqual(taken[problem].reference.by, { key: MODELS.reference.key, modelId: "strong", name: "Invented Strong", vendor: "Invented", effort: null });
    assert.match(taken[problem].reference.at, /^\d{4}-\d\d-\d\dT/, "and when it was measured");
    assert.equal(taken[problem].source, s.id, "the rest from the earlier training");
    assert.equal(taken[problem].ceiling.id, s.id);
    assert.deepEqual(taken[problem].runs, { id: s.id, name: "Lamps", at, count: 2 });
    assert.deepEqual(taken[problem].judgements, { id: s.id, name: "Lamps", at, count: 2 });
  }

  const third = await s.another({ setup: { runs: 3 } });
  assert.equal(third.references.length, 0);
  assert.deepEqual(third.zero.map((input) => indexOf(input.folder)), [3, 3], "the runs the set-up asks for beyond those taken are run");
  assert.equal(third.judgements.length, 4, "and only they are judged, twice each");
  const thirdTaken = (await third.training()).taken;
  assert.equal(thirdTaken.desk.runs.id, s.id, "what was taken keeps the training that measured it");
});

test("a training that measures a reference writes it to the person's library, and one that measures again replaces it", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await s.run();
  const workflowId = s.items.workflows[0].id;
  const entry = join(s.home, "references", workflowId, "lamps", "desk");
  const record = JSON.parse(await readFile(join(entry, "record.json"), "utf8"));
  assert.deepEqual(Object.keys(record).sort(), ["agentId", "arrives", "madeBy", "measuredAt", "problem", "problemSet", "reading", "workflow"]);
  assert.deepEqual(record.workflow, { id: workflowId, name: "Lamps" });
  assert.equal(record.reading, (await s.training()).base.reading);
  assert.deepEqual(record.madeBy, { key: MODELS.reference.key, modelId: "strong", name: "Invented Strong", vendor: "Invented", effort: null }, "who made it, without its provider");
  assert.deepEqual((await readdir(join(entry, "1"))).sort(), ["failures.json", "output.md", "run.json", "stats.json", "trace.jsonl"], "the first run whole (it made no file)");
  assert.deepEqual((await readdir(join(entry, "2"))).sort(), ["failures.json", "output.md", "stats.json"], "the second for the measure: no trace");
  assert.equal(await readFile(join(entry, "matters.json"), "utf8"), await readFile(join(s.dir, "reference", "desk", "matters.json"), "utf8"));
  const again = await s.another({ again: true });
  assert.equal(again.references.length, 4, "measure again calls the reference");
  assert.equal(again.lists.length, 2);
  const { taken } = await again.training();
  assert.deepEqual([taken.desk.reference, taken.desk.measure, taken.desk.source], [null, "again", null]);
  assert.notEqual(JSON.parse(await readFile(join(entry, "record.json"), "utf8")).measuredAt, undefined);
  assert.deepEqual(await readdir(join(s.home, "references", workflowId, "lamps")), ["desk", "porch"], "one entry per workflow and problem, replaced");
});

test("the reference is taken whatever the harness's own options and the reference model the set-up names; version 0's runs only on the same whole place", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE, engine: OPTIONS_ENGINE });
  await s.run();
  s.items.harnesses[0].options = { pace: { wait: 9 } };
  const second = await s.another({ setup: { models: { ...MODELS, reference: other("strong-2", "Invented Strong Two") } } });
  assert.equal(second.references.length, 0, "no reference run");
  assert.equal(second.lists.length, 0);
  assert.equal(second.zero.length, 4, "the place's fingerprint moved: version 0 runs");
  const { taken } = await second.training();
  assert.equal(taken.desk.reference.library, "own");
  assert.equal(taken.desk.runs, null);
});

for (const [what, change] of [
  ["a changed prompt text", (items) => (items.agents[1].prompts = [{ text: "You check what was made, closely." }])],
  ["a changed per-agent option", (items) => (items.harnesses[0].agentOptions = { [items.agents[0].id]: { texts: { note: "Read twice." } } })],
  ["an agent added", (items) => items.swarms[0].agents.push({ agentId: randomUUID(), startOnLaunch: false, memory: items.swarms[0].agents[0].memory })],
  ["an arrow changed", (items) => (items.workflows[0].edges = [{ from: "u", to: "h" }])],
]) {
  test(`with ${what}, the person's reference is not taken: it is measured again and replaced`, async (t) => {
    const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE, engine: OPTIONS_ENGINE });
    await s.run();
    change(s.items);
    const second = await s.another();
    assert.equal(second.references.length, 4);
    assert.equal(second.lists.length, 2);
    assert.equal(second.zero.length, 4);
    const { taken, base } = await second.training();
    assert.deepEqual([taken.desk.reference, taken.desk.measure], [null, "texts"], "the sheet says the workflow's texts changed");
    const record = JSON.parse(await readFile(join(s.home, "references", s.items.workflows[0].id, "lamps", "desk", "record.json"), "utf8"));
    assert.equal(record.reading, base.reading, "the person's entry now holds the new measure");
  });

  test(`with ${what}, LittleWhale's reference is not taken`, async (t) => {
    const made = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE, engine: OPTIONS_ENGINE });
    await made.run();
    const root = await libraryRoot(t, made);
    const items = structuredClone(made.items);
    change(items);
    const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE, engine: OPTIONS_ENGINE, root, items });
    await s.run();
    assert.equal(s.calls.place.filter(isReference).length, 4);
    assert.equal((await s.training()).taken.porch.measure, "texts");
  });
}

test("with a changed problem text, nothing is taken for that problem and the other is taken", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await s.run();
  await writeFile(join(s.home, "problem-sets", "lamps", "problems", "desk", "problem.md"), "# A desk lamp\nMake a desk lamp that lights a desk and a shelf.\n");
  const second = await s.another();
  assert.deepEqual(second.references.map((input) => input.problem.title), ["A desk lamp", "A desk lamp"]);
  assert.equal(second.lists.length, 1);
  assert.ok(second.zero.every((input) => input.folder.split(sep).join("/").includes("/runs/0/desk/")));
  const { taken } = await second.training();
  assert.deepEqual([taken.desk.reference, taken.desk.measure], [null, "problem"]);
  assert.equal(taken.porch.reference.library, "own");
});

test("with the choice to measure again, nothing is taken", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await s.run();
  const second = await s.another({ again: true });
  assert.equal(second.references.length, 4);
  assert.equal(second.zero.length, 4);
  const { taken } = await second.training();
  assert.ok(Object.values(taken).every((part) => part.measure === "again" && !part.reference && !part.source));
});

test("version 0's runs and judgements are not taken from a training whose matters were other than the ones this training uses", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await s.run();
  const entry = join(s.home, "references", s.items.workflows[0].id, "lamps", "desk", "matters.json");
  const matters = JSON.parse(await readFile(entry, "utf8"));
  matters[0].text = "Matter 1, as a person corrected it";
  await writeFile(entry, JSON.stringify(matters));
  const second = await s.another();
  assert.equal(second.references.length, 0, "the corrected entry is the reference");
  const { taken } = await second.training();
  assert.equal(taken.desk.reference.library, "own");
  assert.deepEqual([taken.desk.source, taken.desk.runs, taken.desk.judgements, taken.desk.ceiling], [null, null, null, null]);
  assert.equal(taken.porch.runs.count, 2, "the other problem's matters are the same: its runs are taken");
  assert.deepEqual(second.zero.map((input) => path(input.folder).split("/runs/0/")[1]).sort(), ["desk/1", "desk/2"]);
  assert.deepEqual(JSON.parse(await readFile(join(second.dir, "reference", "desk", "matters.json"), "utf8")), matters, "scored against the matters it took");
});

test("nothing is taken from a step left unfinished: a round 0 that stopped gives its reference, not its runs", async (t) => {
  let failed = false;
  const s = await setUp(t, {
    // Two calls at once, so that the reference's matters are listed while the run that fails waits for them.
    setup: { rounds: 1, atOnce: 2 },
    adjust: NO_CHANGE,
    onRun: async (input) => {
      if (!path(input.folder).includes("runs/0/porch/2")) return;
      const listed = () => Promise.all(["desk", "porch"].map((problem) => readFile(join(input.folder, "..", "..", "..", "..", "reference", problem, "matters.json")).then(() => true, () => false)));
      for (let tries = 0; tries < 200 && (await listed()).includes(false); tries += 1) await delay(5);
    },
    score: (input) => {
      if (!failed && input.folder.split(sep).join("/").includes("runs/0/porch/2")) {
        failed = true;
        return { stop: "The provider of Invented Small failed: down" };
      }
      return defaultScore(input);
    },
  });
  await s.run();
  assert.equal((await s.training()).state, "stopped");
  const second = await s.another();
  assert.equal(second.references.length, 0);
  assert.equal(second.zero.length, 4, "version 0 runs whole");
  const { taken } = await second.training();
  assert.equal(taken.desk.runs, null);
});

test("what a set-up would take, for the preview: the same as Train takes, whatever reference model it names", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await s.run();
  const { setup } = await s.training();
  const taken = await s.trainer.takes(setup);
  assert.deepEqual(Object.keys(taken).sort(), ["desk", "porch"]);
  assert.equal(taken.desk.name, "A desk lamp");
  assert.equal(taken.desk.runs.count, 2);
  assert.equal(taken.desk.judgements.count, 2);
  assert.equal((await s.trainer.takes({ ...setup, models: { ...setup.models, reference: other("strong-2", "Invented Strong Two") } })).desk.reference.library, "own");
  assert.equal((await s.trainer.takes({ ...setup, models: { ...setup.models, reference: null } })).desk.reference.library, "own");
  assert.equal((await s.trainer.takes(setup, { again: true })).desk.measure, "again");
  assert.deepEqual(await s.trainer.takes({ ...setup, workflowId: null }), {}, "a set-up still being made takes nothing");
});

// ---- LittleWhale's own references ----------------------------------------------------------------------------------

/** A source root whose references/littlewhale/ holds the person's entries of a finished training's home. */
async function libraryRoot(t, made) {
  const root = await mkdtemp(join(tmpdir(), "littlewhale-root-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  await cp(join(made.home, "references"), join(root, "references", "littlewhale"), { recursive: true });
  return root;
}

test("a training whose problems have LittleWhale's reference calls no reference model, judges the runs it took, and the adjuster reads the example run", async (t) => {
  const made = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await made.run();
  const root = await libraryRoot(t, made);
  const matters = Array.from({ length: MATTERS }, (_, index) => ({ text: `Carried matter ${index + 1}`, in1: true, in2: index !== 7 }));
  for (const problem of ["desk", "porch"]) await writeFile(join(root, "references", "littlewhale", made.items.workflows[0].id, "lamps", problem, "matters.json"), JSON.stringify(matters));
  const s = await setUp(t, { setup: { rounds: 1, models: { ...MODELS, reference: null } }, adjust: NO_CHANGE, root, items: made.items });
  await s.run();
  const training = await s.training();
  assert.equal(training.state, "finished", training.stopReason);
  assert.equal(s.calls.place.filter(isReference).length, 0, "no call to the reference model");
  assert.equal(s.calls.roles.filter((input) => input.role === "matterLister").length, 0, "nor to list matters");
  assert.equal(s.calls.roles.filter((input) => input.role === "judge" && input.schema !== NAMES_SCHEMA && path(input.folder).includes("/scratch/")).length, 4 + 8, "the judge reads the runs taken, once each, and version 0's runs twice each");
  const ceiling = JSON.parse(await readFile(join(s.dir, "reference", "desk", "2", "judgements.json"), "utf8"));
  assert.equal(ceiling.judgements.length, 1);
  assert.deepEqual(JSON.parse(await readFile(join(s.dir, "reference", "desk", "matters.json"), "utf8")), matters, "version 0 is scored against the matters taken");
  const zero = JSON.parse(await readFile(join(s.dir, "runs", "0", "desk", "1", "judgements.json"), "utf8"));
  assert.equal(zero.judgements[0].matters.length, MATTERS);
  for (const problem of ["desk", "porch"]) {
    assert.equal(training.taken[problem].reference.library, "littlewhale");
    assert.equal(training.taken[problem].reference.by.name, "Invented Strong");
  }
  assert.deepEqual(await readdir(join(s.home, "references")).catch(() => []), [], "nothing measured, nothing written to the person's library");
  const first = s.calls.adjuster[0];
  assert.match(first.message, /The reference is Invented Strong \(Invented\)\./, "the adjuster is told who made the reference it reads");
  assert.match(await readFile(join(first.folder, "problems", "desk", "matters.md"), "utf8"), /^1\. Carried matter 1\n[\s\S]*8\. Carried matter 8 \(in one reference run only\)/);
  assert.match(await readFile(join(first.folder, "problems", "desk", "reference-1", "trace.md"), "utf8"), /# Node Maker/, "the example run whole, its trace included");
  assert.match(await readFile(join(first.folder, "problems", "desk", "reference-2", "trace.md"), "utf8"), /^This run is kept for its measure only/, "the other run says how it is kept");
  assert.match(await readFile(join(first.folder, "README.md"), "utf8"), /a run kept for its measure only says so/);
});

test("a person's own entry is taken before LittleWhale's, and measuring again with no reference model is refused", async (t) => {
  const made = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await made.run();
  const root = await libraryRoot(t, made);
  const s = await setUp(t, { setup: { rounds: 1, models: { ...MODELS, reference: null } }, adjust: NO_CHANGE, root, items: made.items });
  await cp(join(made.home, "references"), join(s.home, "references"), { recursive: true });
  const taken = await s.trainer.takes((await s.training()).setup);
  assert.equal(taken.desk.reference.library, "own");
  await assert.rejects(s.trainer.start(s.id, { again: true }), (error) => {
    assert.deepEqual(error.missing, ["Choose the reference model"]);
    return true;
  });
});

test("a person's copy of a predefined training finds LittleWhale's reference by its keys", async (t) => {
  const made = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await made.run();
  const root = await libraryRoot(t, made);
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE, root, items: made.items });
  const copy = await createTraining(s.home, { name: "My lamps", setup: { ...(await s.training()).setup } });
  const taken = await s.trainer.takes((await readTraining(s.home, copy.id)).setup);
  assert.equal(taken.desk.reference.library, "littlewhale");
});

// ---- Calls at once ------------------------------------------------------------------------------------------------

/** A model of MODELS served by another provider. */
const elsewhere = (each) => ({ ...each, providerId: "elsewhere", providerName: "Elsewhere" });
const path = (folder) => folder.split(sep).join("/");
const isReference = (input) => input.candidate === null;
/** The training's id, from a folder under its directory. */
const trainingOf = (folder) => {
  const parts = folder.split(sep);
  return parts[parts.lastIndexOf("trainings") + 1];
};

/** Counts the calls under way, all of them and by a key, and the most at once of each. */
function tally() {
  const under = new Map();
  const most = new Map();
  const count = (key, by) => {
    under.set(key, (under.get(key) ?? 0) + by);
    most.set(key, Math.max(most.get(key) ?? 0, under.get(key)));
  };
  return {
    /** A call of these keys under way for `ms` milliseconds. */
    async around(keys, ms) {
      for (const key of keys) count(key, 1);
      await delay(ms);
      for (const key of keys) count(key, -1);
    },
    most: (key) => most.get(key) ?? 0,
  };
}

test("the reference's runs go at once on another provider, the runs of two problems together, never more than its number at once", async (t) => {
  const counted = tally();
  const started = [];
  const ended = [];
  const s = await setUp(t, {
    setup: { rounds: 1, othersAtOnce: 3, models: { ...MODELS, reference: elsewhere(MODELS.reference) } },
    adjust: NO_CHANGE,
    onRun: async (input) => {
      if (!isReference(input)) return counted.around(["trained"], 2);
      started.push(path(input.folder));
      await counted.around(["reference"], 20);
      ended.push(path(input.folder));
    },
  });
  await s.run();
  assert.equal(counted.most("reference"), 3, "as many reference runs at once as the second number, and no more");
  assert.ok(started.slice(0, 3).some((folder) => folder.includes("/reference/porch/")) && started.slice(0, 3).some((folder) => folder.includes("/reference/desk/")), `the porch lamp's runs started before the first run ended: ${started.join(", ")}`);
  assert.equal((await s.training()).state, "finished");
});

test("with every model on one provider, no more calls are under way than its number, ever", async (t) => {
  const counted = tally();
  const s = await setUp(t, {
    setup: { rounds: 1, atOnce: 2 },
    adjust: async (input) => {
      await counted.around(["all"], 3);
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level 7.\n`);
      return answer;
    },
    onRun: () => counted.around(["all"], 5),
    onRole: (input) => (input.role === "adjuster" ? null : counted.around(["all"], 3)),
  });
  await s.run();
  assert.equal(counted.most("all"), 2, "the provider was asked for two calls at once, and never more");
  assert.equal((await s.training()).state, "finished");
});

/** A round 0 whose judgements end in the order `order` gives their starts: "forward" or "reverse". */
async function judgedInOrder(t, order) {
  const counted = tally();
  let starts = 0;
  const s = await setUp(t, {
    setup: { rounds: 1, atOnce: 1, othersAtOnce: 16, models: { ...MODELS, judge: elsewhere(MODELS.judge) } },
    adjust: NO_CHANGE,
    onRole: async (input) => {
      if (input.role !== "judge") return;
      starts += 1;
      await counted.around(["judge"], order === "forward" ? 2 * starts : Math.max(1, 60 - 2 * starts));
    },
  });
  await s.run();
  const lines = (await s.rounds()).map(({ endedAt, ...line }) => line);
  const judged = [];
  for (const problem of ["desk", "porch"]) for (const index of [1, 2]) judged.push(await readFile(join(s.dir, "runs", "0", problem, String(index), "judgements.json"), "utf8"));
  return { lines, judged, most: counted.most("judge") };
}

test("the judgements of a round go at once, and the round's line is the same whatever order they end in", async (t) => {
  const forward = await judgedInOrder(t, "forward");
  const reverse = await judgedInOrder(t, "reverse");
  assert.ok(forward.most >= 4 && reverse.most >= 4, `several judgements at once: ${forward.most}, ${reverse.most}`);
  assert.deepEqual(reverse.lines, forward.lines);
  assert.deepEqual(reverse.judged, forward.judged);
});

test("Stop during several calls under way waits for them and starts no other", async (t) => {
  let release;
  const hold = new Promise((resolve) => (release = resolve));
  const timer = setTimeout(() => release(), 1500);
  t.after(() => clearTimeout(timer));
  let underWayAtStop = null;
  let underWay = 0;
  const s = await setUp(t, {
    setup: { rounds: 1, atOnce: 1, othersAtOnce: 2, models: { ...MODELS, reference: elsewhere(MODELS.reference) } },
    adjust: NO_CHANGE,
    onRun: async (input, trainer) => {
      underWay += 1;
      if (s.calls.place.length === 3 && underWayAtStop === null) {
        await trainer.stop(trainingOf(input.folder));
        underWayAtStop = underWay;
        release();
      }
      await hold;
      underWay -= 1;
    },
  });
  await s.run();
  assert.equal(underWayAtStop, 3, "two reference runs and a run of the model under training were under way when Stop was pressed");
  assert.equal(s.calls.place.length, 3, "no other run started");
  assert.equal(s.calls.roles.length, 0, "and no role was called");
  for (const input of s.calls.place) assert.ok(await exists(input.folder) && (await readdir(input.folder)).includes("stats.json"), `${path(input.folder)} ended`);
  const training = await s.training();
  assert.equal(training.state, "finished");
  assert.equal(training.stopReason, "Stopped by the person.");
});

test("a training cut with several steps unfinished resumes each of them once", async (t) => {
  let release;
  const hold = new Promise((resolve) => (release = resolve));
  const timer = setTimeout(() => release(), 1500);
  t.after(() => clearTimeout(timer));
  let together = false;
  let failed = false;
  const s = await setUp(t, {
    setup: { rounds: 1, atOnce: 2, othersAtOnce: 2, models: { ...MODELS, reference: elsewhere(MODELS.reference) } },
    adjust: NO_CHANGE,
    onRun: async () => {
      if (s.calls.place.length === 4) {
        together = true;
        release();
      }
      await hold;
    },
    score: (input) => {
      if (!failed && path(input.folder).endsWith("/reference/desk/2")) {
        failed = true;
        return { stop: "The provider of Invented Strong failed: down" };
      }
      return defaultScore(input);
    },
  });
  await s.run();
  assert.equal(together, true, "two reference runs and two runs of the model under training were under way at once");
  assert.equal((await s.training()).state, "stopped");
  await s.trainer.continue(s.id);
  await s.trainer.whenIdle(s.id);
  assert.equal((await s.training()).state, "finished");
  const byFolder = new Map();
  for (const input of s.calls.place) byFolder.set(path(input.folder), (byFolder.get(path(input.folder)) ?? 0) + 1);
  for (const [folder, count] of byFolder) assert.equal(count, folder.endsWith("/reference/desk/2") ? 2 : 1, folder);
  assert.equal(byFolder.size, 8, "every run of round 0 ran");
  assert.equal(s.calls.roles.filter((input) => input.role === "matterLister").length, 2, "each problem's matters listed once");
  assert.equal(s.calls.roles.filter((input) => input.role === "judge" && input.schema !== NAMES_SCHEMA).length, 4 + 4 * 2, "each judgement made once");
});

test("the live line names the judge while it judges, the reference while it lists the matters, and the adjuster while it adjusts", async (t) => {
  const seen = new Map();
  let s;
  const look = async (key) => {
    const { now } = await s.trainer.status(s.id);
    seen.set(key, [...(seen.get(key) ?? []), now?.text ?? null]);
  };
  s = await setUp(t, {
    setup: { rounds: 1 },
    adjust: async (input) => {
      await look("adjuster");
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level 6.\n`);
      return answer;
    },
    onRole: async (input) => {
      if (input.role === "matterLister") await look("matters");
      else if (input.role === "judge" && input.schema === NAMES_SCHEMA) await look("names");
      else if (input.role === "judge") await look("judge");
    },
  });
  await s.run();
  assert.ok(seen.get("matters").includes("Round 0 · A desk lamp · the reference listing the matters"), seen.get("matters").join("\n"));
  assert.ok(seen.get("judge").includes("Round 0 · A desk lamp · the reference's run 1 of 2 · the judge"), seen.get("judge").join("\n"));
  assert.ok(seen.get("judge").includes("Round 0 · A porch lamp · run 2 of 2 · the judge"), "a run of version 0 judged");
  assert.ok(seen.get("judge").includes("Round 1 · A desk lamp · run 1 of 2 · the judge"), "a run of round 1 judged");
  assert.ok(seen.get("judge").every((text) => / · the judge$/.test(text)), seen.get("judge").join("\n"));
  assert.deepEqual(seen.get("names"), ["Round 1 · the judge reading the change"]);
  assert.deepEqual(seen.get("adjuster"), ["Round 1 · the adjuster"]);
});

test("the live line with several calls at once says each, in the fewest words", () => {
  assert.equal(
    nowText([
      { round: 0, problem: "A desk lamp", run: 2, of: 3, role: "judge" },
      { round: 0, problem: "A desk lamp", run: 1, of: 2, role: "reference" },
      { round: 0, problem: "A porch lamp", run: 1, of: 2, role: "reference" },
    ]),
    "Round 0 · the reference on 2 runs at once · the judge on A desk lamp, run 2 of 3",
  );
  assert.equal(
    nowText([
      { round: 0, problem: "A desk lamp", role: "matters" },
      { round: 0, problem: "A porch lamp", role: "matters" },
      { round: 0, problem: "A porch lamp", run: 1, of: 2, role: "judge", reference: true },
      { round: 0, problem: "A desk lamp", run: 3, of: 3, role: "trained" },
    ]),
    "Round 0 · the model under training on A desk lamp, run 3 of 3 · the reference listing the matters of 2 problems · the judge on A porch lamp, the reference's run 1 of 2",
  );
  assert.equal(nowText([{ round: 0, role: "taking" }]), "Round 0 · taking what was measured before");
  assert.equal(nowText([{ round: "closing", problem: "A porch lamp", run: 1, of: 2, role: "trained" }]), "Closing measure · A porch lamp · run 1 of 2 · the model under training");
});

test("the live line names the call of the team a run on a board is on", () => {
  assert.equal(nowText([{ round: 3, problem: "A desk lamp", run: 2, of: 3, call: 4, role: "trained" }]), "Round 3 · A desk lamp · run 2 of 3 · the team's call 4 · the model under training");
  assert.equal(
    nowText([
      { round: 1, problem: "A desk lamp", run: 1, of: 2, call: 2, role: "trained" },
      { round: 1, problem: "A desk lamp", run: 1, of: 2, role: "judge" },
    ]),
    "Round 1 · the model under training on A desk lamp, run 1 of 2, the team's call 2 · the judge on A desk lamp, run 1 of 2",
  );
});

test("a run that goes round on a board shows its call in the live line, and is told Stop once it is pressed", async (t) => {
  const seen = [];
  let stopped = false;
  const s = await setUp(t, {
    setup: { rounds: 5, patience: 5 },
    onRun: async (input, trainer) => {
      const id = basename(join(input.folder, "..", "..", "..", ".."));
      if (input.folder.split(sep).join("/").includes("runs/2/") && !stopped) {
        input.onCall(2);
        seen.push((await trainer.status(id)).now.text);
        seen.push(await input.stopping());
        await trainer.stop(id);
        stopped = true;
        seen.push(await input.stopping());
      }
    },
    adjust: async (input, call) => {
      await edit(input.folder, `${BASE_PROMPT}\nMake it better, at level 7.${call > 1 ? " Add a note." : ""}\n`);
      return answer;
    },
  });
  await s.run();
  assert.match(seen[0], /^Round 2 · A desk lamp · run 1 of 2 · the team's call 2 · the model under training$/);
  assert.deepEqual(seen.slice(1), [false, true], "Stop is told to the run under way");
  const closing = placeCalls(s.calls, "closing/");
  assert.ok(closing.length > 0);
  for (const input of closing) assert.equal(await input.stopping(), false, "the closing measure, which Stop does not cut, is never told it");
});
