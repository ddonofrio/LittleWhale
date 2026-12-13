// The predefined catalog: every agent, swarm, harness, and workflow that comes with LittleWhale, its own and other
// projects' (agents/, swarms/, harnesses/, workflows/), refers only to what exists, runs on the engine as saved,
// and the harnesses of other projects hold their project's preset with only the changes listed here.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDefinition } from "../../engine/definition/check.mjs";
import { agentCodes, NAME } from "../../engine/features/agent-definition/rules.mjs";
import { matchPreset } from "../../engine/definition/presets.mjs";
import { features } from "../../engine/features/index.mjs";
import { families } from "../../engine/tools/index.mjs";
import { readBuiltins } from "../builtins.mjs";
import { harnessDefinition } from "../harness-definition.mjs";
import { promptSection } from "../public/agent.js";
import { normalizeHarness } from "../public/harness.js";
import { TOOLS, launchableAgents, normalizeSwarm, requiredTools } from "../public/swarm.js";
import { normalizeWorkflow } from "../public/workflow.js";
import { readPrompt } from "../prompt-library.mjs";
import { migrateToolPaths } from "../tool-consolidation.mjs";
import { readTool } from "../tool-library.mjs";

const [agents, swarms, harnesses, workflows] = await Promise.all(["agents", "swarms", "harnesses", "workflows"].map((kind) => readBuiltins(kind)));
const vendor = (items) => items.filter((item) => item.folder[0] === "Vendor");
const own = (items) => items.filter((item) => item.folder[0] === "LittleWhale");
const PRESET_OF = { "DeepSeek Harness": "deepseek", Kilo: "kilo", "Unsloth Studio": "unsloth" };

// What each vendor harness changes from its project's preset, and why (see each folder's VENDORED.md).
const CHANGES = {
  "DeepSeek Harness": [],
  // PTC: tools are called from programs, and its workflow tool is off.
  "DeepSeek PTC": ["tool-presentation.toolPresentation", "permission-rules.permissionRules"],
  // Minimal: a complete persona (no identity, tool guidance, runtime context, date, instructions, skills), no
  // tool-result pruner, and none of the plan, goal, or question tools.
  "DeepSeek Minimal": [
    "system-prompt-assembly.harnessIdentity",
    "environment-context.environmentBlock",
    "date-time.datePlacement",
    "project-instructions.instructionFiles",
    "tool-guidance.toolGuidance",
    "skills.skillsEnabled",
    "tool-result-pruning.pruneToolResults",
    "user-questions.askUser",
    "plan-mode.planMode",
    "goal-mode.goals",
  ],
  // Pair: one todo in progress at a time.
  "DeepSeek Pair of Coders": ["todo-list.todoParallelInProgress"],
  // Kilo's agents other than Plan do not plan; Plan's review cannot continue here, since a session keeps its agent.
  "Kilo Code": ["plan-mode.planMode"],
  "Kilo Plan": ["plan-mode.planExitChoices"],
  "Kilo Ask": ["permission-rules.permissionRules", "plan-mode.planMode"],
  "Kilo Debug": ["plan-mode.planMode"],
  "Kilo Orchestrator": ["plan-mode.planMode"],
  "Unsloth Studio": [],
};

// What each of LittleWhale's own harnesses changes from the LittleWhale preset, and why (docs/agents.md, "Little
// Coder"). A harness not listed here is not checked against the preset.
const OWN_CHANGES = {
  // Coding turns run longer than the preset's 30 tool rounds, and test suites longer than its 5 minutes. The swarm
  // memory is off: it is kept by swarm id across runs, so it would carry one project's notes into another's.
  "Little Coder": ["step-limit.maxSteps", "tool-call-timeout.toolTimeout", "memory.memoryMode", "swarm-shared-state.memoryNotices"],
  // The same, and plan mode for the planner. Its review hands the plan to Little Coder along a plan arrow ("Start
  // new session"), and plan mode advises rather than restricts, since `subagent` is not a read-only tool and the
  // planner has no tool that changes files.
  "Little Planner": [
    "step-limit.maxSteps",
    "tool-call-timeout.toolTimeout",
    "memory.memoryMode",
    "swarm-shared-state.memoryNotices",
    "plan-mode.planMode",
    "plan-mode.planModeEnforcement",
    "plan-mode.planExitChoices",
  ],
  // Self-Improvement runs unattended on a copy of LittleWhale's own code (docs/self-improvement.md). Its turns are
  // long: a coder's whole change, and a specialist's whole turn as one tool call of the coordinator, who repeats the
  // same call, and a specialist that repeats a call is told so but not made to answer at once: its steps bound it. Nothing asks a person. The project's tools are read from the user's home, and its tests use the
  // loopback interface. Changes start from LittleWhale's source and their branches go back there, ten waiting for review at most. A new conversation
  // starts every cycle, so old ones are not kept forever, and the cycle's state is in files, not the swarm's memory.
  "Self-Improvement": [
    "step-limit.maxSteps",
    "tool-call-timeout.toolTimeout",
    "repeated-calls.repeatIgnore",
    "repeated-calls.repeatForceFinalAfter",
    "memory.memoryMode",
    "swarm-shared-state.memoryNotices",
    "permission-modes.permissionMode",
    "user-questions.askUser",
    "approval-flow.approvalParkSeconds",
    "os-sandbox.sandboxReadScope",
    "network-egress.shellNetwork",
    "pull-requests.upstream",
    "pull-requests.branchPrefix",
    "pull-requests.maxOpen",
    "session-store.retentionDays",
  ],
};

