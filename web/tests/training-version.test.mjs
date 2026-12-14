// A trained version: the folder of files the adjuster edits, read, checked, written, started from a place, applied
// to copies of the place's items, and compared (web/training-version.mjs).
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { harnessDefinition } from "../harness-definition.mjs";
import { TOOLS } from "../public/swarm.js";
import {
  LEVERS,
  applyVersion,
  checkApplied,
  checkVersion,
  diffVersions,
  helperId,
  readVersion,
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
    tools: [READ],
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
  const { lead, swarm, harness } = place();
  return startVersion({ agent: lead, swarm, harness, prompts: LIBRARY, model: lead.models[0] });
};

const context = { toolPaths: new Set([READ, WRITE, TOOLS.subagent]), members: [LEAD, READER] };

async function folder() {
  return mkdtemp(join(tmpdir(), "training-version-"));
}

test("version 0 holds the place's prompt joined as harnessDefinition joins it", () => {
  const { lead, swarm, harness, agents, swarms } = place();
  const version = startVersion({ agent: lead, swarm, harness, prompts: LIBRARY, model: lead.models[0] });
  const { definition } = harnessDefinition({ harness, swarms, agents, providers: [], prompts: LIBRARY, toolIds: new Map() });
  assert.equal(version.prompt, definition.agents.find((agent) => agent.id === LEAD).prompt);
  assert.equal(version.prompt, "Read the board first.\n\nKeep it short.\n\nWrite plainly.");
  assert.deepEqual(version.agent, { toolDescription: "Plans a piece of work.", tools: [READ], effort: "low", sampling: {} });
  assert.deepEqual(version.options, { agent: { "step-limit": { maxSteps: 60 } }, place: harness.options });
  assert.deepEqual(version.swarm, { launches: [READER], parallel: 2, serial: 10, memory: { ...NONE, episodic: "readwrite" } });
  assert.deepEqual(version.helpers, {});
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
    await writeFile(join(dir, "agent.json"), JSON.stringify({ toolDescription: 3, tools: [READ], effort: null, sampling: {}, plan: "x" }));
    await writeFile(join(dir, "swarm.json"), "{ launches: [");
    const { problems } = await readVersion(dir);
    assert.equal(problems.length, 3);
    assert.match(problems[0], /^version\/agent\.json has no field plan: its fields are toolDescription, tools, effort, sampling; .*wanted/);
    assert.match(problems[1], /^version\/agent\.json: toolDescription must be a text/);
    assert.match(problems[2], /^version\/swarm\.json is not valid JSON/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a memory access missing from swarm.json is refused as missing", async () => {
  const dir = await folder();
  try {
    await writeVersion(dir, start());
    const { plans, ...memory } = NONE;
    await writeFile(join(dir, "swarm.json"), JSON.stringify({ launches: [READER], parallel: 1, serial: 4, memory }));
    const { problems } = await readVersion(dir);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^version\/swarm\.json: memory\.plans is missing; it is one of none, /);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a version written and read back is the same version", async () => {
  const dir = await folder();
  try {
    const version = { ...start(), helpers: { "fact-finder": { prompt: "Find the facts.\n", agent: { name: "Fact finder", toolDescription: "Finds facts.", tools: [READ], effort: null, sampling: { temperature: 0.2 }, options: {} } } } };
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
    const { problems } = await readVersion(dir);
    assert.deepEqual(problems, ["version/options.json is missing: version/README.md says what it holds."]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a tool path the library does not hold is refused with a sentence", () => {
  const version = start();
  version.agent.tools = [READ, "littlewhale/files/teleport.json"];
  assert.deepEqual(checkVersion(version, context), [
    'version/agent.json: tools names "littlewhale/files/teleport.json", which the tool library does not hold.',
  ]);
});

test("a launch of an agent neither in the swarm nor a helper is refused", () => {
  const version = start();
  version.swarm.launches = [READER, OTHER, "summarizer"];
  const problems = checkVersion(version, context);
  assert.equal(problems.length, 2);
  assert.match(problems[0], new RegExp(`^version/swarm\\.json: launches names "${OTHER}", which is neither an agent of the place's swarm nor a helper of version/helpers/`));
  assert.match(problems[1], /launches names "summarizer"/);
  version.swarm.launches = [READER, "summarizer"];
  version.helpers.summarizer = { prompt: "Summarize.", agent: { name: "Summarizer", toolDescription: "", tools: [], effort: null, sampling: {}, options: {} } };
  assert.deepEqual(checkVersion(version, context), []);
});

test("a text over its limit is refused, the limit named", () => {
  const version = start();
  version.agent.toolDescription = "x".repeat(1240);
  version.prompt = "y".repeat(200_001);
  version.agent.effort = "extreme";
  version.swarm.parallel = 17;
  version.swarm.serial = 0;
  assert.deepEqual(checkVersion(version, context), [
    "version/prompt.md has 200,001 characters; the limit is 200,000.",
    "version/agent.json: toolDescription has 1,240 characters; the limit is 1,000.",
    'version/agent.json: effort is "extreme"; it takes null or one of none, minimal, low, medium, high, xhigh, max.',
    "version/swarm.json: parallel is 17; it takes a whole number from 1 to 16.",
    "version/swarm.json: serial is 0; it takes a whole number from 1 to 100.",
  ]);
  const helper = { prompt: "", agent: { name: "n".repeat(81), toolDescription: "", tools: Array(301).fill(READ), effort: null, sampling: {}, options: {} } };
  assert.deepEqual(checkVersion({ ...start(), helpers: { big: helper } }, context), [
    "version/helpers/big/agent.json: name has 81 characters; the limit is 80.",
    "version/helpers/big/agent.json: tools has 301 tools; the limit is 300.",
  ]);
  const many = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`h${i}`, { prompt: "", agent: { name: `H${i}`, toolDescription: "", tools: [], effort: null, sampling: {}, options: {} } }]));
  assert.deepEqual(checkVersion({ ...start(), helpers: many }, context), [
    "version/helpers/ adds 31 helpers to a swarm of 2 agents; a swarm holds at most 32.",
  ]);
});

