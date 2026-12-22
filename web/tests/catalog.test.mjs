// The predefined catalog: every agent, swarm, harness, and workflow that comes with LittleWhale, its own and other
// projects' (agents/, swarms/, harnesses/, workflows/), refers only to what exists, runs on the engine as saved,
// and the harnesses of other projects hold their project's preset with only the changes listed here.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isAbsolute } from "node:path";
import { checkDefinition } from "../../engine/definition/check.mjs";
import { agentCodes, NAME } from "../../engine/features/agent-definition/rules.mjs";
import { matchPreset } from "../../engine/definition/presets.mjs";
import { features } from "../../engine/features/index.mjs";
import { resolvePlace, SOURCE_ROOT as ENGINE_SOURCE } from "../../engine/features/pull-requests/settings.mjs";
import { families } from "../../engine/tools/index.mjs";
import { readBuiltins, SOURCE_ROOT } from "../builtins.mjs";
import { harnessDefinition } from "../harness-definition.mjs";
import { promptSection } from "../public/agent.js";
import { DEFAULT_ACTORS, DEFAULT_COLUMNS, DEFAULT_SETTINGS, normalizeBoard } from "../public/board.js";
import { normalizeHarness } from "../public/harness.js";
import { TOOLS, launchableAgents, launchIds, normalizeSwarm, requiredTools } from "../public/swarm.js";
import { normalizeWorkflow } from "../public/workflow.js";
import { readPrompt } from "../prompt-library.mjs";
import { migrateToolPaths } from "../tool-consolidation.mjs";
import { readTool } from "../tool-library.mjs";

const [agents, swarms, harnesses, workflows, boards] = await Promise.all(["agents", "swarms", "harnesses", "workflows", "boards"].map((kind) => readBuiltins(kind)));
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

// What the harness of every team of a Kanban board changes from the LittleWhale preset (boards/littlewhale/README.md).
// A board's team runs unattended: nothing asks a person, and the few calls that would still ask are refused after the
// shortest wait. A lead launches the same collaborator with the same brief more than once, and reads the board again after
// it changed it, so neither call counts as a repeat, nor is ever taken away. A tool call
// may last an hour, long enough for a collaborator's whole turn or a project's test suite. The project's tools (node, pnpm)
// are often installed in the user's home, and its tests start servers on the loopback interface. Each team's agents
// that run git in a ticket's linked worktree commit there (os-sandbox gitWorktreeCommits, per agent, checked below).
// Left as the preset has them: the swarm's memory in its facts mode with notices (the team's logbook), and sessions
// kept with no time limit, since a ticket may wait in Feedback or User review for as long as the person takes and
// its saved session must still be there to resume.
const BOARD_TEAM = [
  "tool-call-timeout.toolTimeout",
  "repeated-calls.repeatIgnore",
  "permission-modes.permissionMode",
  "user-questions.askUser",
  "approval-flow.approvalParkSeconds",
  "os-sandbox.sandboxReadScope",
  "network-egress.shellNetwork",
];
// The teams that only read (viability, the architect, the product manager) work in the board's directory itself,
// whose git folder they may not change.
const READS_ONLY = "os-sandbox.gitReadOnly";

// The execution limits Mini Coder's harness sets to no limit.
const MINI_CODER_FREE = [
  "step-limit.maxSteps",
  "tool-call-caps.maxFruitlessSteps",
  "text-tool-calls.maxTextCallsPerStep",
  "malformed-call-breaker.malformedCallLimit",
  "output-token-cap.maxOutputTokens",
  "output-cut-recovery.lengthContinuations",
  "abnormal-finish.emptyResponseRetries",
  "model-request-retry.modelRetries",
  "model-request-retry.retryAfterMaxMs",
  "stream-timeouts.stallRetries",
  "offline-wait.offlineWait",
  "compaction-triggers.overflowRetries",
  "compaction-limits-and-refusals.compactionAttempts",
  "process-environment.cpuSeconds",
  "goal-mode.goalMaxRounds",
  "goal-mode.goalStallRounds",
  "scheduling.maxWakeupsPerSession",
  "scheduling.unattendedRunTimeoutSeconds",
  "smart-planner.plannerTimeoutMinutes",
];

