// A trained version: the folder of files the adjuster edits, the node it trains whole, read, checked, written,
// started from a place, applied to copies of the place's items, and compared (web/training-version.mjs).
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { harnessDefinition } from "../harness-definition.mjs";
import { TOOLS } from "../public/swarm.js";
import {
  FEATURE_LEVERS,
  LEVERS,
  addedId,
  agentFolders,
  applyVersion,
  checkApplied,
  checkVersion,
  diffVersions,
  readVersion,
  slugOf,
  startVersion,
  versionReadme,
  writeVersion,
} from "../training-version.mjs";

const LEAD = "11111111-1111-4111-8111-111111111111";
const READER = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";
const SWARM = "44444444-4444-4444-8444-444444444444";
const HARNESS = "55555555-5555-4555-8555-555555555555";
const PROVIDER = "66666666-6666-4666-8666-666666666666";
const TRAINING = "77777777-7777-4777-8777-777777777777";
const NONE = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: "none" };
const READ = "littlewhale/files/read.json";
const WRITE = "littlewhale/files/write.json";

const LIBRARY = new Map([
  ["shared/lead.md", "# Lead\n\nYou lead.\n\n## Board\n\nRead the board first.\n"],
  ["shared/style.md", "Write plainly."],
]);

function place() {
  const lead = {
    id: LEAD,
    name: "Planner",
    description: "Plans the work",
    toolDescription: "Plans a piece of work.",
    models: [{ providerId: PROVIDER, modelId: "invented-small", name: "Invented Small", vendor: "invented", providerName: "Local", effort: "low" }],
    prompts: [{ path: "shared/lead.md", section: "Board" }, { text: "  Keep it short.  " }, { path: "shared/style.md" }],
    tools: [READ, TOOLS.subagent],
  };
  const reader = { id: READER, name: "Reader", description: "", toolDescription: "Reads.", models: [], prompts: [{ path: "shared/style.md" }], tools: [READ] };
  const swarm = {
    id: SWARM,
    name: "Planning",
    agents: [
      { agentId: LEAD, startOnLaunch: true, memory: { ...NONE, episodic: "readwrite" } },
      { agentId: READER, startOnLaunch: false, memory: NONE },
    ],
    switchModel: true,
    switchEffort: true,
    subagents: { enabled: true, agentIds: [READER], parallel: 2, serial: 10, stopOthers: false },
    messaging: true,
  };
  const harness = {
    id: HARNESS,
    name: "Planning",
    swarmIds: [SWARM],
    options: { "step-limit": { maxSteps: 30, stepCounting: "tool-rounds" }, "tool-call-caps": { maxFruitlessSteps: 2 } },
    agentOptions: { [LEAD]: { "step-limit": { maxSteps: 60 } } },
    services: {},
    mcpServers: [],
  };
  return { lead, reader, swarm, harness, agents: [lead, reader], swarms: [swarm] };
}

const start = () => {
  const { harness, agents, swarms } = place();
  return startVersion({ agentId: LEAD, harness, swarms, agents, prompts: LIBRARY, effort: "low" });
};

const items = () => {
  const { harness, swarms, agents } = place();
  return { harness, swarms, agents };
};

const context = () => {
  const { swarm, agents } = place();
  return { toolPaths: new Set([READ, WRITE, TOOLS.subagent]), swarm, agents };
};

/** An agent's folder as an added one starts. */
const added = (name, prompt, change = {}) => ({ prompt, agent: { name, toolDescription: "", tools: [], effort: null, sampling: {}, memory: { ...NONE }, options: {}, ...change }, toolTexts: {}, reminders: [], sanitizer: [], aliases: [] });

async function folder() {
  return mkdtemp(join(tmpdir(), "training-version-"));
}

test("version 0 holds the node: the harness's options, the swarm, and every agent in its folder, prompts joined as harnessDefinition joins them", () => {
  const { harness, agents, swarms } = place();
  const version = start();
  const { definition } = harnessDefinition({ harness, swarms, agents, providers: [], prompts: LIBRARY, toolIds: new Map() });
  assert.deepEqual(Object.keys(version.agents), ["planner", "reader"]);
  assert.equal(version.agents.planner.prompt, definition.agents.find((agent) => agent.id === LEAD).prompt);
  assert.equal(version.agents.planner.prompt, "Read the board first.\n\nKeep it short.\n\nWrite plainly.");
  assert.equal(version.agents.reader.prompt, "Write plainly.");
  assert.deepEqual(version.agents.planner.agent, { name: "Planner", toolDescription: "Plans a piece of work.", tools: [READ, TOOLS.subagent], effort: "low", sampling: {}, memory: { ...NONE, episodic: "readwrite" }, options: { "step-limit": { maxSteps: 60 } } });
  assert.deepEqual(version.agents.reader.agent, { name: "Reader", toolDescription: "Reads.", tools: [READ], effort: null, sampling: {}, memory: NONE, options: {} });
  assert.deepEqual(version.options, harness.options);
  assert.deepEqual(version.swarm, { launches: ["reader"], parallel: 2, serial: 10 });
});

