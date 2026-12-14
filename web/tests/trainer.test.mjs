// The trainer's loop (web/trainer.mjs), with a stand-in place and stand-in roles: round 0, the adjuster's folder and
// session, a change refused and sent back, a win confirmed before it becomes the best, the stops, the closing measure,
// and a training resumed at its first unfinished step. A run's output says a score; the stand-in judge marks that many
// of eight matters whole. Every model is invented. The same loop on the engine and its scripted model is in
// e2e/training.e2e.mjs.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative, sep } from "node:path";
import { test } from "node:test";
import { readBuiltins } from "../builtins.mjs";
import { boardsApi } from "../boards-api.mjs";
import { addedTexts, createTrainer, nowText, traceText } from "../trainer.mjs";
import { NAMES_SCHEMA, adjusterFirstMessage } from "../training-roles.mjs";
import { createTraining, readRounds, readTraining, trainingDir } from "../training-store.mjs";

const MATTERS = 8;
const model = (id, name) => ({ key: `invented/${id}`, providerId: "invented", providerName: "Invented", modelId: id, name, vendor: "Invented", effort: null });
const MODELS = { trained: model("small", "Invented Small"), reference: model("strong", "Invented Strong"), judge: model("judge", "Invented Judge"), adjuster: model("adjuster", "Invented Adjuster") };
const FAKE_ENGINE = { options: () => [], presets: () => [], tools: () => [], check: () => ({ ok: true, problems: [] }), sessions: async () => [], removeSession: async () => {} };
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
async function setUp(t, { setup = {}, score = defaultScore, adjust, names = () => ({ names: false, where: "" }), onRun = async () => {}, arrives, readBoard, items: given = null } = {}) {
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
    await writeFile(join(folder, "stats.json"), JSON.stringify({ cost: null, unanswered: { approvals: 0, questions: 0 } }));
    return { counted: true, stop: null };
  };
  const role = async (input) => {
    calls.roles.push(input);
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
    engine: async () => FAKE_ENGINE,
    engineHome: home,
    runtime: async () => ({ providers: [], listings: async () => ({}), modelSettings: {}, env: {}, mcpSecrets: {} }),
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
    setup: { workflowId: workflow.id, nodeId: "h", agentId: items.agents[0].id, models: MODELS, problemSet: "lamps", sides: { desk: "train", porch: "aside" }, rounds: 2, runs: 2, certainty: 50, patience: 2, atOnce: 1, ...setup },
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

test("the adjuster's folder holds no problem kept aside", async (t) => {
  let seen;
  const s = await setUp(t, {
    setup: { rounds: 1 },
    adjust: async (input) => {
      seen = await allFiles(input.folder);
      return { ...answer, wanted: "Nothing yet." };
    },
  });
  await s.run();
  assert.ok(seen.has("problems/desk/problem.md"));
  assert.ok(seen.has("problems/desk/reference-1/output.md"));
  assert.ok(seen.has("rounds/0/desk/1/judgement.md"));
  assert.ok(seen.has("version/agents/lamp-maker/prompt.md"));
  assert.ok(seen.has("version/agents/lamp-tester/prompt.md"), "the collaborator's files are the adjuster's to edit");
  assert.ok(seen.has("place/agent.md"));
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

test("the adjuster's first message names the model under training and the reference", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: async () => ({ ...answer, wanted: "Nothing yet." }) });
  await s.run();
  assert.equal(s.calls.adjuster[0].message, adjusterFirstMessage({ agent: "Lamp maker", workflow: "Lamps", model: MODELS.trained, reference: MODELS.reference }));
  assert.match(s.calls.adjuster[0].message, /Invented Small \(Invented\)[\s\S]*Invented Strong \(Invented\)/);
});