// What each of LittleWhale's own harnesses changes from the LittleWhale preset, and why (docs/agents.md, "Mini
// Coder"). A harness not listed here is not checked against the preset.
const OWN_CHANGES = {
  // It works for hours unattended, so nothing that ends, refuses, or cuts the work by a count or by elapsed time has a
  // value (MINI_CODER_FREE), but for the compactions at which a subagent's work goes back to be divided, the preset's. A single tool call may last an hour (a launch is no such call: it has no limit), and an
  // answer that never starts or falls silent is asked for again after an hour, so that neither hangs an agent forever. A thought is as long as the model makes it. The lead
  // has one tool to work with, the launch, so it is never taken away. Receipts for old arguments are off: the token budget
  // subtracts their saving twice (tool-argument-elision's README, Limits), so in a long turn the context would fill
  // unseen; the checkpoint frees the same room. The swarm memory is off: it is kept by swarm id across
  // runs, so it would carry one project's notes into another's. Each agent has a planner and is told how long its task
  // takes, and a finished collaborator is not continued: every need gets a fresh one.
  "Mini Coder": [
    ...MINI_CODER_FREE,
    "tool-call-caps.toolCaps",
    "reasoning.windowThinkingBudget",
    "repeated-calls.repeatIgnore",
    "tool-argument-elision.elideToolArguments",
    "tool-call-timeout.toolTimeout",
    // A command has no time limit: the agent looks in on one that takes long.
    "long-commands.longCommands",
    "stream-timeouts.firstTokenTimeout",
    "stream-timeouts.stallTimeout",
    // Its checker takes one picture after another, and each drop of the old ones makes the model read all of it again.
    "media-in-context.maxImagesInContext",
    "memory.memoryMode",
    "swarm-shared-state.memoryNotices",
    // Its agents use a shell as a coder does: what the OS sandbox keeps inside the folder is not refused a second time
    // by the command's text, ps and kill work for the run's own processes, and global installs land in its own home.
    "os-sandbox.ownShell",
    "process-environment.ownInstalls",
    "shell-command-policy.commandBlocklist",
    "shell-command-policy.blockedCommands",
    "shell-command-policy.codeSafetyScreen",
    // Each refusal says what to do instead.
    "nudges.toolErrorNudge",
    // Nothing asks a person during the work: it runs unattended for hours, under the OS sandbox. What still needs
    // approval is decided by the agent that launched the one that asks.
    "approval-flow.approvalsDecidedBy",
    "permission-modes.permissionMode",
    "permission-rules.sensitivePaths",
    "browser-agent-policy.browserPermissions",
    "browser-agent-policy.browserHistory",
    // Its commands reach the servers the project runs on this computer.
    "network-egress.shellNetwork",
    "smart-planner.smartPlanner",
    "task-chronometer.taskChronometer",
    "subagents.resumeChild",
    // Every agent launches agents of its own, one at a time: the lead its collaborators, and each of them one level more.
    "subagents.maxDepth",
    "subagents.parallelScope",
  ],
  // The teams whose agents commit run git with LittleWhale as the committer (process-environment extraEnv): their
  // private home has no git identity, and the author is the one each call's first message names.
  ...Object.fromEntries(["Developer", "QA", "Documentation", "Merge"].map((name) => [name, [...BOARD_TEAM, "process-environment.extraEnv"]])),
  ...Object.fromEntries(["Peer Review", "Design Review", "Security Review"].map((name) => [name, BOARD_TEAM])),
  ...Object.fromEntries(["Viability", "Architect", "Product"].map((name) => [name, [...BOARD_TEAM, READS_ONLY]])),
};

