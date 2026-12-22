// A trained version: the folder of files the adjuster edits, the workflow it trains whole, read, checked, written,
// started from a workflow, applied to copies of the saved items, and compared (web/training-version.mjs).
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
  applyVersion,
  checkApplied,
  checkVersion,
  diffVersions,
  foldersOf,
  readVersion,
  slugOf,
  startVersion,
  versionReadme,
  workflowItems,
  writeVersion,
} from "../training-version.mjs";

const LEAD = "11111111-1111-4111-8111-111111111111";
const READER = "22222222-2222-4222-8222-222222222222";
const WRITER = "33333333-3333-4333-8333-333333333333";
const SWARM = "44444444-4444-4444-8444-444444444444";
const HARNESS = "55555555-5555-4555-8555-555555555555";
const PROVIDER = "66666666-6666-4666-8666-666666666666";
const TRAINING = "77777777-7777-4777-8777-777777777777";
const WRITING_SWARM = "88888888-8888-4888-8888-888888888888";
const WRITING = "99999999-9999-4999-8999-999999999999";
const WORKFLOW = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const NONE = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: "none" };
const READ = "littlewhale/files/read.json";
const WRITE = "littlewhale/files/write.json";

const LIBRARY = new Map([
  ["shared/lead.md", "# Lead\n\nYou lead.\n\n## Board\n\nRead the board first.\n"],
  ["shared/style.md", "Write plainly."],
]);

/**
 * The saved items: a workflow from the user to Planning, then Writing, then an end. Planning's swarm holds the
 * Planner, who starts and launches the Reader; Writing's holds the Writer, and the Reader too.
 */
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
  const writer = { id: WRITER, name: "Writer", description: "", toolDescription: "Writes.", models: [], prompts: [{ text: "You write." }], tools: [WRITE] };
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
  const writing = {
    id: WRITING_SWARM,
    name: "Writing",
    agents: [
      { agentId: WRITER, startOnLaunch: true, memory: NONE },
      { agentId: READER, startOnLaunch: false, memory: NONE },
    ],
    switchModel: true,
    switchEffort: true,
    subagents: { enabled: false, agentIds: [WRITER], parallel: 1, serial: 4, stopOthers: false },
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
  const writingHarness = { id: WRITING, name: "Writing", swarmIds: [WRITING_SWARM], options: { "step-limit": { maxSteps: 20 } }, agentOptions: {}, services: {}, mcpServers: [] };
  const workflow = {
    id: WORKFLOW,
    name: "Plan and write",
    startId: "u",
    nodes: [
      { id: "u", kind: "user", label: "User", x: 0, y: 0 },
      { id: "h", kind: "harness", harnessId: HARNESS, label: "Planning", x: 200, y: 0 },
      { id: "w", kind: "harness", harnessId: WRITING, label: "Writing", x: 400, y: 0 },
      { id: "e", kind: "user", label: "Done", x: 600, y: 0 },
    ],
    edges: [
      { from: "u", to: "h" },
      { from: "h", to: "w" },
      { from: "w", to: "e" },
    ],
  };
  return { workflow, harnesses: [harness, writingHarness], swarms: [swarm, writing], agents: [lead, reader, writer] };
}

const start = () => startVersion({ ...place(), prompts: LIBRARY, agentId: LEAD, effort: "low" });
const items = () => place();
const applied = (version, given = items()) => applyVersion(given, version, { trainingId: TRAINING, agentId: LEAD, prompts: LIBRARY });
const context = () => ({ toolPaths: new Set([READ, WRITE, TOOLS.subagent]), workflow: place().workflow });

/** An agent's folder as an added one starts. */
const added = (name, prompt, change = {}) => ({ prompt, agent: { name, toolDescription: "", tools: [], effort: null, sampling: {}, options: {}, ...change }, toolTexts: {}, reminders: [], sanitizer: [], aliases: [] });
/** A swarm's member as a version holds it. */
const member = (agent, starts = false) => ({ agent, starts, memory: { ...NONE } });

async function folder() {
  return mkdtemp(join(tmpdir(), "training-version-"));
}