test("the README lists exactly the files readVersion takes", async () => {
  const readme = versionReadme(LEVERS);
  const listed = [...readme.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]).sort();
  assert.deepEqual(listed, ["agent.json", "helpers/<slug>/agent.json", "helpers/<slug>/prompt.md", "options.json", "prompt.md", "swarm.json"]);
  const dir = await folder();
  try {
    const helper = { prompt: "Check.", agent: { name: "Checker", toolDescription: "", tools: [], effort: null, sampling: {}, options: {} } };
    await writeVersion(dir, { ...start(), helpers: { checker: helper } });
    assert.equal(await readFile(join(dir, "README.md"), "utf8"), readme);
    const written = (await readdir(dir, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name !== "README.md")
      .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1).replace("helpers/checker/", "helpers/<slug>/"))
      .sort();
    assert.deepEqual(written, listed);
    assert.deepEqual((await readVersion(dir)).problems, []);
    for (const file of written) {
      const path = join(dir, file.replace("<slug>", "checker"));
      const text = await readFile(path, "utf8");
      await rm(path);
      assert.equal((await readVersion(dir)).problems.length, 1, `${file} is taken`);
      await writeFile(path, text);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a library prompt is never changed: the agent gets its own text", () => {
  const items = place();
  const library = structuredClone(items.lead.prompts);
  const version = start();
  version.prompt = "Plan in three steps.";
  const applied = applyVersion(items, LEAD, version, { trainingId: TRAINING });
  const lead = applied.agents.find((agent) => agent.id === LEAD);
  assert.deepEqual(lead.prompts, [{ text: "Plan in three steps." }]);
  assert.deepEqual(items.lead.prompts, library);
  assert.equal(applied.agents.find((agent) => agent.id === READER).prompts[0].path, "shared/style.md");
});