test("an agent's folder is its name's slug, numbered when another took it", () => {
  assert.equal(slugOf("QA Planner"), "qa-planner");
  assert.equal(slugOf("Diseño ✓"), "diseno");
  assert.equal(slugOf("***"), "agent");
  const swarm = { agents: [{ agentId: "a" }, { agentId: "b" }, { agentId: "c" }] };
  assert.deepEqual([...agentFolders(swarm, [{ id: "a", name: "Reader" }, { id: "b", name: "reader" }, { id: "c", name: "Reader!" }])], [["reader", "a"], ["reader-2", "b"], ["reader-3", "c"]]);
});

test("an unknown file is refused with a sentence that names wanted", async () => {
  const dir = await folder();
  try {
    await writeVersion(dir, start());
    await writeFile(join(dir, "plan.md"), "Do the building first.");
    await mkdir(join(dir, "notes"));
    await writeFile(join(dir, "notes", "a.md"), "x");
    const { problems } = await readVersion(dir);
    assert.deepEqual(problems, [
      "version/ has no file notes/a.md: the levers are listed in version/README.md; a change no file expresses goes in your answer's wanted.",
      "version/ has no file plan.md: the levers are listed in version/README.md; a change no file expresses goes in your answer's wanted.",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an unknown field, bad JSON and a value of the wrong kind are refused, each with a sentence", async () => {
  const dir = await folder();
  try {
    await writeVersion(dir, start());
    await writeFile(join(dir, "agents", "reader", "agent.json"), JSON.stringify({ name: "Reader", toolDescription: 3, tools: [READ], effort: null, sampling: {}, memory: NONE, options: {}, plan: "x" }));
    await writeFile(join(dir, "swarm.json"), "{ launches: [");
    const { problems } = await readVersion(dir);
    assert.equal(problems.length, 3);
    assert.match(problems[0], /^version\/swarm\.json is not valid JSON/);
    assert.match(problems[1], /^version\/agents\/reader\/agent\.json has no field plan: its fields are name, toolDescription, tools, effort, sampling, memory, options; .*wanted/);
    assert.match(problems[2], /^version\/agents\/reader\/agent\.json: toolDescription must be a text/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a memory access missing from an agent is refused as missing", async () => {
  const dir = await folder();
  try {
    const version = start();
    const { plans, ...memory } = NONE;
    version.agents.reader.agent.memory = memory;
    await writeVersion(dir, version);
    const { problems } = await readVersion(dir);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^version\/agents\/reader\/agent\.json: memory\.plans is missing; it is one of none, /);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a version written and read back is the same version", async () => {
  const dir = await folder();
  try {
    const version = start();
    version.agents["fact-finder"] = added("Fact finder", "Find the facts.\n", { sampling: { temperature: 0.2 } });
    await writeVersion(dir, version);
    const read = await readVersion(dir);
    assert.deepEqual(read.problems, []);
    assert.deepEqual(read.version, version);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a missing file is refused", async () => {
  const dir = await folder();
  try {
    await writeVersion(dir, start());
    await rm(join(dir, "options.json"));
    await rm(join(dir, "agents", "reader", "reminders.json"));
    const { problems } = await readVersion(dir);
    assert.deepEqual(problems, ["version/options.json is missing: version/README.md says what it holds.", "version/agents/reader/reminders.json is missing: version/README.md says what it holds."]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a tool path the library does not hold is refused with a sentence, for any agent", () => {
  const version = start();
  version.agents.reader.agent.tools = [READ, "littlewhale/files/teleport.json"];
  assert.deepEqual(checkVersion(version, context()), ['version/agents/reader/agent.json: tools names "littlewhale/files/teleport.json", which the tool library does not hold.']);
});

test("a launch of no agent folder is refused, and an added agent may be launched", () => {
  const version = start();
  version.swarm.launches = ["reader", OTHER, "summarizer"];
  const problems = checkVersion(version, context());
  assert.equal(problems.length, 2);
  assert.equal(problems[0], `version/swarm.json: launches names "${OTHER}", which is no folder of version/agents/.`);
  assert.match(problems[1], /launches names "summarizer"/);
  version.swarm.launches = ["reader", "summarizer"];
  version.agents.summarizer = added("Summarizer", "Summarize.");
  assert.deepEqual(checkVersion(version, context()), []);
});

test("an agent that starts with the node keeps its folder; any other may be taken out", () => {
  const version = start();
  delete version.agents.reader;
  version.swarm.launches = [];
  assert.deepEqual(checkVersion(version, context()), []);
  delete version.agents.planner;
  assert.deepEqual(checkVersion(version, context()), ["version/agents/planner/ is missing: Planner starts with the node, so it takes the node's input and gives its output; its folder stays."]);
});

test("a text over its limit is refused, the limit named", () => {
  const version = start();
  version.agents.planner.agent.toolDescription = "x".repeat(1240);
  version.agents.reader.prompt = "y".repeat(200_001);
  version.agents.planner.agent.effort = "extreme";
  version.swarm.parallel = 17;
  version.swarm.serial = 0;
  assert.deepEqual(checkVersion(version, context()), [
    "version/agents/planner/agent.json: toolDescription has 1,240 characters; the limit is 1,000.",
    'version/agents/planner/agent.json: effort is "extreme"; it takes null or one of none, minimal, low, medium, high, xhigh, max.',
    "version/agents/reader/prompt.md has 200,001 characters; the limit is 200,000.",
    "version/swarm.json: parallel is 17; it takes a whole number from 1 to 16.",
    "version/swarm.json: serial is 0; it takes a whole number from 1 to 100.",
  ]);
  const big = start();
  big.agents.big = added("n".repeat(81), "", { tools: Array(301).fill(READ) });
  assert.deepEqual(checkVersion(big, context()), ["version/agents/big/agent.json: name has 81 characters; the limit is 80.", "version/agents/big/agent.json: tools has 301 tools; the limit is 300."]);
  const many = start();
  for (let i = 0; i < 31; i += 1) many.agents[`h${i}`] = added(`H${i}`, "");
  assert.deepEqual(checkVersion(many, context()), ["version/agents/ holds 33 agents; a swarm holds at most 32."]);
});

test("the README lists exactly the files readVersion takes, every agent's included, and says the node is whole", async () => {
  const readme = versionReadme(LEVERS);
  const listed = [...readme.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]).sort();
  assert.deepEqual(listed, [
    "agents/<slug>/agent.json",
    "agents/<slug>/prompt.md",
    "agents/<slug>/reminders.json",
    "agents/<slug>/sanitizer.json",
    "agents/<slug>/tool-aliases.json",
    "agents/<slug>/tool-texts.json",
    "options.json",
    "swarm.json",
  ]);
  assert.match(readme, /The node you train, whole/);
  assert.match(readme, /arrows are not here/);
  const dir = await folder();
  try {
    await writeVersion(dir, start());
    assert.equal(await readFile(join(dir, "README.md"), "utf8"), readme);
    const written = (await readdir(dir, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name !== "README.md")
      .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
      .sort();
    // Each agent of the node, the collaborator as the trained agent, has every file of an agent's folder.
    for (const slug of ["planner", "reader"]) assert.deepEqual(written.filter((path) => path.startsWith(`agents/${slug}/`)).map((path) => path.replace(`/${slug}/`, "/<slug>/")), listed.filter((path) => path.startsWith("agents/")));
    assert.deepEqual((await readVersion(dir)).problems, []);
    for (const file of written) {
      const path = join(dir, file);
      const text = await readFile(path, "utf8");
      await rm(path);
      assert.equal((await readVersion(dir)).problems.length, 1, `${file} is taken`);
      await writeFile(path, text);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a library prompt is never changed: the agent gets its own text, and an agent left as it was runs as saved", () => {
  const given = items();
  const library = structuredClone(given.agents[0].prompts);
  const version = start();
  version.agents.planner.prompt = "Plan in three steps.";
  const applied = applyVersion(given, LEAD, version, { trainingId: TRAINING, prompts: LIBRARY });
  assert.deepEqual(applied.agents.find((agent) => agent.id === LEAD).prompts, [{ text: "Plan in three steps." }]);
  assert.deepEqual(given.agents[0].prompts, library);
  assert.deepEqual(applied.agents.find((agent) => agent.id === READER), given.agents[1]);
  assert.equal(applied.harness.agentOptions[READER], undefined);
  assert.deepEqual(applied.changed, [LEAD]);
});

test("a collaborator's folder changed applies to it as to the trained agent", () => {
  const given = items();
  const version = start();
  version.agents.reader.prompt = "Read twice.";
  version.agents.reader.agent = { ...version.agents.reader.agent, toolDescription: "Reads twice.", tools: [READ, WRITE], memory: { ...NONE, episodic: "read" }, options: { "step-limit": { maxSteps: 12 } }, effort: "high" };
  version.agents.reader.reminders = [{ when: "session-start", text: "Start from the README." }];
  const applied = applyVersion(given, LEAD, version, { trainingId: TRAINING, prompts: LIBRARY });
  const reader = applied.agents.find((agent) => agent.id === READER);
  assert.deepEqual([reader.prompts, reader.toolDescription, reader.tools], [[{ text: "Read twice." }], "Reads twice.", [READ, WRITE]]);
  assert.deepEqual(applied.swarms[0].agents[1].memory, { ...NONE, episodic: "read" });
  assert.deepEqual(applied.harness.agentOptions[READER]["step-limit"], { maxSteps: 12 });
  assert.deepEqual(applied.harness.agentOptions[READER].reminders, { reminders: [{ when: "session-start", text: "Start from the README.", tool: "", percent: 0 }] });
  assert.deepEqual(applied.models[READER], { effort: "high", sampling: {} });
  assert.deepEqual(applied.changed, [LEAD, READER]);
});

test("the agent's fields come from agent.json, and its effort and sampling are returned beside the items", () => {
  const version = start();
  version.agents.planner.agent = { ...version.agents.planner.agent, toolDescription: "Plans.", tools: [WRITE], effort: "high", sampling: { temperature: 0.3, topK: 20 } };
  const given = items();
  const applied = applyVersion(given, LEAD, version, { trainingId: TRAINING, prompts: LIBRARY });
  const lead = applied.agents.find((agent) => agent.id === LEAD);
  assert.equal(lead.toolDescription, "Plans.");
  assert.deepEqual(lead.tools, [WRITE]);
  assert.deepEqual(lead.models, given.agents[0].models);
  assert.deepEqual(applied.models, { [LEAD]: { effort: "high", sampling: { temperature: 0.3, topK: 20 } } });
});

test("options.json merges over the harness's options, an agent's own options replace its agentOptions", () => {
  const given = items();
  const version = start();
  version.options = { "step-limit": { stepCounting: "turns" }, "tool-call-caps": { maxFruitlessSteps: 4 }, "repeated-calls": { action: "skip" } };
  version.agents.planner.agent.options = { "step-limit": { maxSteps: 60, stepsLeftNotice: 6 }, "tool-call-parallelism": { oneCallPerStep: true } };
  const { harness } = applyVersion(given, LEAD, version, { trainingId: TRAINING, prompts: LIBRARY });
  assert.deepEqual(harness.options, { "step-limit": { maxSteps: 30, stepCounting: "turns" }, "tool-call-caps": { maxFruitlessSteps: 4 }, "repeated-calls": { action: "skip" } });
  const { "step-limit": steps, "tool-call-parallelism": parallelism } = harness.agentOptions[LEAD];
  assert.deepEqual({ "step-limit": steps, "tool-call-parallelism": parallelism }, { "step-limit": { maxSteps: 60, stepsLeftNotice: 6 }, "tool-call-parallelism": { oneCallPerStep: true } });
  assert.deepEqual(given.harness.options["tool-call-caps"], { maxFruitlessSteps: 2 });
});

test("an added agent becomes a launched member with a stable id, on the trained agent's models", () => {
  const given = items();
  const version = start();
  version.agents["fact-finder"] = added("Fact finder", "Find the facts.", { toolDescription: "Finds facts.", tools: [READ], effort: "minimal", sampling: { temperature: 0.1 }, options: { "step-limit": { maxSteps: 10 } } });
  version.swarm.launches = ["reader", "fact-finder"];
  const id = addedId(TRAINING, "fact-finder");
  assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(addedId(TRAINING, "fact-finder"), id);
  assert.notEqual(addedId(TRAINING, "other"), id);
  const applied = applyVersion(given, LEAD, version, { trainingId: TRAINING, prompts: LIBRARY });
  const swarm = applied.swarms.find((item) => item.id === SWARM);
  assert.deepEqual(swarm.agents.at(-1), { agentId: id, startOnLaunch: false, memory: NONE });
  assert.deepEqual(swarm.subagents, { enabled: true, agentIds: [READER, id], parallel: 2, serial: 10, stopOthers: false });
  const helper = applied.agents.find((agent) => agent.id === id);
  assert.deepEqual(helper, { id, description: "", models: given.agents[0].models, name: "Fact finder", toolDescription: "Finds facts.", prompts: [{ text: "Find the facts." }], tools: [READ] });
  assert.equal(applied.harness.agentOptions[id]["step-limit"].maxSteps, 10);
  assert.deepEqual(applied.models[id], { effort: "minimal", sampling: { temperature: 0.1 } });
  assert.deepEqual(applied.ids, { "fact-finder": id, planner: LEAD, reader: READER });
  assert.equal(given.swarms[0].agents.length, 2);
});

test("an agent taken out leaves the swarm and its launches; launches dropped disable launching", () => {
  const given = items();
  const version = start();
  delete version.agents.reader;
  version.swarm.launches = [];
  const applied = applyVersion(given, LEAD, version, { trainingId: TRAINING, prompts: LIBRARY });
  const swarm = applied.swarms.find((item) => item.id === SWARM);
  assert.deepEqual(swarm.agents.map((member) => member.agentId), [LEAD]);
  assert.equal(swarm.subagents.enabled, false);
  assert.deepEqual(swarm.subagents.agentIds, []);
  assert.deepEqual(applied.removed, [READER]);
  assert.equal(given.swarms[0].agents.length, 2);
});

test("the applied items are checked with the validators passed in, each problem naming its agent's file", () => {
  const given = items();
  const version = start();
  version.agents.checker = added("Checker", "Check.", { options: { "step-limit": { maxSteps: -1 } } });
  version.options["step-limit"].maxSteps = 0;
  const applied = applyVersion(given, LEAD, version, { trainingId: TRAINING, prompts: LIBRARY });
  const checker = addedId(TRAINING, "checker");
  const accepting = { agentFields: (value) => value, optionProblems: () => [] };
  assert.deepEqual(checkApplied(applied, LEAD, accepting), []);
  const refusing = {
    agentFields: (value) => (value.id === checker ? null : value),
    optionProblems: ({ options, agentOptions }) => [
      ...(options["step-limit"].maxSteps < 1 ? [{ path: "options.step-limit.maxSteps", message: "maxSteps must be from 1 to 1000; it is 0." }] : []),
      ...(agentOptions[checker]["step-limit"].maxSteps < 1 ? [{ path: `agentOptions["${checker}"]["step-limit"].maxSteps`, message: "maxSteps must be from 1 to 1000; it is -1." }] : []),
    ],
  };
  assert.deepEqual(checkApplied(applied, LEAD, refusing), [
    "version/agents/checker/agent.json does not make a valid agent.",
    "version/options.json: maxSteps must be from 1 to 1000; it is 0.",
    "version/agents/checker/agent.json: maxSteps must be from 1 to 1000; it is -1.",
  ]);
  const badSwarm = structuredClone(applied);
  badSwarm.swarms[0].subagents.parallel = 99;
  assert.deepEqual(checkApplied(badSwarm, LEAD, accepting), ["version/swarm.json does not make a valid swarm."]);
});

test("the diff of two versions", () => {
  const a = start();
  const b = structuredClone(a);
  b.agents.planner.prompt = a.agents.planner.prompt.replace("Keep it short.", "Keep it short and plain.");
  b.agents.reader.agent.effort = "medium";
  b.agents.checker = added("Checker", "Check.\n");
  assert.equal(diffVersions(a, a), "");
  const diff = diffVersions(a, b);
  assert.match(diff, /^--- \/dev\/null\n\+\+\+ b\/agents\/checker\/agent\.json\n@@ -0,0 \+1,15 @@\n\+\{\n\+  "name": "Checker",/);
  assert.match(diff, /--- \/dev\/null\n\+\+\+ b\/agents\/checker\/prompt\.md\n@@ -0,0 \+1 @@\n\+Check\.\n/);
  assert.match(diff, /--- a\/agents\/planner\/prompt\.md\n\+\+\+ b\/agents\/planner\/prompt\.md\n@@ -1,5 \+1,5 @@\n Read the board first\.\n \n-Keep it short\.\n\+Keep it short and plain\.\n \n Write plainly\.\n/);
  assert.match(diff, /--- a\/agents\/reader\/agent\.json\n\+\+\+ b\/agents\/reader\/agent\.json\n@@ .* @@\n(?: .*\n)*-  "effort": null,\n\+  "effort": "medium",\n/);
  assert.match(diffVersions(b, a), /--- a\/agents\/checker\/prompt\.md\n\+\+\+ \/dev\/null\n@@ -1 \+0,0 @@\n-Check\.\n/);
});

// The four levers the engine has as features: each tool's texts, reminders, the output sanitizer, and tool aliases.

const TEXTS = { read: { description: "Read one file; read it whole.", parameters: { file_path: "The file's path, from the folder.", "todos.content": "One step." } }, write: { description: "Write a whole file." } };
const REMINDERS = [
  { when: "after-tool-error", text: "Read the error before you call again.", tool: "write" },
  { when: "context-over", text: "Write what is done to notes.md.", percent: 70 },
  { when: "session-start", text: "Start from the folder's README." },
];
const SANITIZER = [
  { where: "text", match: "<\\|im_end\\|>", replace: "" },
  { where: "tool-name", match: "^functions\\.", replace: "" },
  { where: "tool-arguments", tool: "write", match: '"path"', replace: '"file_path"' },
];
const OPEN_PAGE = { name: "open_page", description: "Open a page by its title.", parameters: { type: "object", properties: { title: { type: "string" } }, required: ["title"] }, calls: "read", arguments: { file_path: "pages/{title}.md" }, replaces: true };
const leverOf = (key) => FEATURE_LEVERS.find((lever) => lever.key === key);

/** Version 0 with the trained agent's four levers filled. */
function trained() {
  const version = start();
  Object.assign(version.agents.planner, { toolTexts: structuredClone(TEXTS), reminders: structuredClone(REMINDERS), sanitizer: structuredClone(SANITIZER), aliases: [structuredClone(OPEN_PAGE)] });
  return version;
}

const ids = () => ({ ...context(), toolIds: new Map([[READ, "read"], [WRITE, "write"], [TOOLS.subagent, "subagent"]]) });

test("a tool's texts become one rule per text", () => {
  assert.deepEqual(leverOf("toolTexts").toRules(TEXTS), [
    { tool: "read", parameter: "", text: "Read one file; read it whole." },
    { tool: "read", parameter: "file_path", text: "The file's path, from the folder." },
    { tool: "read", parameter: "todos.content", text: "One step." },
    { tool: "write", parameter: "", text: "Write a whole file." },
  ]);
  assert.deepEqual(leverOf("toolTexts").fromRules(leverOf("toolTexts").toRules(TEXTS)), TEXTS);
  // A later rule for the same text wins, as the feature applies them.
  assert.deepEqual(leverOf("toolTexts").fromRules([{ tool: "read", parameter: "", text: "Old." }, { tool: "read", parameter: "", text: "New." }]), { read: { description: "New." } });
});

test("each file translates into its feature's flat rules, and back", () => {
  assert.deepEqual(leverOf("reminders").toRules(REMINDERS), [
    { when: "after-tool-error", text: "Read the error before you call again.", tool: "write", percent: 0 },
    { when: "context-over", text: "Write what is done to notes.md.", tool: "", percent: 70 },
    { when: "session-start", text: "Start from the folder's README.", tool: "", percent: 0 },
  ]);
  assert.deepEqual(leverOf("sanitizer").toRules(SANITIZER), [
    { where: "text", tool: "", match: "<\\|im_end\\|>", replace: "" },
    { where: "tool-name", tool: "", match: "^functions\\.", replace: "" },
    { where: "tool-arguments", tool: "write", match: '"path"', replace: '"file_path"' },
  ]);
  assert.deepEqual(leverOf("aliases").toRules([OPEN_PAGE]), [
    { name: "open_page", description: "Open a page by its title.", parameters: JSON.stringify(OPEN_PAGE.parameters), calls: "read", arguments: '{"file_path":"pages/{title}.md"}', replaces: true },
  ]);
  for (const [key, value] of [["reminders", REMINDERS], ["sanitizer", SANITIZER], ["aliases", [OPEN_PAGE]]]) {
    assert.deepEqual(leverOf(key).fromRules(leverOf(key).toRules(value)), value, key);
  }
});

test("each file applies as its agent's own option, and no other agent's", () => {
  const given = items();
  const applied = applyVersion(given, LEAD, trained(), { trainingId: TRAINING, prompts: LIBRARY });
  const own = applied.harness.agentOptions[LEAD];
  assert.deepEqual(own["tool-texts"], { toolTexts: leverOf("toolTexts").toRules(TEXTS) });
  assert.deepEqual(own.reminders, { reminders: leverOf("reminders").toRules(REMINDERS) });
  assert.deepEqual(own["output-sanitizer"], { rules: leverOf("sanitizer").toRules(SANITIZER) });
  assert.deepEqual(own["tool-aliases"], { aliases: leverOf("aliases").toRules([OPEN_PAGE]) });
  assert.deepEqual(own["step-limit"], { maxSteps: 60 });
  assert.equal(applied.harness.agentOptions[READER], undefined);
  assert.equal(applied.harness.options["tool-texts"], undefined);
  assert.equal(given.harness.agentOptions[LEAD]["tool-texts"], undefined);
});

test("version 0 holds each agent's own lever rules, or the place's, and its options keep the rest", () => {
  const given = items();
  given.harness.options.reminders = { reminders: leverOf("reminders").toRules(REMINDERS) };
  given.harness.options["tool-texts"] = { toolTexts: [] };
  given.harness.agentOptions[LEAD]["tool-texts"] = { toolTexts: leverOf("toolTexts").toRules(TEXTS) };
  given.harness.agentOptions[READER] = { "tool-aliases": { aliases: leverOf("aliases").toRules([OPEN_PAGE]) } };
  const version = startVersion({ agentId: LEAD, ...given, prompts: LIBRARY });
  assert.deepEqual(version.agents.planner.toolTexts, TEXTS);
  assert.deepEqual(version.agents.planner.reminders, REMINDERS);
  assert.deepEqual(version.agents.planner.sanitizer, []);
  assert.deepEqual(version.agents.reader.aliases, [OPEN_PAGE]);
  assert.deepEqual(version.agents.reader.reminders, REMINDERS);
  assert.deepEqual(version.agents.planner.agent.options, { "step-limit": { maxSteps: 60 } });
  assert.deepEqual(version.agents.reader.agent.options, {});
  // Applied, version 0 gives the trained agent what it had, and leaves the other as saved.
  const applied = applyVersion(given, LEAD, version, { trainingId: TRAINING, prompts: LIBRARY });
  assert.deepEqual(applied.harness.agentOptions[LEAD].reminders, given.harness.options.reminders);
  assert.deepEqual(applied.harness.agentOptions[LEAD]["tool-texts"], given.harness.agentOptions[LEAD]["tool-texts"]);
  assert.deepEqual(applied.harness.agentOptions[READER], given.harness.agentOptions[READER]);
});

test("the four files are written and read back, and a wrong shape is refused with a sentence", async () => {
  const dir = await folder();
  try {
    const version = trained();
    await writeVersion(dir, version);
    const read = await readVersion(dir);
    assert.deepEqual(read.problems, []);
    assert.deepEqual(read.version, version);
    const at = (file) => join(dir, "agents", "planner", file);
    await writeFile(at("tool-texts.json"), JSON.stringify({ read: { describe: "x" }, write: {} }));
    await writeFile(at("reminders.json"), JSON.stringify({ when: "session-start" }));
    await writeFile(at("sanitizer.json"), JSON.stringify([{ where: "text", match: 3 }]));
    await writeFile(at("tool-aliases.json"), JSON.stringify([{ ...OPEN_PAGE, parameters: "{}" }]));
    assert.deepEqual((await readVersion(dir)).problems, [
      "version/agents/planner/tool-texts.json: read has no field describe: its fields are description, parameters.",
      "version/agents/planner/tool-texts.json: write holds no text: give it a description, parameters, or both, or take it out.",
      'version/agents/planner/reminders.json must hold a JSON list, such as [ { "when": "session-start", "text": "..." } ].',
      "version/agents/planner/sanitizer.json: rule 1: match must be a regular expression, as a text.",
      "version/agents/planner/sanitizer.json: rule 1: replace is missing; it is the text each match is replaced with.",
      'version/agents/planner/tool-aliases.json: alias 1: parameters must be a JSON Schema whose type is "object", as an object.',
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an alias whose target its agent lacks is refused, naming the agent", () => {
  const version = trained();
  assert.deepEqual(checkVersion(version, ids()), []);
  version.agents.planner.aliases = [{ ...OPEN_PAGE, calls: "bash" }];
  assert.deepEqual(checkVersion(version, ids()), [
    'version/agents/planner/tool-aliases.json: the tool alias "open_page" calls bash, which Planner does not have; its tools are read, subagent. Make it call one of them, or give the agent that tool in agents/planner/agent.json.',
  ]);
  // A tool the client offers the agent, such as a board's, is one it has.
  version.agents.planner.aliases = [{ ...OPEN_PAGE, calls: "board_read", arguments: {} }];
  assert.deepEqual(checkVersion(version, { ...ids(), clientTools: ["board_read"] }), []);
  // What the feature refuses when the node opens, refused first with its own sentence; a collaborator's alike.
  version.agents.planner.aliases = [{ ...OPEN_PAGE, name: "write" }];
  version.agents.reader.aliases = [{ ...OPEN_PAGE, arguments: { file_path: "{page}" } }];
  assert.deepEqual(checkVersion(version, ids()), [
    'version/agents/planner/tool-aliases.json: The tool alias "write" of Planner: an engine tool is named write. Give the alias another name.',
    'version/agents/reader/tool-aliases.json: The tool alias "open_page" of Reader: the argument file_path names {page}, which its parameters do not declare. Declare page under "properties", or take it out of the template.',
  ]);
});

test("a permission rule that names an alias is refused", () => {
  const version = trained();
  version.agents.planner.agent.options["permission-rules"] = { permissionRules: [{ permission: "open_*", pattern: "*", action: "deny" }] };
  const [problem, ...rest] = checkVersion(version, ids());
  assert.deepEqual(rest, []);
  assert.match(problem, /^version\/agents\/planner\/agent\.json: The permission rule open_\* \* deny of Planner names open_page, another name for read, .* Write the rule for the permission read instead/);
  // The place's rules reach the agent when it has none of its own.
  delete version.agents.planner.agent.options["permission-rules"];
  version.options["permission-rules"] = { permissionRules: [{ permission: "open_page", pattern: "*", action: "ask" }] };
  assert.equal(checkVersion(version, ids()).length, 1);
  // A rule for the target's permission decides the alias's calls, and is kept.
  version.options["permission-rules"] = { permissionRules: [{ permission: "read", pattern: "pages/secret.md", action: "deny" }] };
  assert.deepEqual(checkVersion(version, ids()), []);
  // Applied, a place rule that names another agent's own alias is refused too, naming that agent's file.
  version.agents.reader.aliases = [structuredClone(OPEN_PAGE)];
  version.options["permission-rules"] = { permissionRules: [{ permission: "open_page", pattern: "*", action: "deny" }] };
  const applied = applyVersion(items(), LEAD, version, { trainingId: TRAINING, prompts: LIBRARY });
  const problems = checkApplied(applied, LEAD, { agentFields: (value) => value, optionProblems: () => [] });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /^version\/options\.json: The permission rule open_page \* deny of Planner names open_page/);
  assert.match(problems[1], /^version\/options\.json: The permission rule open_page \* deny of Reader names open_page/);
});

test("reminders and sanitizer rules the features would not use are refused, each with a sentence", () => {
  const version = trained();
  version.agents.planner.reminders = [
    { when: "later", text: "x" },
    { when: "after-tool", text: "   " },
    { when: "session-start", text: "x", tool: "read" },
    { when: "context-over", text: "x" },
    { when: "context-over", text: "x", percent: 120 },
  ];
  version.agents.planner.sanitizer = [{ where: "text", tool: "read", match: "a", replace: "" }, { where: "tool-name", match: "(", replace: "" }];
  const problems = checkVersion(version, ids());
  assert.deepEqual(problems.slice(0, 5), [
    'version/agents/planner/reminders.json: reminder 1: when is "later"; it takes one of session-start, after-tool, after-tool-error, steps-left, context-over.',
    "version/agents/planner/reminders.json: reminder 2: its text is blank, and adds nothing.",
    "version/agents/planner/reminders.json: reminder 3: session-start takes no tool; only after-tool and after-tool-error do.",
    "version/agents/planner/reminders.json: reminder 4: context-over needs percent, the share of the window from 0 to 100.",
    "version/agents/planner/reminders.json: reminder 5: percent is 120; it takes a whole number from 0 to 100.",
  ]);
  assert.equal(problems[5], "version/agents/planner/sanitizer.json: Rule 1 cleans text, which no tool writes. Leave its tool empty.");
  assert.match(problems[6], /^version\/agents\/planner\/sanitizer\.json: Rule 2's match "\(" is not a regular expression/);
  assert.equal(problems.length, 7);
});

test("the four levers' options are refused in an agent's options, where their own files hold them", () => {
  const version = trained();
  version.agents.reader.agent.options.reminders = { reminders: [] };
  assert.deepEqual(checkVersion(version, ids()), ["version/agents/reader/agent.json: options sets reminders, which version/agents/reader/reminders.json holds for this agent; write it there."]);
});

test("an alias's text over the feature's limit is refused, the limit named", () => {
  const version = trained();
  version.agents.planner.aliases = [{ ...OPEN_PAGE, description: "x", parameters: { type: "object", properties: { title: { type: "string", description: "t".repeat(70_000) } } } }];
  assert.deepEqual(checkVersion(version, ids()), ["version/agents/planner/tool-aliases.json: alias 1: parameters has 70,075 characters as JSON text; the limit is 65,536."]);
});

test("a board's tool may get a text of its own: the check takes it", () => {
  const version = trained();
  version.agents.planner.toolTexts = { ticket_create: { description: "Create one ticket per part of the story.", parameters: { accepted: "Quote the design note's words, keys and numbers." } } };
  assert.deepEqual(checkVersion(version, { ...ids(), clientTools: ["board_read", "ticket_create"] }), []);
  const applied = applyVersion(items(), LEAD, version, { trainingId: TRAINING, prompts: LIBRARY });
  assert.deepEqual(applied.harness.agentOptions[LEAD]["tool-texts"].toolTexts, [
    { tool: "ticket_create", parameter: "", text: "Create one ticket per part of the story." },
    { tool: "ticket_create", parameter: "accepted", text: "Quote the design note's words, keys and numbers." },
  ]);
});