test("the round's note does not say whether the change was kept", async (t) => {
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
  for (const [note, round] of [[kept, 1], [lost, 2]]) {
    assert.match(note, new RegExp(`^Round ${round} is measured\\.\\nProblems trained on: nearness \\d\\.\\d\\d \\(the best before it: \\d\\.\\d\\d; the noise band: \\d\\.\\d\\d\\), tool failures 0 \\(the best before it: 0\\)\\.\\nrounds/${round}/ holds its runs\\. version/ holds the best version\\. Make the next change\\.$`));
    assert.doesNotMatch(note, /kept|won|confirmed|aside/);
  }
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
  const blank = await make(s.home, { name: "Blank", setup: { workflowId: null, nodeId: null, agentId: null, models: { trained: null, reference: null, judge: null, adjuster: null }, problemSet: null, sides: {}, rounds: 1, runs: 1, certainty: 50, patience: 1, atOnce: 1 } });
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
  assert.equal(nowText({ round: 3, problem: "A desk lamp", run: 2, of: 3, role: "trained" }), "Round 3 · A desk lamp · run 2 of 3 · the model under training");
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

test("the adjuster's folder shows a board's tools as the model reads them, beside the library's", async (t) => {
  let seen;
  const s = await setUp(t, {
    setup: { rounds: 1 },
    arrives: { on: "board", board: SOFTWARE, column: "refinement", type: "story" },
    readBoard: softwareBoard,
    adjust: async (input) => {
      seen = await allFiles(input.folder);
      return { ...answer, wanted: "Nothing yet." };
    },
  });
  await s.run();
  assert.ok(seen.has("place/tools/read.md"));
  assert.ok(seen.has("place/tools/subagent.md"));
  for (const tool of ["board_read", "ticket_create", "ticket_note", "ticket_finish", "ticket_ask"]) assert.ok(seen.has(`place/tools/${tool}.md`), tool);
  const page = seen.get("place/tools/ticket_create.md");
  assert.match(page, /^# ticket_create\n\nCreate a ticket in your own column, under your story, written as a user story\./);
  assert.match(page, /"accepted": \{\n\s+"type": "string",\n\s+"description": "What the user can do or see when it is done\."/);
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
  const firstTraining = await s.training();
  const at = JSON.parse((await readFile(join(s.dir, "rounds.jsonl"), "utf8")).split("\n")[0]).endedAt;
  for (const problem of ["desk", "porch"]) {
    assert.equal(taken[problem].reference.id, s.id, "the sheet names the training it came from");
    assert.equal(taken[problem].reference.name, firstTraining.name);
    assert.match(taken[problem].reference.at, /^\d{4}-\d\d-\d\dT/, "and when it was measured");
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
  assert.equal(thirdTaken.desk.reference.id, s.id);
});

test("with another judge, nothing is run and the runs taken are judged again", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await s.run();
  const second = await s.another({ setup: { models: { ...MODELS, judge: other("judge-2", "Invented Judge Two") } } });
  assert.equal(second.place.length, 0, "no run");
  assert.equal(second.lists.length, 0);
  assert.equal(second.judgements.length, 4 + 4 * 2, "each reference run once, each run of version 0 twice");
  const { taken } = await second.training();
  assert.equal(taken.desk.ceiling, null);
  assert.equal(taken.desk.judgements, null);
  assert.equal(taken.desk.runs.count, 2);
});

test("with another model under training, the reference is kept and version 0 runs", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await s.run();
  const second = await s.another({ setup: { models: { ...MODELS, trained: other("small-2", "Invented Small Two") } } });
  assert.equal(second.references.length, 0);
  assert.equal(second.lists.length, 0);
  assert.equal(second.zero.length, 4, "version 0 runs on every problem");
  assert.equal(second.judgements.length, 4 * 2, "only the new runs are judged: the reference's judgements are kept");
  assert.equal((await second.training()).taken.desk.runs, null);
});

test("with a changed prompt in the place, nothing is taken", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await s.run();
  s.items.agents[1].prompts = [{ text: "You check what was made, closely." }];
  const second = await s.another();
  assert.equal(second.references.length, 4);
  assert.equal(second.lists.length, 2);
  assert.equal(second.zero.length, 4);
  assert.deepEqual((await second.training()).taken, {});
});

test("with a changed problem text, nothing is taken for that problem and the other is taken", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await s.run();
  await writeFile(join(s.home, "problem-sets", "lamps", "problems", "desk", "problem.md"), "# A desk lamp\nMake a desk lamp that lights a desk and a shelf.\n");
  const second = await s.another();
  assert.deepEqual(second.references.map((input) => input.problem.title), ["A desk lamp", "A desk lamp"]);
  assert.equal(second.lists.length, 1);
  assert.ok(second.zero.every((input) => input.folder.split(sep).join("/").includes("/runs/0/desk/")));
  assert.deepEqual(Object.keys((await second.training()).taken), ["porch"]);
});

test("with the choice to measure again, nothing is taken", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await s.run();
  const second = await s.another({ again: true });
  assert.equal(second.references.length, 4);
  assert.equal(second.zero.length, 4);
  assert.deepEqual((await second.training()).taken, {});
});

test("nothing is taken from a step left unfinished: a round 0 that stopped gives its reference, not its runs", async (t) => {
  let failed = false;
  const s = await setUp(t, {
    setup: { rounds: 1 },
    adjust: NO_CHANGE,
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

test("what a set-up would take, for the preview: the same as Train takes", async (t) => {
  const s = await setUp(t, { setup: { rounds: 1 }, adjust: NO_CHANGE });
  await s.run();
  const { setup } = await s.training();
  const taken = await s.trainer.takes(setup);
  assert.deepEqual(Object.keys(taken).sort(), ["desk", "porch"]);
  assert.equal(taken.desk.runs.count, 2);
  assert.equal(taken.desk.judgements.count, 2);
  assert.deepEqual(await s.trainer.takes({ ...setup, models: { ...setup.models, reference: other("strong-2", "Invented Strong Two") } }), {});
  assert.deepEqual(await s.trainer.takes({ ...setup, models: { ...setup.models, reference: null } }), {}, "a set-up still being made takes nothing");
});