test("every predefined item has a fixed id of its own and a name of its own in its kind", () => {
  const ids = [...agents, ...swarms, ...harnesses, ...workflows].map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const items of [agents, swarms, harnesses, workflows]) {
    const names = items.map((item) => `${item.folder.join("/")}/${item.name}`);
    assert.equal(new Set(names).size, names.length);
  }
});

test("each project has agents, swarms, harnesses, and workflows", () => {
  for (const items of [agents, swarms, harnesses, workflows]) {
    assert.deepEqual([...new Set(vendor(items).map((item) => item.folder[1]))], ["DeepSeek Harness", "Kilo", "Unsloth Studio"]);
  }
});

test("an agent's prompts are in the library, with the sections they name", async () => {
  for (const agent of agents) {
    for (const prompt of agent.prompts) {
      if (prompt.text !== undefined) continue;
      const found = await readPrompt(prompt.path);
      assert.ok(found, `${agent.name}: ${prompt.path} is in the prompt library`);
      if (prompt.section !== undefined) assert.ok(promptSection(found.text, prompt.section), `${agent.name}: ${prompt.path} has the section "${prompt.section}"`);
    }
  }
});

test("an agent's tools are tools the library keeps now, at their current paths", async () => {
  for (const agent of agents) {
    assert.deepEqual(migrateToolPaths(agent.tools), { tools: agent.tools, changes: [] }, `${agent.name}'s tools are current`);
    for (const path of agent.tools) assert.ok(await readTool(path), `${agent.name}: ${path} is in the tool library`);
    assert.equal(new Set(agent.tools).size, agent.tools.length, `${agent.name} lists each tool once`);
  }
});

test("a swarm is kept as saved, and gives its agents every swarm tool they list", () => {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const swarmTools = new Set(Object.values(TOOLS));
  for (const swarm of swarms) {
    const { id, folder, ...stored } = swarm;
    const normalized = normalizeSwarm(stored, new Set(byId.keys()));
    assert.deepEqual(normalized, normalizeSwarm(stored), `${swarm.name}: every agent exists`);
    assert.deepEqual(normalized.agents.map((member) => member.agentId), stored.agents.map((member) => member.agentId), `${swarm.name} keeps its agents`);
    for (const member of normalized.agents) {
      const agent = byId.get(member.agentId);
      const allowed = requiredTools(normalized, agent);
      const withheld = agent.tools.filter((path) => swarmTools.has(path) && !allowed.includes(path));
      assert.deepEqual(withheld, [], `${swarm.name}: ${agent.name} lists only swarm tools the swarm allows`);
    }
  }
});

test("every swarm's launchable agents, its own and other projects', go by distinct readable codes, in the engine and in the Web", () => {
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const checked = new Set();
  for (const swarm of swarms) {
    const { id, folder, ...stored } = swarm;
    const normalized = normalizeSwarm(stored);
    if (!normalized.subagents.enabled) continue;
    const members = normalized.agents.map((member) => byId.get(member.agentId));
    const engine = agentCodes(members);
    const launchable = normalized.subagents.agentIds.filter((agentId) => members.some((agent) => agent.id === agentId));
    const codes = launchable.map((agentId) => engine.get(agentId));
    assert.equal(new Set(codes).size, codes.length, `${swarm.name}: launchable agents have distinct codes (${codes.join(", ")})`);
    for (const code of codes) assert.match(`${code}-1`, NAME, `${swarm.name}: ${code} makes an instance name`);
    assert.deepEqual(launchableAgents(normalized, members).map((entry) => entry.code), codes, `${swarm.name}: the Web shows the engine's codes`);
    checked.add(folder.join("/"));
  }
  assert.ok([...checked].some((folder) => folder.startsWith("Vendor/Kilo")), "the Kilo swarms are checked");
});