test("version 0 holds the workflow whole: its nodes and arrows, each harness, swarm and agent in its folder, prompts joined as harnessDefinition joins them", () => {
  const { harnesses, agents, swarms } = place();
  const version = start();
  const { definition } = harnessDefinition({ harness: harnesses[0], swarms, agents, providers: [], prompts: LIBRARY, toolIds: new Map() });
  assert.deepEqual(version.workflow, {
    startId: "u",
    nodes: [
      { id: "u", kind: "user", label: "User" },
      { id: "h", kind: "harness", label: "Planning", harness: "planning" },
      { id: "w", kind: "harness", label: "Writing", harness: "writing" },
      { id: "e", kind: "user", label: "Done" },
    ],
    edges: [
      { from: "u", to: "h" },
      { from: "h", to: "w" },
      { from: "w", to: "e" },
    ],
  });
  assert.deepEqual(version.harnesses, {
    planning: { harness: { name: "Planning", swarms: ["planning"] }, options: harnesses[0].options },
    writing: { harness: { name: "Writing", swarms: ["writing"] }, options: harnesses[1].options },
  });
  assert.deepEqual(version.swarms.planning.swarm, { name: "Planning", agents: [{ agent: "planner", starts: true, memory: { ...NONE, episodic: "readwrite" } }, member("reader")], launches: ["reader"], parallel: 2, serial: 10 });
  assert.deepEqual(version.swarms.writing.swarm, { name: "Writing", agents: [member("writer", true), member("reader")], launches: [], parallel: 1, serial: 4 });
  assert.deepEqual(Object.keys(version.agents), ["planner", "reader", "writer"]);
  assert.equal(version.agents.planner.prompt, definition.agents.find((agent) => agent.id === LEAD).prompt);
  assert.equal(version.agents.planner.prompt, "Read the board first.\n\nKeep it short.\n\nWrite plainly.");
  assert.equal(version.agents.reader.prompt, "Write plainly.");
  assert.deepEqual(version.agents.planner.agent, { name: "Planner", toolDescription: "Plans a piece of work.", tools: [READ, TOOLS.subagent], effort: "low", sampling: {}, options: { "step-limit": { maxSteps: 60 } } });
  assert.deepEqual(version.agents.reader.agent, { name: "Reader", toolDescription: "Reads.", tools: [READ], effort: null, sampling: {}, options: {} });
});

test("the items a workflow runs are its harness nodes' harnesses, their swarms and their agents, each once, in order", () => {
  const { workflow, harnesses, swarms, agents } = place();
  const found = workflowItems(workflow, { harnesses: [...harnesses].reverse(), swarms, agents: [...agents, { id: "unused", name: "Unused" }] });
  assert.deepEqual(found.harnesses.map((item) => item.id), [HARNESS, WRITING]);
  assert.deepEqual(found.swarms.map((item) => item.id), [SWARM, WRITING_SWARM]);
  assert.deepEqual(found.agents.map((item) => item.id), [LEAD, READER, WRITER]);
});

test("a folder is its item's name's slug, numbered when another took it", () => {
  assert.equal(slugOf("QA Planner"), "qa-planner");
  assert.equal(slugOf("Diseño ✓"), "diseno");
  assert.equal(slugOf("***"), "agent");
  assert.equal(slugOf("***", "harness"), "harness");
  assert.deepEqual([...foldersOf([{ id: "a", name: "Reader" }, { id: "b", name: "reader" }, { id: "c", name: "Reader!" }])], [["reader", "a"], ["reader-2", "b"], ["reader-3", "c"]]);
});