test("the agent's fields come from agent.json, and its effort and sampling are returned beside the items", () => {
  const items = place();
  const version = start();
  version.agent = { toolDescription: "Plans.", tools: [WRITE], effort: "high", sampling: { temperature: 0.3, topK: 20 } };
  const applied = applyVersion(items, LEAD, version, { trainingId: TRAINING });
  const lead = applied.agents.find((agent) => agent.id === LEAD);
  assert.equal(lead.toolDescription, "Plans.");
  assert.deepEqual(lead.tools, [WRITE, TOOLS.subagent]);
  assert.deepEqual(lead.models, items.lead.models);
  assert.deepEqual(applied.models, { [LEAD]: { effort: "high", sampling: { temperature: 0.3, topK: 20 } } });
});

test("place options merge over the harness's, agent options over its agentOptions", () => {
  const items = place();
  const version = start();
  version.options = { place: { "step-limit": { stepCounting: "turns" }, "tool-call-caps": { maxFruitlessSteps: 4 }, "repeated-calls": { action: "skip" } }, agent: { "step-limit": { stepsLeftNotice: 6 }, "tool-call-parallelism": { oneCallPerStep: true } } };
  const { harness } = applyVersion(items, LEAD, version, { trainingId: TRAINING });
  assert.deepEqual(harness.options, {
    "step-limit": { maxSteps: 30, stepCounting: "turns" },
    "tool-call-caps": { maxFruitlessSteps: 4 },
    "repeated-calls": { action: "skip" },
  });
  assert.deepEqual(harness.agentOptions, { [LEAD]: { "step-limit": { maxSteps: 60, stepsLeftNotice: 6 }, "tool-call-parallelism": { oneCallPerStep: true } } });
  assert.deepEqual(items.harness.options["tool-call-caps"], { maxFruitlessSteps: 2 });
});

test("a helper becomes a launchable member with a stable id, and the lead gets subagent", () => {
  const items = place();
  items.swarm.subagents = { enabled: false, agentIds: [LEAD], parallel: 1, serial: 4, stopOthers: false };
  const version = startVersion({ agent: items.lead, swarm: items.swarm, harness: items.harness, prompts: LIBRARY, model: null });
  assert.deepEqual(version.swarm.launches, []);
  version.helpers = { "fact-finder": { prompt: "Find the facts.", agent: { name: "Fact finder", toolDescription: "Finds facts.", tools: [READ], effort: "minimal", sampling: { temperature: 0.1 }, options: { "step-limit": { maxSteps: 10 } } } } };
  const id = helperId(TRAINING, "fact-finder");
  assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(helperId(TRAINING, "fact-finder"), id);
  assert.notEqual(helperId(TRAINING, "other"), id);
  const applied = applyVersion(items, LEAD, version, { trainingId: TRAINING });
  const swarm = applied.swarms.find((item) => item.id === SWARM);
  assert.deepEqual(swarm.agents.at(-1), { agentId: id, startOnLaunch: false, memory: NONE });
  assert.deepEqual(swarm.subagents, { enabled: true, agentIds: [id], parallel: 1, serial: 4, stopOthers: false });
  const helper = applied.agents.find((agent) => agent.id === id);
  assert.deepEqual(helper, { id, name: "Fact finder", description: "", toolDescription: "Finds facts.", models: items.lead.models, prompts: [{ text: "Find the facts." }], tools: [READ] });
  assert.ok(applied.agents.find((agent) => agent.id === LEAD).tools.includes(TOOLS.subagent));
  assert.deepEqual(applied.harness.agentOptions[id], { "step-limit": { maxSteps: 10 } });
  assert.deepEqual(applied.models[id], { effort: "minimal", sampling: { temperature: 0.1 } });
  assert.equal(items.swarms[0].agents.length, 2);
});