test("a harness runs swarms that exist and is a definition the engine accepts as saved", () => {
  const provider = { id: "11111111-1111-4111-8111-111111111111", kind: "custom", name: "Local", baseURL: "http://127.0.0.1:1/v1", apiKey: "", api: "openai" };
  // Each agent is given a model, as the user does after duplicating it.
  const runnable = agents.map((agent) => ({ ...agent, models: [{ providerId: provider.id, modelId: "model", name: "model", vendor: "", effort: null }] }));
  const toolIds = new Map(families.flatMap((family) => family.tools.map((tool) => tool.id)).map((toolId) => [toolId, toolId]));
  for (const harness of harnesses) {
    const { id, folder, ...stored } = harness;
    assert.ok(stored.swarmIds.length && stored.swarmIds.every((swarmId) => swarms.some((swarm) => swarm.id === swarmId)), `${harness.name}'s swarms exist`);
    const saved = { id, ...normalizeHarness(stored) };
    const paths = new Map();
    for (const agent of runnable) for (const path of agent.tools) paths.set(path, path.split("/").at(-1).replace(/\.json$/, "").replaceAll("-", "_"));
    const { definition } = harnessDefinition({ harness: saved, swarms, agents: runnable, providers: [provider], prompts: new Map(), toolIds: new Map([...paths, ...toolIds]), features: features.map((feature) => ({ id: feature.id, options: feature.options })) });
    assert.deepEqual(checkDefinition(definition, { features, families }).problems, [], `${harness.name} is accepted by the engine`);
  }
});

test("a vendor harness holds its project's preset, with only the changes its variant makes", () => {
  for (const harness of vendor(harnesses)) {
    const preset = PRESET_OF[harness.folder[1]];
    const { changed } = matchPreset(features, harness.options, preset);
    assert.deepEqual(
      changed.map(({ featureId, optionId }) => `${featureId}.${optionId}`).sort(),
      [...(CHANGES[harness.name] ?? ["(not listed in CHANGES)"])].sort(),
      `${harness.name}: what differs from the ${preset} preset`,
    );
  }
});

test("a workflow is kept as saved, and its harnesses exist", () => {
  const harnessIds = new Set(harnesses.map((harness) => harness.id));
  for (const workflow of workflows) {
    const { id, folder, ...stored } = workflow;
    assert.deepEqual(normalizeWorkflow(stored, { harnessIds }), normalizeWorkflow(stored), `${workflow.name}: every harness exists`);
    assert.deepEqual(normalizeWorkflow(stored).edges, stored.edges, `${workflow.name} keeps its arrows`);
  }
});

test("every vendor agent runs in a swarm, every swarm in a harness, every harness in a workflow", () => {
  for (const agent of vendor(agents)) assert.ok(swarms.some((swarm) => swarm.agents.some((member) => member.agentId === agent.id)), `${agent.name} is in a swarm`);
  for (const swarm of vendor(swarms)) assert.ok(harnesses.some((harness) => harness.swarmIds.includes(swarm.id)), `${swarm.name} is in a harness`);
  for (const harness of vendor(harnesses)) assert.ok(workflows.some((workflow) => workflow.nodes.some((node) => node.harnessId === harness.id)), `${harness.name} is in a workflow`);
});

test("LittleWhale's own harnesses hold the LittleWhale preset, with only the changes listed", () => {
  for (const harness of own(harnesses).filter((item) => OWN_CHANGES[item.name])) {
    const { changed } = matchPreset(features, harness.options, "littlewhale");
    assert.deepEqual(changed.map(({ featureId, optionId }) => `${featureId}.${optionId}`).sort(), [...OWN_CHANGES[harness.name]].sort(), `${harness.name}: what differs from the littlewhale preset`);
  }
});

test("every agent of LittleWhale's own runs in a swarm, every swarm in a harness, every harness in a workflow", () => {
  for (const agent of own(agents)) assert.ok(swarms.some((swarm) => swarm.agents.some((member) => member.agentId === agent.id)), `${agent.name} is in a swarm`);
  for (const swarm of own(swarms)) assert.ok(harnesses.some((harness) => harness.swarmIds.includes(swarm.id)), `${swarm.name} is in a harness`);
  for (const harness of own(harnesses)) assert.ok(workflows.some((workflow) => workflow.nodes.some((node) => node.harnessId === harness.id)), `${harness.name} is in a workflow`);
});