test("an unknown file is refused with a sentence that names wanted", async () => {
  const dir = await folder();
  try {
    await writeVersion(dir, start());
    await writeFile(join(dir, "plan.md"), "Do the building first.");
    await mkdir(join(dir, "notes"));
    await writeFile(join(dir, "notes", "a.md"), "x");
    await writeFile(join(dir, "swarms", "planning", "notes.md"), "x");
    const { problems } = await readVersion(dir);
    assert.deepEqual(problems, [
      "version/ has no file notes/a.md: the levers are listed in version/README.md; a change no file expresses goes in your answer's wanted.",
      "version/ has no file plan.md: the levers are listed in version/README.md; a change no file expresses goes in your answer's wanted.",
      "version/ has no file swarms/planning/notes.md: the levers are listed in version/README.md; a change no file expresses goes in your answer's wanted.",
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an unknown field, bad JSON and a value of the wrong kind are refused, each with a sentence", async () => {
  const dir = await folder();
  try {
    await writeVersion(dir, start());
    await writeFile(join(dir, "agents", "reader", "agent.json"), JSON.stringify({ name: "Reader", toolDescription: 3, tools: [READ], effort: null, sampling: {}, options: {}, plan: "x" }));
    await writeFile(join(dir, "swarms", "planning", "swarm.json"), "{ launches: [");
    await writeFile(join(dir, "workflow.json"), JSON.stringify({ startId: "u", nodes: [{ id: "u", kind: "robot", label: "User" }], edges: [{ from: "u" }] }));
    const { problems } = await readVersion(dir);
    assert.equal(problems.length, 5);
    assert.match(problems[0], /^version\/workflow\.json: node 1: kind must be user or harness\.$/);
    assert.match(problems[1], /^version\/workflow\.json: arrow 1: to is missing; it is a node's id\.$/);
    assert.match(problems[2], /^version\/swarms\/planning\/swarm\.json is not valid JSON/);
    assert.match(problems[3], /^version\/agents\/reader\/agent\.json has no field plan: its fields are name, toolDescription, tools, effort, sampling, options; .*wanted/);
    assert.match(problems[4], /^version\/agents\/reader\/agent\.json: toolDescription must be a text/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a member's memory access missing or of the wrong kind is refused", () => {
  const version = start();
  const { plans, ...memory } = NONE;
  version.swarms.planning.swarm.agents[1].memory = memory;
  version.swarms.writing.swarm.agents[0].memory = { ...NONE, dialogue: "write" };
  assert.deepEqual(checkVersion(version, context()), [
    "version/swarms/planning/swarm.json: member 2: memory.plans is missing; it is one of none, read, write, readwrite.",
    'version/swarms/writing/swarm.json: member 1: memory.dialogue is "write"; it takes none, read.',
  ]);
});

test("a version written and read back is the same version, the parts it adds included", async () => {
  const dir = await folder();
  try {
    const version = start();
    version.agents["fact-finder"] = added("Fact finder", "Find the facts.\n", { sampling: { temperature: 0.2 } });
    version.swarms.facts = { swarm: { name: "Facts", agents: [member("fact-finder", true)], launches: [], parallel: 1, serial: 4 } };
    version.harnesses.facts = { harness: { name: "Facts", swarms: ["facts"] }, options: { "step-limit": { maxSteps: 10 } } };
    version.workflow.nodes.push({ id: "f", kind: "harness", label: "Facts", harness: "facts" });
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
    await rm(join(dir, "harnesses", "writing", "options.json"));
    await rm(join(dir, "agents", "reader", "reminders.json"));
    const { problems } = await readVersion(dir);
    assert.deepEqual(problems, ["version/harnesses/writing/options.json is missing: version/README.md says what it holds.", "version/agents/reader/reminders.json is missing: version/README.md says what it holds."]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a tool path the library does not hold is refused with a sentence, for any agent", () => {
  const version = start();
  version.agents.writer.agent.tools = [WRITE, "littlewhale/files/teleport.json"];
  assert.deepEqual(checkVersion(version, context()), ['version/agents/writer/agent.json: tools names "littlewhale/files/teleport.json", which the tool library does not hold.']);
});

test("a launch of no agent of its swarm is refused, and an added agent may be launched once it is a member", () => {
  const version = start();
  version.swarms.planning.swarm.launches = ["reader", "writer", "summarizer"];
  assert.deepEqual(checkVersion(version, context()), ['version/swarms/planning/swarm.json: launches names "writer", which is no agent of this swarm.', 'version/swarms/planning/swarm.json: launches names "summarizer", which is no agent of this swarm.']);
  version.swarms.planning.swarm.launches = ["reader", "summarizer"];
  version.swarms.planning.swarm.agents.push(member("summarizer"));
  version.agents.summarizer = added("Summarizer", "Summarize.");
  assert.deepEqual(checkVersion(version, context()), []);
});

test("a folder no other part names is refused, and a name of no folder", () => {
  const version = start();
  version.agents.idle = added("Idle", "Wait.");
  version.swarms.spare = { swarm: { name: "Spare", agents: [member("ghost", true)], launches: [], parallel: 1, serial: 4 } };
  version.harnesses.spare = { harness: { name: "Spare", swarms: ["spare", "nowhere"] }, options: {} };
  assert.deepEqual(checkVersion(version, context()), [
    "version/harnesses/spare/ is run by no node of version/workflow.json: delete it, or give a node this harness.",
    'version/harnesses/spare/harness.json: swarms names "nowhere", which is no folder of version/swarms/.',
    'version/swarms/spare/swarm.json: member 1 names "ghost", which is no folder of version/agents/.',
    "version/agents/idle/ is in no swarm of version/swarms/: delete it, or make it a member of a swarm.",
  ]);
});

test("the start, the ends and every node's reach stay: each change of them is refused with one sentence that says what is wrong", () => {
  const without = start();
  without.workflow.nodes = without.workflow.nodes.filter((node) => node.id !== "u");
  without.workflow.edges = without.workflow.edges.filter((edge) => edge.from !== "u");
  without.workflow.startId = "h";
  assert.deepEqual(checkVersion(without, context()), ['version/workflow.json: the start is the node "u" (User), a user, where the workflow receives its input; it stays the start, as it is.']);

  const noEnd = start();
  noEnd.workflow.nodes = noEnd.workflow.nodes.filter((node) => node.id !== "e");
  noEnd.workflow.edges = noEnd.workflow.edges.filter((edge) => edge.to !== "e");
  assert.deepEqual(checkVersion(noEnd, context()), ['version/workflow.json: the node "e" (Done) is an end, where the workflow gives back its result; it stays, a user with no arrow out.']);

  const onwards = start();
  onwards.workflow.edges.push({ from: "e", to: "h" });
  assert.deepEqual(checkVersion(onwards, context()), ['version/workflow.json: the node "e" (Done) is an end, where the workflow gives back its result; it stays, a user with no arrow out.']);

  const lonely = start();
  lonely.workflow.nodes.push({ id: "x", kind: "harness", label: "Lonely", harness: "writing" });
  lonely.workflow.edges.push({ from: "x", to: "e" });
  assert.deepEqual(checkVersion(lonely, context()), ['version/workflow.json: no arrow reaches the node "x" (Lonely) from the start; every node is reached from it.']);

  const broken = start();
  broken.workflow.nodes.push({ id: "Bad Id", kind: "harness", label: "Bad", harness: "nowhere" }, { id: "w", kind: "user", label: "Again", harness: "writing" });
  broken.workflow.edges.push({ from: "h", to: "gone" });
  assert.deepEqual(checkVersion(broken, context()), [
    'version/workflow.json: the node "Bad Id" has an id the workflow cannot hold: 1 to 40 lower-case letters, digits and hyphens.',
    'version/workflow.json: the node "Bad Id" (Bad) names the harness "nowhere", which is no folder of version/harnesses/.',
    'version/workflow.json: two nodes have the id "w"; each node\'s id is its own.',
    'version/workflow.json: the node "w" (Again) is a user, which runs no harness; take its "harness" out.',
    'version/workflow.json: an arrow from "h" to "gone" names "gone", which is no node.',
    'version/workflow.json: no arrow reaches the node "Bad Id" (Bad) from the start; every node is reached from it.',
  ]);
});

test("a node added between two, the arrows rewired, and a node split in two are taken", () => {
  const version = start();
  version.workflow.nodes.splice(2, 0, { id: "check", kind: "harness", label: "Check", harness: "planning" });
  version.workflow.edges = [{ from: "u", to: "h" }, { from: "h", to: "check" }, { from: "check", to: "w" }, { from: "w", to: "e" }];
  assert.deepEqual(checkVersion(version, context()), []);
});

test("a text over its limit is refused, the limit named", () => {
  const version = start();
  version.agents.planner.agent.toolDescription = "x".repeat(1240);
  version.agents.reader.prompt = "y".repeat(200_001);
  version.agents.planner.agent.effort = "extreme";
  version.swarms.planning.swarm.parallel = 17;
  version.swarms.planning.swarm.serial = 0;
  assert.deepEqual(checkVersion(version, context()), [
    "version/swarms/planning/swarm.json: parallel is 17; it takes a whole number from 1 to 16.",
    "version/swarms/planning/swarm.json: serial is 0; it takes a whole number from 1 to 100, or null for no limit.",
    "version/agents/planner/agent.json: toolDescription has 1,240 characters; the limit is 1,000.",
    'version/agents/planner/agent.json: effort is "extreme"; it takes null or one of none, minimal, low, medium, high, xhigh, max.',
    "version/agents/reader/prompt.md has 200,001 characters; the limit is 200,000.",
  ]);
  const big = start();
  big.agents.big = added("n".repeat(81), "", { tools: Array(301).fill(READ) });
  big.swarms.writing.swarm.agents.push(member("big"));
  assert.deepEqual(checkVersion(big, context()), ["version/agents/big/agent.json: name has 81 characters; the limit is 80.", "version/agents/big/agent.json: tools has 301 tools; the limit is 300."]);
  const many = start();
  for (let i = 0; i < 31; i += 1) {
    many.agents[`h${i}`] = added(`H${i}`, "");
    many.swarms.planning.swarm.agents.push(member(`h${i}`));
  }
  assert.deepEqual(checkVersion(many, context()), ["version/swarms/planning/swarm.json holds 33 agents; a swarm holds at most 32."]);
});

test("the README lists exactly the files readVersion takes, every folder's included, and says the workflow is whole", async () => {
  const readme = versionReadme(LEVERS);
  const listed = [...readme.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]).sort();
  assert.deepEqual(listed, [
    "agents/<slug>/agent.json",
    "agents/<slug>/prompt.md",
    "agents/<slug>/reminders.json",
    "agents/<slug>/sanitizer.json",
    "agents/<slug>/tool-aliases.json",
    "agents/<slug>/tool-texts.json",
    "harnesses/<slug>/harness.json",
    "harnesses/<slug>/options.json",
    "swarms/<slug>/swarm.json",
    "workflow.json",
  ]);
  assert.match(readme, /The workflow you train, whole/);
  assert.match(readme, /its start and its ends/);
  const dir = await folder();
  try {
    await writeVersion(dir, start());
    assert.equal(await readFile(join(dir, "README.md"), "utf8"), readme);
    const written = (await readdir(dir, { recursive: true, withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name !== "README.md")
      .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
      .sort();
    // Each folder of a kind has every file of that kind, whatever part it is.
    for (const [kind, slugs] of [["agents", ["planner", "reader", "writer"]], ["harnesses", ["planning", "writing"]], ["swarms", ["planning", "writing"]]]) {
      for (const slug of slugs) assert.deepEqual(written.filter((path) => path.startsWith(`${kind}/${slug}/`)).map((path) => path.replace(`/${slug}/`, "/<slug>/")), listed.filter((path) => path.startsWith(`${kind}/`)));
    }
    assert.deepEqual((await readVersion(dir)).problems, []);
    for (const file of written) {
      const path = join(dir, file);
      const text = await readFile(path, "utf8");
      await rm(path);
      // A folder's only file gone takes the folder out, which what names it then refuses.
      const read = await readVersion(dir);
      const problems = read.problems.length ? read.problems : checkVersion(read.version, context());
      assert.ok(problems.length >= 1, `${file} is taken`);
      await writeFile(path, text);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a library prompt is never changed: the agent gets its own text, and every part left as it was runs as saved", () => {
  const given = items();
  const library = structuredClone(given.agents[0].prompts);
  const version = start();
  version.agents.planner.prompt = "Plan in three steps.";
  const result = applied(version, given);
  assert.deepEqual(result.agents.find((agent) => agent.id === LEAD).prompts, [{ text: "Plan in three steps." }]);
  assert.deepEqual(given.agents[0].prompts, library);
  assert.deepEqual(result.agents.find((agent) => agent.id === READER), given.agents[1]);
  assert.deepEqual(result.swarms, given.swarms);
  assert.deepEqual(result.workflow, given.workflow);
  assert.equal(result.harnesses[0].agentOptions[READER], undefined);
  assert.deepEqual(result.harnesses[1], given.harnesses[1]);
  assert.deepEqual(result.touched, { harnesses: [], swarms: [], agents: [LEAD] });
});

test("a collaborator's folder changed applies to it as to the trained agent, in every harness that holds it", () => {
  const version = start();
  version.agents.reader.prompt = "Read twice.";
  version.agents.reader.agent = { ...version.agents.reader.agent, toolDescription: "Reads twice.", tools: [READ, WRITE], options: { "step-limit": { maxSteps: 12 } }, effort: "high" };
  version.agents.reader.reminders = [{ when: "session-start", text: "Start from the README." }];
  version.swarms.planning.swarm.agents[1].memory = { ...NONE, episodic: "read" };
  const result = applied(version);
  const reader = result.agents.find((agent) => agent.id === READER);
  assert.deepEqual([reader.prompts, reader.toolDescription, reader.tools], [[{ text: "Read twice." }], "Reads twice.", [READ, WRITE]]);
  assert.deepEqual(result.swarms[0].agents[1].memory, { ...NONE, episodic: "read" });
  assert.deepEqual(result.swarms[1].agents[1].memory, NONE, "the other swarm's membership is its own");
  for (const harness of result.harnesses) {
    assert.deepEqual(harness.agentOptions[READER]["step-limit"], { maxSteps: 12 });
    assert.deepEqual(harness.agentOptions[READER].reminders, { reminders: [{ when: "session-start", text: "Start from the README.", tool: "", percent: 0 }] });
  }
  assert.deepEqual(result.models[READER], { effort: "high", sampling: {} });
  assert.deepEqual(result.touched.agents, [LEAD, READER]);
});

test("the agent's fields come from agent.json, and its effort and sampling are returned beside the items", () => {
  const version = start();
  version.agents.planner.agent = { ...version.agents.planner.agent, toolDescription: "Plans.", tools: [WRITE], effort: "high", sampling: { temperature: 0.3, topK: 20 } };
  const given = items();
  const result = applied(version, given);
  const lead = result.agents.find((agent) => agent.id === LEAD);
  assert.equal(lead.toolDescription, "Plans.");
  assert.deepEqual(lead.tools, [WRITE]);
  assert.deepEqual(lead.models, given.agents[0].models);
  assert.deepEqual(result.models, { [LEAD]: { effort: "high", sampling: { temperature: 0.3, topK: 20 } } });
});

test("a harness's options.json merges over its options, option by option, and an agent's own options replace its agentOptions", () => {
  const given = items();
  const version = start();
  version.harnesses.planning.options = { "step-limit": { maxSteps: 30, stepCounting: "turns" }, "tool-call-caps": { maxFruitlessSteps: 4 }, "repeated-calls": { action: "skip" } };
  version.harnesses.writing.options["step-limit"].maxSteps = 25;
  version.agents.planner.agent.options = { "step-limit": { maxSteps: 60, stepsLeftNotice: 6 }, "tool-call-parallelism": { oneCallPerStep: true } };
  const result = applied(version, given);
  const [harness, writing] = result.harnesses;
  assert.deepEqual(harness.options, { "step-limit": { maxSteps: 30, stepCounting: "turns" }, "tool-call-caps": { maxFruitlessSteps: 4 }, "repeated-calls": { action: "skip" } });
  assert.deepEqual(writing.options, { "step-limit": { maxSteps: 25 } });
  const { "step-limit": steps, "tool-call-parallelism": parallelism } = harness.agentOptions[LEAD];
  assert.deepEqual({ "step-limit": steps, "tool-call-parallelism": parallelism }, { "step-limit": { maxSteps: 60, stepsLeftNotice: 6 }, "tool-call-parallelism": { oneCallPerStep: true } });
  assert.deepEqual(given.harnesses[0].options["tool-call-caps"], { maxFruitlessSteps: 2 });
  assert.deepEqual(result.changes.filter((change) => change.kind === "harnesses").map((change) => change.key), [
    `harness ${HARNESS} step-limit.stepCounting`,
    `harness ${HARNESS} tool-call-caps.maxFruitlessSteps`,
    `harness ${HARNESS} repeated-calls.action`,
    `harness ${WRITING} step-limit.maxSteps`,
  ]);
});

test("an added agent becomes a member with a stable id, on the trained agent's models", () => {
  const given = items();
  const version = start();
  version.agents["fact-finder"] = added("Fact finder", "Find the facts.", { toolDescription: "Finds facts.", tools: [READ], effort: "minimal", sampling: { temperature: 0.1 }, options: { "step-limit": { maxSteps: 10 } } });
  version.swarms.planning.swarm.agents.push(member("fact-finder"));
  version.swarms.planning.swarm.launches = ["reader", "fact-finder"];
  const id = addedId(TRAINING, "agents", "fact-finder");
  assert.match(id, /^[a-f0-9]{8}-[a-f0-9]{4}-5[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(addedId(TRAINING, "agents", "fact-finder"), id);
  assert.notEqual(addedId(TRAINING, "agents", "other"), id);
  assert.notEqual(addedId(TRAINING, "swarms", "fact-finder"), id);
  const result = applied(version, given);
  const swarm = result.swarms.find((item) => item.id === SWARM);
  assert.deepEqual(swarm.agents.at(-1), { agentId: id, startOnLaunch: false, memory: NONE });
  assert.deepEqual(swarm.subagents, { enabled: true, agentIds: [READER, id], parallel: 2, serial: 10, stopOthers: false });
  const helper = result.agents.find((agent) => agent.id === id);
  assert.deepEqual(helper, { id, description: "", models: given.agents[0].models, name: "Fact finder", toolDescription: "Finds facts.", prompts: [{ text: "Find the facts." }], tools: [READ] });
  assert.equal(result.harnesses[0].agentOptions[id]["step-limit"].maxSteps, 10);
  assert.equal(result.harnesses[1].agentOptions[id], undefined, "a harness that does not hold it");
  assert.deepEqual(result.models[id], { effort: "minimal", sampling: { temperature: 0.1 } });
  assert.deepEqual(result.ids.agents, { "fact-finder": id, planner: LEAD, reader: READER, writer: WRITER });
  assert.equal(given.swarms[0].agents.length, 2);
});

test("an agent taken out of a swarm leaves it and its launches; launches dropped disable launching", () => {
  const given = items();
  const version = start();
  version.swarms.planning.swarm.agents = version.swarms.planning.swarm.agents.filter((item) => item.agent !== "reader");
  version.swarms.planning.swarm.launches = [];
  assert.deepEqual(checkVersion(version, context()), [], "the Reader is still in Writing's swarm");
  const result = applied(version, given);
  const swarm = result.swarms.find((item) => item.id === SWARM);
  assert.deepEqual(swarm.agents.map((item) => item.agentId), [LEAD]);
  assert.equal(swarm.subagents.enabled, false);
  assert.deepEqual(swarm.subagents.agentIds, []);
  assert.deepEqual(result.swarms[1], given.swarms[1]);
  assert.equal(given.swarms[0].agents.length, 2);
});

test("another swarm of another harness changed applies to that swarm alone", () => {
  const version = start();
  version.swarms.writing.swarm.launches = ["reader"];
  version.swarms.writing.swarm.serial = 8;
  const result = applied(version);
  assert.deepEqual(result.swarms[1].subagents, { enabled: true, agentIds: [READER], parallel: 1, serial: 8, stopOthers: false });
  assert.deepEqual(result.swarms[0], items().swarms[0]);
  assert.deepEqual(result.touched.swarms, [WRITING_SWARM]);
});

test("a swarm with no launch limit in all goes into a version and back as null", () => {
  const given = items();
  given.swarms[1] = { ...given.swarms[1], subagents: { ...given.swarms[1].subagents, serial: null } };
  const version = startVersion({ ...given, prompts: LIBRARY, agentId: LEAD, effort: "low" });
  assert.equal(version.swarms.writing.swarm.serial, null);
  const changed = start();
  changed.swarms.planning.swarm.serial = null;
  assert.deepEqual(checkVersion(changed, context()), []);
  assert.equal(applied(changed).swarms[0].subagents.serial, null);
});

test("a harness node added between two, with a harness, swarm and agent of its own, and the arrows rewired", () => {
  const given = items();
  const version = start();
  version.agents.checker = added("Checker", "Check the plan.", { tools: [READ] });
  version.swarms.checking = { swarm: { name: "Checking", agents: [{ agent: "checker", starts: true, memory: { ...NONE } }], launches: [], parallel: 1, serial: 4 } };
  version.harnesses.checking = { harness: { name: "Checking", swarms: ["checking"] }, options: { "step-limit": { maxSteps: 8 } } };
  version.workflow.nodes.splice(2, 0, { id: "c", kind: "harness", label: "Check", harness: "checking" });
  version.workflow.edges = [{ from: "u", to: "h" }, { from: "h", to: "c" }, { from: "c", to: "w" }, { from: "w", to: "e" }];
  assert.deepEqual(checkVersion(version, context()), []);
  const result = applied(version, given);
  const [harnessId, swarmId, agentId] = [addedId(TRAINING, "harnesses", "checking"), addedId(TRAINING, "swarms", "checking"), addedId(TRAINING, "agents", "checker")];
  assert.deepEqual(result.workflow.nodes.map((node) => [node.id, node.harnessId ?? null, node.x]), [["u", null, 0], ["h", HARNESS, 200], ["c", harnessId, 0], ["w", WRITING, 400], ["e", null, 600]]);
  assert.deepEqual(result.workflow.edges, version.workflow.edges);
  assert.equal(result.workflow.id, WORKFLOW);
  const harness = result.harnesses.find((item) => item.id === harnessId);
  assert.deepEqual(harness, { id: harnessId, name: "Checking", swarmIds: [swarmId], options: { "step-limit": { maxSteps: 8 } }, agentOptions: { [agentId]: { "tool-texts": { toolTexts: [] }, reminders: { reminders: [] }, "output-sanitizer": { rules: [] }, "tool-aliases": { aliases: [] } } }, services: {}, mcpServers: [] });
  const swarm = result.swarms.find((item) => item.id === swarmId);
  assert.deepEqual(swarm.agents, [{ agentId, startOnLaunch: true, memory: NONE }]);
  assert.equal(swarm.subagents.enabled, false);
  assert.deepEqual(given.workflow.nodes.length, 4);
  const accepting = { agentFields: (value) => value, optionProblems: () => [] };
  assert.deepEqual(checkApplied(result, accepting), []);
});

test("the applied items are checked with the validators passed in, each problem naming its file", () => {
  const version = start();
  version.agents.checker = added("Checker", "Check.", { options: { "step-limit": { maxSteps: -1 } } });
  version.swarms.planning.swarm.agents.push(member("checker"));
  version.harnesses.planning.options["step-limit"].maxSteps = 0;
  const result = applied(version);
  const checker = addedId(TRAINING, "agents", "checker");
  const accepting = { agentFields: (value) => value, optionProblems: () => [] };
  assert.deepEqual(checkApplied(result, accepting), []);
  const refusing = {
    agentFields: (value) => (value.id === checker ? null : value),
    optionProblems: ({ options, agentOptions }) => [
      ...(options["step-limit"].maxSteps < 1 ? [{ path: "options.step-limit.maxSteps", message: "maxSteps must be from 1 to 1000; it is 0." }] : []),
      ...(agentOptions[checker]?.["step-limit"].maxSteps < 1 ? [{ path: `agentOptions["${checker}"]["step-limit"].maxSteps`, message: "maxSteps must be from 1 to 1000; it is -1." }] : []),
    ],
  };
  assert.deepEqual(checkApplied(result, refusing), [
    "version/agents/checker/agent.json does not make a valid agent.",
    "version/harnesses/planning/options.json: maxSteps must be from 1 to 1000; it is 0.",
    "version/agents/checker/agent.json: maxSteps must be from 1 to 1000; it is -1.",
  ]);
  const badSwarm = structuredClone(result);
  badSwarm.swarms[0].subagents.parallel = 99;
  assert.deepEqual(checkApplied(badSwarm, accepting), ["version/swarms/planning/swarm.json does not make a valid swarm."]);
  const badWorkflow = applied(Object.assign(start(), { workflow: { ...start().workflow, nodes: [...start().workflow.nodes, { id: "Z", kind: "user", label: "Z" }] } }));
  assert.deepEqual(checkApplied(badWorkflow, accepting), ["version/workflow.json does not make a valid workflow."]);
});

test("the diff of two versions", () => {
  const a = start();
  const b = structuredClone(a);
  b.agents.planner.prompt = a.agents.planner.prompt.replace("Keep it short.", "Keep it short and plain.");
  b.agents.reader.agent.effort = "medium";
  b.agents.checker = added("Checker", "Check.\n");
  b.workflow.edges.push({ from: "w", to: "h" });
  assert.equal(diffVersions(a, a), "");
  const diff = diffVersions(a, b);
  assert.match(diff, /^--- \/dev\/null\n\+\+\+ b\/agents\/checker\/agent\.json\n@@ -0,0 \+1,8 @@\n\+\{\n\+  "name": "Checker",/);
  assert.match(diff, /--- \/dev\/null\n\+\+\+ b\/agents\/checker\/prompt\.md\n@@ -0,0 \+1 @@\n\+Check\.\n/);
  assert.match(diff, /--- a\/agents\/planner\/prompt\.md\n\+\+\+ b\/agents\/planner\/prompt\.md\n@@ -1,5 \+1,5 @@\n Read the board first\.\n \n-Keep it short\.\n\+Keep it short and plain\.\n \n Write plainly\.\n/);
  assert.match(diff, /--- a\/agents\/reader\/agent\.json\n\+\+\+ b\/agents\/reader\/agent\.json\n@@ .* @@\n(?: .*\n)*-  "effort": null,\n\+  "effort": "medium",\n/);
  assert.match(diff, /--- a\/workflow\.json\n\+\+\+ b\/workflow\.json\n/);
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
  const result = applied(trained(), given);
  const own = result.harnesses[0].agentOptions[LEAD];
  assert.deepEqual(own["tool-texts"], { toolTexts: leverOf("toolTexts").toRules(TEXTS) });
  assert.deepEqual(own.reminders, { reminders: leverOf("reminders").toRules(REMINDERS) });
  assert.deepEqual(own["output-sanitizer"], { rules: leverOf("sanitizer").toRules(SANITIZER) });
  assert.deepEqual(own["tool-aliases"], { aliases: leverOf("aliases").toRules([OPEN_PAGE]) });
  assert.deepEqual(own["step-limit"], { maxSteps: 60 });
  assert.equal(result.harnesses[0].agentOptions[READER], undefined);
  assert.equal(result.harnesses[0].options["tool-texts"], undefined);
  assert.equal(given.harnesses[0].agentOptions[LEAD]["tool-texts"], undefined);
});

test("version 0 holds each agent's own lever rules, or the place's, and its options keep the rest", () => {
  const given = items();
  const [harness] = given.harnesses;
  harness.options.reminders = { reminders: leverOf("reminders").toRules(REMINDERS) };
  harness.options["tool-texts"] = { toolTexts: [] };
  harness.agentOptions[LEAD]["tool-texts"] = { toolTexts: leverOf("toolTexts").toRules(TEXTS) };
  harness.agentOptions[READER] = { "tool-aliases": { aliases: leverOf("aliases").toRules([OPEN_PAGE]) } };
  // The Reader's version 0 is what it has in the first harness that holds it.
  const version = startVersion({ ...given, agentId: LEAD, prompts: LIBRARY });
  assert.deepEqual(version.agents.planner.toolTexts, TEXTS);
  assert.deepEqual(version.agents.planner.reminders, REMINDERS);
  assert.deepEqual(version.agents.planner.sanitizer, []);
  assert.deepEqual(version.agents.reader.aliases, [OPEN_PAGE]);
  assert.deepEqual(version.agents.reader.reminders, REMINDERS);
  assert.deepEqual(version.agents.planner.agent.options, { "step-limit": { maxSteps: 60 } });
  assert.deepEqual(version.agents.reader.agent.options, {});
  // Applied, version 0 gives the trained agent what it had, and leaves the other as saved.
  const result = applyVersion(given, version, { trainingId: TRAINING, agentId: LEAD, prompts: LIBRARY });
  assert.deepEqual(result.harnesses[0].agentOptions[LEAD].reminders, harness.options.reminders);
  assert.deepEqual(result.harnesses[0].agentOptions[LEAD]["tool-texts"], harness.agentOptions[LEAD]["tool-texts"]);
  assert.deepEqual(result.harnesses[0].agentOptions[READER], harness.agentOptions[READER]);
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
  version.harnesses.planning.options["permission-rules"] = { permissionRules: [{ permission: "open_page", pattern: "*", action: "ask" }] };
  const [placeRule] = checkVersion(version, ids());
  assert.match(placeRule, /^version\/harnesses\/planning\/options\.json: The permission rule open_page \* ask of Planner names open_page/);
  assert.equal(checkVersion(version, ids()).length, 1);
  // A rule for the target's permission decides the alias's calls, and is kept.
  version.harnesses.planning.options["permission-rules"] = { permissionRules: [{ permission: "read", pattern: "pages/secret.md", action: "deny" }] };
  assert.deepEqual(checkVersion(version, ids()), []);
  // Applied, a harness's rule that names another agent's own alias is refused too, in each harness that holds it.
  version.agents.reader.aliases = [structuredClone(OPEN_PAGE)];
  version.harnesses.planning.options["permission-rules"] = { permissionRules: [{ permission: "open_page", pattern: "*", action: "deny" }] };
  const problems = checkApplied(applied(version), { agentFields: (value) => value, optionProblems: () => [] });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /^version\/harnesses\/planning\/options\.json: The permission rule open_page \* deny of Planner names open_page/);
  assert.match(problems[1], /^version\/harnesses\/planning\/options\.json: The permission rule open_page \* deny of Reader names open_page/);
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
  assert.deepEqual(applied(version).harnesses[0].agentOptions[LEAD]["tool-texts"].toolTexts, [
    { tool: "ticket_create", parameter: "", text: "Create one ticket per part of the story." },
    { tool: "ticket_create", parameter: "accepted", text: "Quote the design note's words, keys and numbers." },
  ]);
});