test("launches drop an existing helper", () => {
  const items = place();
  const version = start();
  version.swarm = { launches: [], parallel: 1, serial: 4, memory: NONE };
  const applied = applyVersion(items, LEAD, version, { trainingId: TRAINING });
  const swarm = applied.swarms.find((item) => item.id === SWARM);
  assert.equal(swarm.subagents.enabled, false);
  assert.deepEqual(swarm.subagents.agentIds, [READER]);
  assert.deepEqual(swarm.agents.map((member) => member.agentId), [LEAD, READER]);
  assert.deepEqual(swarm.agents[0].memory, NONE);
  assert.deepEqual(applied.agents.find((agent) => agent.id === LEAD).tools, [READ]);

  version.helpers = { checker: { prompt: "Check.", agent: { name: "Checker", toolDescription: "", tools: [], effort: null, sampling: {}, options: {} } } };
  const withHelper = applyVersion(items, LEAD, version, { trainingId: TRAINING }).swarms[0];
  assert.deepEqual(withHelper.subagents.agentIds, [helperId(TRAINING, "checker")]);
});

test("the applied items are checked with the validators passed in, each problem naming its file", () => {
  const items = place();
  const version = start();
  version.helpers = { checker: { prompt: "Check.", agent: { name: "Checker", toolDescription: "", tools: [], effort: null, sampling: {}, options: { "step-limit": { maxSteps: -1 } } } } };
  version.options.place["step-limit"].maxSteps = 0;
  const applied = applyVersion(items, LEAD, version, { trainingId: TRAINING });
  const checker = helperId(TRAINING, "checker");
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
    "version/helpers/checker/agent.json does not make a valid agent.",
    "version/options.json: maxSteps must be from 1 to 1000; it is 0.",
    "version/helpers/checker/agent.json: maxSteps must be from 1 to 1000; it is -1.",
  ]);
  const badSwarm = structuredClone(applied);
  badSwarm.swarms[0].subagents.parallel = 99;
  assert.deepEqual(checkApplied(badSwarm, LEAD, accepting), ["version/swarm.json does not make a valid swarm."]);
});

test("the diff of two versions", () => {
  const a = start();
  const b = structuredClone(a);
  b.prompt = a.prompt.replace("Keep it short.", "Keep it short and plain.");
  b.agent.effort = "medium";
  b.helpers.checker = { prompt: "Check.\n", agent: { name: "Checker", toolDescription: "", tools: [], effort: null, sampling: {}, options: {} } };
  assert.equal(diffVersions(a, a), "");
  const diff = diffVersions(a, b);
  assert.equal(
    diff.split("--- a/prompt.md")[0],
    [
      "--- a/agent.json",
      "+++ b/agent.json",
      "@@ -3,6 +3,6 @@",
      '   "tools": [',
      '     "littlewhale/files/read.json"',
      "   ],",
      '-  "effort": "low",',
      '+  "effort": "medium",',
      '   "sampling": {}',
      " }",
      "--- /dev/null",
      "+++ b/helpers/checker/agent.json",
      "@@ -0,0 +1,8 @@",
      "+{",
      '+  "name": "Checker",',
      '+  "toolDescription": "",',
      '+  "tools": [],',
      '+  "effort": null,',
      '+  "sampling": {},',
      '+  "options": {}',
      "+}",
      "--- /dev/null",
      "+++ b/helpers/checker/prompt.md",
      "@@ -0,0 +1 @@",
      "+Check.",
      "",
    ].join("\n"),
  );
  assert.match(diff, /--- a\/prompt\.md\n\+\+\+ b\/prompt\.md\n@@ -1,5 \+1,5 @@\n Read the board first\.\n \n-Keep it short\.\n\+Keep it short and plain\.\n \n Write plainly\.\n$/);
  const back = diffVersions(b, a);
  assert.match(back, /--- a\/helpers\/checker\/prompt\.md\n\+\+\+ \/dev\/null\n@@ -1 \+0,0 @@\n-Check\.\n/);
});