test("every predefined item has a fixed id of its own and a name of its own in its kind", () => {
  const ids = [...agents, ...swarms, ...harnesses, ...workflows, ...boards].map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const items of [agents, swarms, harnesses, workflows, boards]) {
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

test("Mini Coder has no execution limit: its swarm launches as many subagents as it needs, and no agent of its harness has a limit of its own", () => {
  const swarm = swarms.find((item) => item.name === "Mini Coder");
  assert.equal(swarm.subagents.serial, null);
  assert.equal(swarm.subagents.parallel, 1, "one at a time: another launch waits, and is not refused");
  const { options, agentOptions } = harnesses.find((item) => item.name === "Mini Coder");
  for (const path of MINI_CODER_FREE) {
    const [feature, option] = path.split(".");
    assert.equal(options[feature][option], null, path);
    for (const [agentId, own] of Object.entries(agentOptions)) assert.equal(own[feature]?.[option], undefined, `${agentId}: ${path}`);
  }
  assert.deepEqual(options["tool-call-caps"].toolCaps, []);
});

test("every agent of Mini Coder can launch, one at a time and down to two levels: the lead anyone, and a collaborator only what does no more than it may", () => {
  const swarm = swarms.find((item) => item.name === "Mini Coder");
  const { options } = harnesses.find((item) => item.name === "Mini Coder");
  const members = swarm.agents.map(({ agentId }) => agents.find((agent) => agent.id === agentId));
  for (const agent of members) assert.ok(agent.tools.includes("littlewhale/agents/subagent.json"), `${agent.name} has the launch tool`);
  assert.deepEqual(Object.fromEntries(members.map((agent) => [agent.name, launchIds(swarm, agent).map((id) => members.find((each) => each.id === id).name)])), {
    "Mini Coder": ["Mini Scout", "Mini Builder", "Mini Checker"],
    "Mini Scout": ["Mini Scout"],
    "Mini Builder": ["Mini Scout", "Mini Builder"],
    "Mini Checker": ["Mini Checker"],
  });
  const { maxDepth, parallelScope, childContext, subagentResult, resumeChild } = options.subagents;
  assert.deepEqual({ maxDepth, parallelScope, childContext, subagentResult, resumeChild }, { maxDepth: 2, parallelScope: "caller", childContext: "fresh", subagentResult: "foreground", resumeChild: false });
});

test("an agent that says whom it may launch names agents one of its swarms lets be launched", () => {
  for (const agent of agents.filter((item) => item.launches)) {
    const offered = swarms.filter((swarm) => swarm.agents.some((member) => member.agentId === agent.id)).flatMap((swarm) => launchIds(swarm, {}));
    for (const id of agent.launches) assert.ok(offered.includes(id), `${agent.name}: ${id}`);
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

// The predefined Kanban boards (boards/littlewhale/) and the teams they run, each found from a board's actors.
const TEAM_IDS = ["viability", "architect", "developer", "reviewer", "qa", "designer", "security", "writer", "merger"];
/** The teams that only read: they work in the board's directory itself, with its git folder read-only. */
const READING_TEAMS = ["viability", "architect", "pm"];
const BOARD_LEAD = "littlewhale/agents/kanban/board-lead.md";
// The tools of the boards' teams (teams.md in the design, boards/littlewhale/README.md), by short name.
const TOOL = {
  read: "vendor/deepseek-harness/files/read.json",
  glob: "vendor/deepseek-harness/files/glob.json",
  grep: "vendor/deepseek-harness/files/grep.json",
  edit: "vendor/deepseek-harness/files/edit.json",
  write: "vendor/deepseek-harness/files/write.json",
  bash: "vendor/deepseek-harness/shell/bash.json",
  todo: "vendor/deepseek-harness/planning/todo-write.json",
  search: "vendor/deepseek-harness/web/web-search.json",
  fetch: "vendor/deepseek-harness/web/web-fetch.json",
  subagent: TOOLS.subagent,
  memoryRead: TOOLS.memoryRead,
  memoryWrite: TOOLS.memoryWrite,
  navigate: "littlewhale/web/browser-navigate.json",
  snapshot: "vendor/unsloth-studio/web/browser-snapshot.json",
  click: "vendor/unsloth-studio/web/browser-click.json",
  type: "vendor/unsloth-studio/web/browser-type.json",
  drag: "vendor/unsloth-studio/web/browser-drag.json",
  pressKey: "littlewhale/web/browser-press-key.json",
  evaluate: "vendor/unsloth-studio/web/browser-evaluate.json",
};
const READER = ["read", "glob", "grep"];
/** The engine's browser, as few tools as meet a page as a person does: open, read, click, type, drag, press a key, and ask the page what is not text. */
const BROWSER = ["navigate", "snapshot", "click", "type", "drag", "pressKey", "evaluate"];
const SEARCHER = ["search", "fetch"];
const CHANGER = [...READER, "edit", "write", "bash", "todo"];
const MEMORY = ["memoryRead", "memoryWrite"];
/** Every lead with collaborators: it launches them, keeps its todo list and the team's logbook, and nothing else. */
const LEAD_TOOLS = ["subagent", "todo", ...MEMORY];
/** A team of one, and a collaborator: exactly the tools of its task. */
const OWN_TOOLS = {
  "Peer Reviewer": [...READER, "bash", ...MEMORY],
  "Design Reviewer": [...READER, "bash", ...BROWSER, ...MEMORY],
  "Security Reviewer": [...READER, "bash", ...MEMORY],
  "Technical Writer": [...CHANGER, ...MEMORY],
  Merger: [...CHANGER, ...MEMORY],
  "Problem Checker": [...READER, "bash"],
  "Intent Checker": READER,
  "Value Checker": [...READER, ...SEARCHER],
  "Junior Product Manager": ["read", ...SEARCHER],
  "Project Reader": READER,
  "Code Scout": READER,
  "Development Planner": READER,
  "QA Planner": READER,
  "Security Adviser": READER,
  "Design Adviser": [...SEARCHER, ...READER],
  "Technical Product Manager": [...READER, "bash"],
  Coder: CHANGER,
  "Test Writer": [...CHANGER, ...BROWSER],
  "Work Checker": [...READER, "bash", ...BROWSER],
};
/** The collaborator that checks a ticket's work where it was built: it runs the project's commands, and its git folder is read-only in every team. */
const CHECKER = "Work Checker";
const toolsOf = (names) => names.map((name) => TOOL[name]).sort();
/** What a board team's harness may set for one agent: its role, its step limit, its commits from a worktree, (the Work Checker's) a read-only git folder, and (a page checker's) scripts in its own pages. */
const AGENT_OPTIONS = ["agent-definition.agentMode", "step-limit.maxSteps", "step-limit.stepsLeftNotice", "os-sandbox.gitWorktreeCommits", "os-sandbox.gitReadOnly", "browser-agent-policy.browserFileScripts"];
/** The agents that meet a page of their folder in the browser, and may ask it with a script. */
const PAGE_CHECKERS = ["Test Writer", "Design Reviewer", "Work Checker"];

/** A board's team: its workflow, the workflow's one harness, the harness's swarm, its lead, and the lead's collaborators. */
function teamOf(workflowId) {
  const workflow = workflows.find((item) => item.id === workflowId);
  const harnessNodes = workflow.nodes.filter((node) => node.kind === "harness");
  const harness = harnesses.find((item) => item.id === harnessNodes[0]?.harnessId);
  const swarm = swarms.find((item) => item.id === harness?.swarmIds[0]);
  const member = (agentId) => agents.find((agent) => agent.id === agentId);
  const lead = member(swarm?.agents.find((item) => item.startOnLaunch)?.agentId);
  const helpers = swarm?.subagents.enabled ? swarm.subagents.agentIds.map(member) : [];
  return { workflow, harnessNodes, harness, swarm, lead, helpers, agents: [lead, ...helpers] };
}
const memoryOf = (swarm, agent) => swarm.agents.find((item) => item.agentId === agent.id).memory;
const boardTeams = () => boards.flatMap((board) => board.actors.filter((actor) => actor.kind === "team").map((actor) => ({ board, actor, ...teamOf(actor.workflowId) })));

test("the predefined boards are Software development and Self-Improvement, which the board's rules accept with the default actors, each team on a workflow that exists", () => {
  assert.deepEqual(boards.map((board) => board.name).sort(), ["Self-Improvement", "Software development"]);
  const workflowIds = new Set(workflows.map((workflow) => workflow.id));
  for (const stored of boards) {
    const { board, problems } = normalizeBoard(stored, { workflowIds });
    assert.deepEqual(problems, [], `${stored.name}: the rules accept it`);
    const withoutWorkflows = (actors) => actors.map(({ workflowId, ...actor }) => actor);
    const expected = DEFAULT_ACTORS.filter((actor) => actor.id !== "pm" || stored.name === "Self-Improvement");
    assert.deepEqual(withoutWorkflows(board.actors), withoutWorkflows(expected), `${stored.name}: the actors of a development board`);
    assert.deepEqual(board.columns, DEFAULT_COLUMNS, `${stored.name}: the ten columns`);
    assert.equal(board.settings.humanInTheLoop, true, `${stored.name}: the person approves every story`);
    assert.equal(board.settings.concurrency, DEFAULT_SETTINGS.concurrency, `${stored.name}: as many teams at work at once as a new board has`);
    assert.doesNotMatch(JSON.stringify(stored), /reject/i, `${stored.name}: a team asks, it never rejects`);
    for (const actor of board.actors.filter((item) => item.kind === "team")) assert.ok(workflowIds.has(actor.workflowId), `${stored.name}: ${actor.name} runs a predefined workflow`);
  }
  const development = boards.find((board) => board.name === "Software development");
  assert.equal(development.source.folder, "", "Software development: the person chooses its directory");
  assert.deepEqual(development.actors.find((actor) => actor.id === "human").creates, ["backlog"], "Software development: the person creates stories in Backlog");
  const improvement = boards.find((board) => board.name === "Self-Improvement");
  assert.equal(improvement.source.folder, "<source>", "Self-Improvement: it works on LittleWhale's own source");
  assert.equal(improvement.actors.find((actor) => actor.id === "pm").whenIdle, true, "Self-Improvement: the product team is woken when it has nothing open");
  assert.equal(improvement.source.setup, "npm run setup", "Self-Improvement: each work folder is a fresh checkout of LittleWhale, set up as DEVELOPMENT.md says");
  assert.equal(improvement.settings.reviewLimit, 5, "Self-Improvement: at most five stories wait for the person");
  for (const id of TEAM_IDS) {
    assert.equal(improvement.actors.find((actor) => actor.id === id).workflowId, development.actors.find((actor) => actor.id === id).workflowId, `${id}: the same team on both boards`);
  }
});

test("every team of a predefined board is a workflow shaped User, its harness, and an end, so that its run finishes", () => {
  assert.ok(boardTeams().length >= TEAM_IDS.length + 1, "the boards have their teams");
  for (const { actor, workflow, harnessNodes, harness, swarm, lead } of boardTeams()) {
    const name = `${actor.id} (${workflow?.name})`;
    assert.ok(workflow, `${actor.id}: its workflow exists`);
    assert.equal(harnessNodes.length, 1, `${name}: one harness`);
    const start = workflow.nodes.find((node) => node.id === workflow.startId);
    assert.equal(start?.kind, "user", `${name}: it starts at a user`);
    const out = (node) => workflow.edges.filter((edge) => edge.from === node.id);
    assert.deepEqual(out(start).map((edge) => edge.to), [harnessNodes[0].id], `${name}: the user's one arrow goes to the harness`);
    const ends = out(harnessNodes[0]).map((edge) => workflow.nodes.find((node) => node.id === edge.to));
    assert.equal(ends.length, 1, `${name}: the harness has one arrow out`);
    assert.ok(ends[0].kind === "user" && ends[0].id !== start.id && out(ends[0]).length === 0, `${name}: the harness's arrow goes to an end, a user with no arrow out`);
    assert.equal(workflow.nodes.length, 3, `${name}: nothing else`);
    assert.ok(harness && swarm && lead, `${name}: its harness, swarm, and lead exist`);
    assert.equal(harness.swarmIds.length, 1, `${name}: its harness runs one swarm`);
  }
});

test("a board team's lead with collaborators only launches them and keeps the team's logbook; a team of one has its own tools; a collaborator has only its task's", () => {
  for (const { actor, swarm, lead, helpers } of boardTeams()) {
    const prompts = lead.prompts.filter((prompt) => prompt.path === BOARD_LEAD).map((prompt) => prompt.section);
    assert.ok([TOOLS.memoryRead, TOOLS.memoryWrite].every((path) => lead.tools.includes(path)), `${actor.id}: ${lead.name} has the memory tools`);
    assert.equal(memoryOf(swarm, lead).episodic, "readwrite", `${actor.id}: ${lead.name} reads and writes the logbook`);
    assert.equal(lead.prompts[0].path.startsWith("littlewhale/agents/"), true, `${actor.id}: ${lead.name}'s own prompt comes first`);
    if (helpers.length) {
      assert.deepEqual([...lead.tools].sort(), toolsOf(LEAD_TOOLS), `${actor.id}: ${lead.name}, a lead with collaborators, has only the subagent tool, its todo list, and the memory tools`);
      assert.deepEqual(prompts, ["Your board", "Asking a collaborator"], `${actor.id}: ${lead.name} is told of the board and of how to ask a collaborator`);
    } else {
      assert.ok(OWN_TOOLS[lead.name], `${actor.id}: ${lead.name}, a team of one, has its tools listed in OWN_TOOLS`);
      assert.deepEqual([...lead.tools].sort(), toolsOf(OWN_TOOLS[lead.name]), `${actor.id}: ${lead.name}, a team of one, has exactly its task's tools and the memory tools`);
      assert.deepEqual(prompts, ["Your board"], `${actor.id}: ${lead.name} is told of the board`);
    }
    for (const helper of helpers) {
      assert.ok(helper, `${actor.id}: every collaborator exists`);
      assert.ok(OWN_TOOLS[helper.name], `${actor.id}: ${helper.name}, a collaborator, has its tools listed in OWN_TOOLS`);
      assert.deepEqual([...helper.tools].sort(), toolsOf(OWN_TOOLS[helper.name]), `${actor.id}: ${helper.name}, a collaborator, has exactly its task's tools`);
      assert.equal(memoryOf(swarm, helper).episodic, "read", `${actor.id}: ${helper.name} reads the logbook`);
      assert.ok(helper.toolDescription, `${actor.id}: ${helper.name} says what it does to the lead that launches it`);
      assert.equal(helper.prompts.some((prompt) => prompt.path === BOARD_LEAD), false, `${actor.id}: ${helper.name} is not told of the board`);
      assert.equal(helper.tools.includes(TOOL.subagent), false, `${actor.id}: ${helper.name}, a collaborator, has no collaborators of its own`);
    }
  }
});

test("every agent of the boards' teams is in a team: a lead, or a collaborator its lead's swarm launches, and the lead's prompt names each of its collaborators and no other", async () => {
  const teams = boardTeams();
  for (const agent of own(agents).filter((item) => item.folder.join("/") === "LittleWhale/Kanban")) {
    const inTeam = teams.some(({ lead, helpers }) => lead.id === agent.id || helpers.some((helper) => helper?.id === agent.id));
    assert.ok(inTeam, `${agent.name} is a lead of a board's team or a collaborator one launches`);
  }
  const collaborators = new Set(teams.flatMap(({ helpers }) => helpers.map((helper) => helper.name)));
  for (const { actor, swarm, lead, helpers } of teams) {
    assert.deepEqual(swarm.agents.map((member) => member.agentId).sort(), [lead, ...helpers].map((agent) => agent.id).sort(), `${actor.id}: the swarm holds its lead and the collaborators it launches, and no one else`);
    const { text } = await readPrompt(lead.prompts[0].path);
    for (const name of collaborators) {
      const launches = helpers.some((helper) => helper.name === name);
      assert.equal(text.includes(name), launches, `${actor.id}: ${lead.name}'s prompt ${launches ? "names its collaborator" : "names no agent its swarm does not launch, such as"} ${name}`);
    }
  }
});

test("every agent of a board's team has its own step limit and notice, and runs git only as its team may", () => {
  for (const { actor, harness, agents: members } of boardTeams()) {
    const reads = READING_TEAMS.includes(actor.id);
    assert.deepEqual(Object.keys(harness.agentOptions).sort(), members.map((agent) => agent.id).sort(), `${actor.id}: options are given to the team's agents only`);
    for (const agent of members) {
      const own = harness.agentOptions[agent.id] ?? {};
      const set = Object.entries(own).flatMap(([featureId, options]) => Object.keys(options).map((optionId) => `${featureId}.${optionId}`));
      assert.deepEqual(set.filter((key) => !AGENT_OPTIONS.includes(key)), [], `${actor.id}: ${agent.name}'s own options are only its role, its step limit, and its worktree commits`);
      const readOnly = own["os-sandbox"]?.gitReadOnly ?? harness.options["os-sandbox"].gitReadOnly;
      assert.equal(readOnly, reads || agent.name === CHECKER, `${actor.id}: ${agent.name} has the git folder read-only exactly in a team that only reads, and the Work Checker in every team`);
      const { maxSteps, stepsLeftNotice } = own["step-limit"] ?? {};
      assert.ok(Number.isInteger(maxSteps) && Number.isInteger(stepsLeftNotice) && stepsLeftNotice < maxSteps, `${actor.id}: ${agent.name} has its own step limit and its notice`);
      const runsGit = agent.tools.includes("vendor/deepseek-harness/shell/bash.json");
      assert.equal(own["os-sandbox"]?.gitWorktreeCommits ?? false, runsGit && !readOnly, `${actor.id}: ${agent.name} commits from its worktree exactly when it runs git in a team that commits`);
      // Whatever is written in a folder that is not committed is lost when the call ends: an agent that cannot commit only reads.
      const writes = [TOOL.edit, TOOL.write].some((path) => agent.tools.includes(path));
      if (writes) assert.equal(own["os-sandbox"]?.gitWorktreeCommits, true, `${actor.id}: ${agent.name} writes files, so it commits them from its worktree`);
    }
  }
});

test("the page checkers may run a script in a page of their own folder, in every team they are in, and no other agent may", () => {
  let checkers = 0;
  for (const { actor, harness, agents: members } of boardTeams()) {
    // Every kanban harness writes the preset's block; the Product harness (self-improvement/product.json) does not
    // hold the option yet, and the preset-match test asks it to.
    const scripts = harness.options["browser-agent-policy"].browserFileScripts;
    if (actor.id === "pm") assert.notEqual(scripts, "allow", `${actor.id}: the harness keeps the preset's block`);
    else assert.equal(scripts, "block", `${actor.id}: the harness keeps the preset's block`);
    for (const agent of members) {
      const own = harness.agentOptions[agent.id]?.["browser-agent-policy"]?.browserFileScripts;
      const checker = PAGE_CHECKERS.includes(agent.name);
      if (checker) checkers += 1;
      assert.equal(own, checker ? "allow" : undefined, `${actor.id}: ${agent.name} ${checker ? "runs scripts in its own pages" : "keeps the harness's block"}`);
      assert.equal(agent.tools.includes(TOOL.evaluate), checker, `${actor.id}: ${agent.name} has browser_evaluate exactly when it checks pages`);
    }
  }
  assert.ok(checkers >= 5, `the page checkers are in their teams (${checkers})`);
});

test("every team that creates tickets has a collaborator that runs the project's commands and changes no file, or runs them itself", () => {
  const creating = ["architect", "developer", "qa", "designer", "security", "pm"];
  const runs = (agent) => agent.tools.includes(TOOL.bash);
  const changes = (agent) => [TOOL.edit, TOOL.write].some((path) => agent.tools.includes(path));
  for (const { actor, lead, helpers } of boardTeams().filter((team) => creating.includes(team.actor.id))) {
    if (helpers.length) assert.ok(helpers.some((helper) => runs(helper) && !changes(helper)), `${actor.id}: a collaborator of ${lead.name} runs commands and changes no file`);
    else assert.ok(runs(lead), `${actor.id}: ${lead.name}, a team of one, runs commands itself`);
  }
  // The Work Checker is that collaborator wherever the lead's other collaborators write or cannot run anything.
  for (const { actor, helpers } of boardTeams().filter((team) => ["architect", "developer", "qa"].includes(team.actor.id))) {
    assert.ok(helpers.some((helper) => helper.name === CHECKER), `${actor.id}: the team has the Work Checker`);
  }
});

test("every agent's name and descriptions fit what the server takes", () => {
  // web/server.mjs: a name of at most 80 characters, a description of 500, a description for agents of 1000.
  for (const agent of agents) {
    assert.ok(agent.name.length <= 80, `${agent.name}: the name fits`);
    assert.ok((agent.description ?? "").length <= 500, `${agent.name}: the description fits (${agent.description?.length})`);
    assert.ok((agent.toolDescription ?? "").length <= 1000, `${agent.name}: the description for agents fits (${agent.toolDescription?.length})`);
  }
});

test("the Self-Improvement board's directory, <source>, is LittleWhale's own source as the engine resolves a place", () => {
  // The server resolves a board's directory with the pull-requests feature's resolvePlace, for the predefined board
  // and for every copy of it, which keeps the "<source>" it was copied with.
  const improvement = boards.find((board) => board.name === "Self-Improvement");
  const folder = resolvePlace(improvement.source.folder, { home: "/nowhere" }, "/nowhere");
  assert.ok(isAbsolute(folder), "it resolves to an absolute folder");
  assert.equal(folder, SOURCE_ROOT.replace(/[\\/]+$/, ""), "it is the folder the server runs from");
  assert.equal(folder, ENGINE_SOURCE);
});

test("Self-Improvement is the board alone: the earlier workflow's items are gone, and the board's Product team is listed", () => {
  const all = [...agents, ...swarms, ...harnesses, ...workflows];
  // The earlier Self-Improvement workflow, its harness and swarm, and its six agents, by their ids and names.
  for (const prefix of ["1e0a0150", "1e0a0151", "1e0a0152", "1e0a0153", "1e0a0154", "1e0a0155", "1e0a0160", "1e0a0170", "1e0a0180"]) {
    assert.ok(!all.some((item) => item.id.startsWith(prefix)), `no item has the id ${prefix}-…`);
  }
  for (const name of ["Improvement Coordinator", "Idea Scout", "PR Checker", "Idea Judge", "TDD Coder", "QA Tester"]) assert.ok(!agents.some((agent) => agent.name === name), name);
  for (const items of [swarms, harnesses, workflows]) assert.ok(!items.some((item) => item.name === "Self-Improvement"), "no swarm, harness, or workflow is named Self-Improvement");
  // The Product team stays, in the Self-Improvement folder, and the board runs it.
  const inFolder = (items) => items.filter((item) => item.folder.join("/") === "LittleWhale/Self-Improvement").map((item) => item.name).sort();
  assert.deepEqual(inFolder(agents), ["Junior Product Manager", "Product Manager", "Technical Product Manager"]);
  for (const items of [swarms, harnesses, workflows]) assert.deepEqual(inFolder(items), ["Product"]);
  const product = workflows.find((workflow) => workflow.name === "Product");
  assert.equal(boards.find((board) => board.name === "Self-Improvement").actors.find((actor) => actor.id === "pm").workflowId, product.id);
});
