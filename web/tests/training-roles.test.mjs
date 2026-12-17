// The three roles an agent training calls, each an agent in its own harness and workflow: the Matter Lister, the
// judge, and the adjuster (web/training-roles.mjs, agents/littlewhale/training/, and the items beside it).
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { matchPreset } from "../../engine/definition/presets.mjs";
import { decide as environmentDecision } from "../../engine/features/environment/rule.mjs";
import { features } from "../../engine/features/index.mjs";
import { baseTable } from "../../engine/features/permission-modes/rule.mjs";
import { decide as ruleDecision, hiddenTools } from "../../engine/features/permission-rules/rule.mjs";
import { families } from "../../engine/tools/index.mjs";
import { readBuiltins } from "../builtins.mjs";
import { readPrompt } from "../prompt-library.mjs";
import { readTool } from "../tool-library.mjs";
import { importDsh } from "../../engine/runtime/dsh.mjs";
import {
  ADJUSTER_SCHEMA,
  MATTERS_SCHEMA,
  NAMES_SCHEMA,
  ROLES,
  adjusterFirstMessage,
  adjusterRoundMessage,
  judgeMessage,
  judgeSchema,
  judgementFrom,
  mattersMessage,
  namesMessage,
  namesRefusal,
  prepareJudgeFolder,
  prepareMattersFolder,
  withSchema,
} from "../training-roles.mjs";

const [agents, swarms, harnesses, workflows] = await Promise.all(["agents", "swarms", "harnesses", "workflows"].map((kind) => readBuiltins(kind)));
const { assertObjectJsonSchema, validateJsonSchemaValue } = await importDsh("core/tools/lib/index.js");
const DECLARATIONS = new Map(families.flatMap((family) => family.tools).map((tool) => [tool.id, tool]));

/** A role's items, found by the ids ROLES gives. */
function itemsOf(role) {
  const ids = ROLES[role];
  return {
    agent: agents.find((item) => item.id === ids.agentId),
    swarm: swarms.find((item) => item.id === ids.swarmId),
    harness: harnesses.find((item) => item.id === ids.harnessId),
    workflow: workflows.find((item) => item.id === ids.workflowId),
  };
}

/** The tool ids of an agent, from its library paths. */
async function toolIdsOf(agent) {
  return Promise.all(agent.tools.map(async (path) => (await readTool(path)).id));
}

/**
 * What the engine does with one call of a role's agent in its folder: the environment feature first, then the
 * permission mode's table and the harness's rules, as the two features decide.
 */
async function verdict(role, tool, args, folder = "/work/role") {
  const { agent, harness } = itemsOf(role);
  const declaration = DECLARATIONS.get(tool);
  const outside = environmentDecision({ tool, args, declaration, folder, outside: harness.options.environment.outside });
  if (outside.kind !== "allow") return outside.kind;
  const ids = await toolIdsOf(agent);
  const table = baseTable(harness.options["permission-modes"].permissionMode, Object.fromEntries(ids.map((id) => [id, DECLARATIONS.get(id) ?? {}])));
  const { permissionRules, sensitivePaths } = harness.options["permission-rules"];
  return ruleDecision({ tool, args, declaration, folder, rules: [...table, ...permissionRules], sensitivePaths }).action;
}

/** A run's folder as the trainer keeps it: output.md, files/, and what the judge must not see. */
async function runFolder(root, name, output) {
  const folder = join(root, name);
  await mkdir(join(folder, "files", "js"), { recursive: true });
  await writeFile(join(folder, "output.md"), output);
  await writeFile(join(folder, "files", "js", "main.js"), `// ${name}\n`);
  await writeFile(join(folder, "trace.jsonl"), "{}\n");
  await writeFile(join(folder, "stats.json"), "{}\n");
  return folder;
}

async function tree(folder, prefix = "") {
  const entries = [];
  for (const dirent of (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = `${prefix}${dirent.name}`;
    if (dirent.isDirectory()) entries.push(`${path}/`, ...(await tree(join(folder, dirent.name), `${path}/`)));
    else entries.push(path);
  }
  return entries;
}

const MATTERS = [
  { text: "A page that opens on its own", in1: true, in2: true },
  { text: "A way to move around", in1: true, in2: false },
  { text: "A note on how to open it", in1: false, in2: true },
];

test("each role is a workflow of a user, the role, and an end, on a harness, a swarm, and an agent of its own", () => {
  for (const role of Object.keys(ROLES)) {
    const { agent, swarm, harness, workflow } = itemsOf(role);
    assert.ok(agent && swarm && harness && workflow, `${role}: its four items exist with the ids ROLES names`);
    assert.deepEqual(agent.folder, ["LittleWhale", "Training"], `${role}: in the Training folder`);
    assert.deepEqual(agent.models, [], `${role}: names no model; the training gives it one`);
    assert.deepEqual(swarm.agents.map((member) => member.agentId), [agent.id], `${role}: its swarm holds its agent alone`);
    // The adjuster keeps its own todo list (todo_write sets its plan); nothing else of the swarm's memory.
    const memory = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: role === "adjuster" ? "write" : "none" };
    assert.deepEqual(swarm.agents[0].memory, memory, `${role}: no swarm memory but its own plan`);
    assert.equal(swarm.subagents.enabled, false, `${role}: launches no one`);
    assert.deepEqual(harness.swarmIds, [swarm.id], `${role}: its harness runs its swarm`);
    const node = workflow.nodes.find((item) => item.id === ROLES[role].nodeId);
    assert.equal(node?.harnessId, harness.id, `${role}: its node runs its harness`);
    assert.equal(workflow.nodes.length, 3, `${role}: three nodes`);
    assert.deepEqual(workflow.edges, [{ from: workflow.startId, to: node.id }, { from: node.id, to: "end" }], `${role}: user, role, end`);
    assert.equal(workflow.nodes.find((item) => item.id === "end")?.kind, "user", `${role}: it ends`);
  }
});

test("the role harnesses hold the LittleWhale preset, with only what a role needs changed", () => {
  // A role answers in a fixed shape, decides its calls by its folder's rules, asks no one, keeps no memory from one
  // call to the next, and takes no instructions or skills from the folder it reads, which holds others' work.
  const CHANGES = [
    "structured-output.schema",
    "structured-output.structuredOutputMode",
    "permission-modes.permissionMode",
    "permission-rules.permissionRules",
    "permission-rules.sensitivePaths",
    "user-questions.askUser",
    "memory.memoryMode",
    "swarm-shared-state.memoryNotices",
    "project-instructions.instructionFiles",
    "skills.skillsEnabled",
  ];
  for (const role of Object.keys(ROLES)) {
    const { harness } = itemsOf(role);
    const { changed } = matchPreset(features, harness.options, "littlewhale");
    assert.deepEqual(changed.map(({ featureId, optionId }) => `${featureId}.${optionId}`).sort(), [...CHANGES].sort(), `${role}: what differs from the littlewhale preset`);
    assert.equal(harness.options["structured-output"].structuredOutputMode, "tool-required", `${role}: the answer is required`);
    assert.equal(harness.options["permission-modes"].permissionMode, "rules", `${role}: its rules decide`);
    assert.deepEqual(harness.options["permission-rules"].sensitivePaths, [], `${role}: its folder holds only copies of runs, never a person's secrets`);
  }
  assert.deepEqual(JSON.parse(itemsOf("matterLister").harness.options["structured-output"].schema), MATTERS_SCHEMA);
  assert.deepEqual(JSON.parse(itemsOf("adjuster").harness.options["structured-output"].schema), ADJUSTER_SCHEMA);
  assert.deepEqual(JSON.parse(itemsOf("judge").harness.options["structured-output"].schema), judgeSchema());
});

test("withSchema sets a call's schema on a copy of the role's harness", () => {
  const { harness } = itemsOf("judge");
  const before = JSON.stringify(harness);
  const set = withSchema(harness, judgeSchema(2));
  assert.deepEqual(JSON.parse(set.options["structured-output"].schema), judgeSchema(2));
  assert.equal(JSON.stringify(harness), before, "the role's harness is unchanged");
});

test("the role schemas are in the subset the engine enforces", () => {
  for (const schema of [MATTERS_SCHEMA, ADJUSTER_SCHEMA, judgeSchema(), judgeSchema(1), judgeSchema(3)]) {
    assert.doesNotThrow(() => assertObjectJsonSchema(schema));
  }
});

test("the judge's schema has one item per matter", () => {
  const schema = judgeSchema(3);
  const item = { has: "whole", repeated: 0 };
  const answer = (matters) => ({ matters, beyond: [{ what: "A second menu", kind: "not-needed" }], remark: "Shorter." });
  assert.deepEqual(validateJsonSchemaValue(schema, answer({ 1: item, 2: { has: "part", repeated: 1 }, 3: { has: "none", repeated: 0 } })), []);
  assert.notDeepEqual(validateJsonSchemaValue(schema, answer({ 1: item, 2: item })), [], "one matter missing is refused");
  assert.notDeepEqual(validateJsonSchemaValue(schema, answer({ 1: item, 2: item, 3: item, 4: item })), [], "one matter too many is refused");
  assert.notDeepEqual(validateJsonSchemaValue(schema, answer({ 1: { has: "most", repeated: 0 }, 2: item, 3: item })), [], "a class not in has is refused");
  assert.notDeepEqual(validateJsonSchemaValue(schema, { ...answer({ 1: item, 2: item, 3: item }), beyond: [{ what: "x", kind: "extra" }] }), [], "a kind not in beyond's is refused");
  assert.deepEqual(validateJsonSchemaValue(judgeSchema(1), answer({ 1: item })), []);
  assert.throws(() => judgeSchema(0), /at least one matter/);
});

test("a judge's answer becomes a judgement in the matters' order", () => {
  const answer = { matters: { 2: { has: "part", repeated: 1 }, 1: { has: "whole", repeated: 0 } }, beyond: [{ what: "x", kind: "wrong" }], remark: "Short." };
  assert.deepEqual(judgementFrom(answer, 2), {
    matters: [{ has: "whole", repeated: 0 }, { has: "part", repeated: 1 }],
    beyond: [{ what: "x", kind: "wrong" }],
    remark: "Short.",
  });
  assert.throws(() => judgementFrom({ ...answer, matters: { 1: { has: "whole", repeated: -1 }, 2: answer.matters[2] } }, 2), /repeated/);
  assert.throws(() => judgementFrom(answer, 3), /matter 3/);
});

test("the judge's message says the answer's text is not evidence of work", () => {
  const message = judgeMessage({ problem: "Make a page.", matters: MATTERS, references: 2 });
  assert.match(message, /^The work asked for:\nMake a page\.\n\nTwo references did it: reference-1\/output\.md and reference-2\/output\.md\. Their work has these matters:\n1\. A page that opens on its own\n2\. A way to move around\n3\. A note on how to open it\n\nJudge judged\/output\.md/);
  assert.match(message, /the answer's text is not evidence of work/);
  assert.match(message, /whole, in part, or not at all, and how many more times than once/);
  assert.match(message, /something not needed, something wrong, or another good way of doing a matter/);
  assert.match(message, /a remark of two or three sentences/);
});

test("the references' order is drawn per judgement", async () => {
  const root = await mkdtemp(join(tmpdir(), "training-roles-"));
  try {
    const first = await runFolder(root, "ref-a", "# Answer\nA\n");
    const second = await runFolder(root, "ref-b", "# Answer\nB\n");
    const judged = await runFolder(root, "judged-run", "# Answer\nJ\n");
    let draws = 0;
    const draw = (value) => () => {
      draws += 1;
      return value;
    };
    const folder = join(root, "judge");
    const kept = await prepareJudgeFolder(folder, { problem: "Make a page.", references: [first, second], judged, random: draw(0.2) });
    assert.deepEqual(kept.order, [first, second]);
    assert.equal(await readFile(join(folder, "reference-1", "output.md"), "utf8"), "# Answer\nA\n");
    const swapped = await prepareJudgeFolder(folder, { problem: "Make a page.", references: [first, second], judged, random: draw(0.8) });
    assert.deepEqual(swapped.order, [second, first]);
    assert.equal(await readFile(join(folder, "reference-1", "output.md"), "utf8"), "# Answer\nB\n");
    assert.equal(await readFile(join(folder, "reference-2", "files", "js", "main.js"), "utf8"), "// ref-a\n");
    assert.equal(draws, 2, "one draw for each judgement");
    assert.deepEqual(await tree(folder), [
      "judged/",
      "judged/files/",
      "judged/files/js/",
      "judged/files/js/main.js",
      "judged/output.md",
      "problem.md",
      "reference-1/",
      "reference-1/files/",
      "reference-1/files/js/",
      "reference-1/files/js/main.js",
      "reference-1/output.md",
      "reference-2/",
      "reference-2/files/",
      "reference-2/files/js/",
      "reference-2/files/js/main.js",
      "reference-2/output.md",
    ], "only the outputs, their files, and the problem: no trace, no stats, nothing left from the judgement before");
    assert.equal(await readFile(join(folder, "problem.md"), "utf8"), "Make a page.\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a reference judged for the ceiling has only the other reference in its folder", async () => {
  const root = await mkdtemp(join(tmpdir(), "training-roles-"));
  try {
    const one = await runFolder(root, "ref-1", "# Answer\nOne\n");
    const two = await runFolder(root, "ref-2", "# Answer\nTwo\n");
    const folder = join(root, "judge");
    await prepareJudgeFolder(folder, { problem: "Make a page.", references: [two], judged: one });
    assert.deepEqual((await readdir(folder)).sort(), ["judged", "problem.md", "reference-1"]);
    assert.equal(await readFile(join(folder, "reference-1", "output.md"), "utf8"), "# Answer\nTwo\n");
    assert.equal(await readFile(join(folder, "judged", "output.md"), "utf8"), "# Answer\nOne\n");
    const message = judgeMessage({ problem: "Make a page.", matters: MATTERS, references: 1 });
    assert.match(message, /One reference did it: reference-1\/output\.md\. Its work has these matters:/);
    assert.doesNotMatch(message, /reference-2/);
    assert.doesNotMatch(message, /references did it/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the Matter Lister reads both reference runs in their order and answers which run has each matter", async () => {
  const root = await mkdtemp(join(tmpdir(), "training-roles-"));
  try {
    const one = await runFolder(root, "ref-1", "# Answer\nOne\n");
    const two = await runFolder(root, "ref-2", "# Answer\nTwo\n");
    const folder = join(root, "matters");
    await prepareMattersFolder(folder, { problem: "Make a page.", references: [one, two] });
    assert.deepEqual((await readdir(folder)).sort(), ["problem.md", "reference-1", "reference-2"]);
    assert.equal(await readFile(join(folder, "reference-2", "output.md"), "utf8"), "# Answer\nTwo\n");
    const message = mattersMessage({ problem: "Make a page." });
    assert.match(message, /^The work asked for:\nMake a page\.\n\n/);
    assert.match(message, /reference-1\/output\.md and reference-2\/output\.md/);
    assert.match(message, /the answer's text is not evidence of work/);
    assert.deepEqual(MATTERS_SCHEMA.required, ["matters"]);
    assert.deepEqual(MATTERS_SCHEMA.properties.matters.items.required, ["text", "in1", "in2"]);
    assert.deepEqual(validateJsonSchemaValue(MATTERS_SCHEMA, { matters: [{ text: "A page", in1: true, in2: false }] }), []);
    assert.notDeepEqual(validateJsonSchemaValue(MATTERS_SCHEMA, { matters: [{ text: "A page", in1: true }] }), [], "each matter says both runs");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the judge and the Matter Lister read only their folder", async () => {
  for (const role of ["judge", "matterLister"]) {
    const { agent, harness } = itemsOf(role);
    const ids = await toolIdsOf(agent);
    assert.deepEqual(ids.sort(), ["glob", "grep", "read"], `${role}: reading tools only`);
    assert.deepEqual(hiddenTools(ids, harness.options["permission-rules"].permissionRules), [], `${role}: none of them hidden`);
    assert.equal(await verdict(role, "read", { file_path: "judged/output.md" }), "allow", `${role}: reads inside`);
    assert.equal(await verdict(role, "grep", { pattern: "x", path: "reference-1/files" }), "allow", `${role}: searches inside`);
    assert.equal(await verdict(role, "read", { file_path: "judged/files/.env" }), "allow", `${role}: reads a copied file of any name`);
    assert.equal(await verdict(role, "read", { file_path: "/etc/hosts" }), "deny", `${role}: refused outside`);
    assert.equal(await verdict(role, "read", { file_path: "../other/output.md" }), "deny", `${role}: refused above`);
    assert.equal(await verdict(role, "glob", { pattern: "*", path: "/home" }), "deny", `${role}: no listing outside`);
    assert.ok(harness.options["permission-rules"].permissionRules.some((rule) => rule.permission === "external_directory" && rule.pattern === "*" && rule.action === "deny"), `${role}: external_directory denied`);
  }
});

test("the adjuster may write only in version/ and read only its folder", async () => {
  const { agent, harness } = itemsOf("adjuster");
  const ids = await toolIdsOf(agent);
  assert.deepEqual(ids.sort(), ["edit", "glob", "grep", "read", "todo_write", "write"]);
  assert.deepEqual(hiddenTools(ids, harness.options["permission-rules"].permissionRules), []);
  assert.equal(await verdict("adjuster", "write", { file_path: "version/agents/architect/prompt.md", content: "x" }), "allow");
  assert.equal(await verdict("adjuster", "edit", { file_path: "version/agents/design-adviser/agent.json", old_string: "a", new_string: "b" }), "allow");
  assert.equal(await verdict("adjuster", "write", { file_path: "/work/role/version/options.json", content: "{}" }), "allow", "an absolute path inside version/");
  assert.equal(await verdict("adjuster", "write", { file_path: "version/README.md", content: "x" }), "deny", "the trainer's README is not editable");
  assert.equal(await verdict("adjuster", "write", { file_path: "README.md", content: "x" }), "deny");
  assert.equal(await verdict("adjuster", "edit", { file_path: "rounds/1/summary.md", old_string: "a", new_string: "b" }), "deny");
  assert.equal(await verdict("adjuster", "write", { file_path: "place/agent.md", content: "x" }), "deny");
  assert.equal(await verdict("adjuster", "write", { file_path: "../version/agents/architect/prompt.md", content: "x" }), "deny", "a version/ outside the folder");
  assert.equal(await verdict("adjuster", "read", { file_path: "problems/one/problem.md" }), "allow");
  assert.equal(await verdict("adjuster", "read", { file_path: "/etc/hosts" }), "deny");
  assert.equal(await verdict("adjuster", "grep", { pattern: "x", path: "../" }), "deny");
  assert.equal(await verdict("adjuster", "todo_write", { todos: [] }), "allow");
});

test("the adjuster's prompt sends to version/README.md for the levers and to wanted for the rest, states the two objectives in order, and forbids naming one problem, its answer, or the set's kind", async () => {
  const { agent } = itemsOf("adjuster");
  assert.deepEqual(agent.prompts, [{ path: "littlewhale/agents/training/adjuster.md" }]);
  const { text } = await readPrompt("littlewhale/agents/training/adjuster.md");
  assert.match(text, /`version\/README\.md` lists/);
  assert.match(text, /`wanted`/);
  const first = text.indexOf("1. The output as near the reference's as possible");
  const second = text.indexOf("2. Then, as few failures in the use of tools as possible");
  assert.ok(first > 0 && second > first, "the two objectives, nearness first");
  assert.match(text, /never names one problem, its answer, or the kind of work this set holds/);
  assert.match(text, /kept aside/);
  assert.match(text, /judged on problems you never see/);
  assert.match(text, /whether it was kept, and why/);
  assert.match(text, /What the workflow receives and gives back stays as it is: its start and its ends/);
  assert.match(text, /reasoning/);
  assert.match(text, /removing text/i);
  assert.match(text, /one change aimed at one cause/i);
  assert.match(text, /whether the model did what the change asked/, "a change not kept is read for whether it was followed");
  for (const lever of ["whole workflow", "its nodes and arrows", "any agent's prompt", "tool", "option of a harness", "who may launch whom", "adding or removing an agent, a swarm or a node", "splitting an agent or a node in two", "rewiring the arrows", "reminder", "made to the model's measure", "anything else"]) assert.ok(text.includes(lever), `its power reaches ${lever}`);
});

test("the judge and the Matter Lister are each told their folder in their prompt, and answer through structured output", async () => {
  for (const [role, path] of [["judge", "littlewhale/agents/training/judge.md"], ["matterLister", "littlewhale/agents/training/matter-lister.md"]]) {
    assert.deepEqual(itemsOf(role).agent.prompts, [{ path }]);
    const { text } = await readPrompt(path);
    assert.match(text, /problem\.md/, `${role}: its folder`);
    assert.match(text, /`structured_output`/, `${role}: how it answers`);
  }
});

test("the adjuster's schema takes wanted", () => {
  assert.deepEqual(ADJUSTER_SCHEMA.required, ["reason", "expect"]);
  assert.deepEqual(Object.keys(ADJUSTER_SCHEMA.properties), ["reason", "expect", "wanted"]);
  assert.equal(ADJUSTER_SCHEMA.properties.wanted.type, "string");
  assert.match(ADJUSTER_SCHEMA.properties.wanted.description, /no file of version\/ can express/);
});

test("the adjuster's messages: the first names the models, the next whether the change was kept and why, with the numbers on both sides", () => {
  const first = adjusterFirstMessage({
    agent: "Lead",
    workflow: "Team",
    model: { name: "Small One", vendor: "Example" },
    references: [{ name: "Large One", vendor: "Example" }],
  });
  assert.equal(first, "You are training Lead, in its place in the workflow Team, for the model Small One (Example).\nThe reference is Large One (Example). Start with README.md.");
  const two = adjusterFirstMessage({ agent: "Lead", workflow: "Team", model: { name: "Small One", vendor: "Example" }, references: [{ name: "Large One", vendor: "Example" }, { name: "Large Two", vendor: "Other" }] });
  assert.match(two, /The reference is Large One \(Example\) and Large Two \(Other\)\. /, "the models that made the references, each once");
  const train = { nearness: 0.31, best: 0.26, band: 0.02, failures: 2.1, bestFailures: 2.7 };
  const aside = { count: 1, nearness: 0.25, best: 0.28, band: 0.03, failures: 10.3, bestFailures: 2.7 };
  const lost = adjusterRoundMessage({ round: 1, kept: false, better: false, confirmed: null, train, aside });
  assert.equal(
    lost,
    [
      "Round 1 is measured.",
      "Its change was not kept: it did not do better than the best version, beyond the noise, on the problems kept aside.",
      "Problems trained on: nearness 0.31 (the best before it: 0.26; the noise band: 0.02), tool failures 2.1 (the best before it: 2.7).",
      "The 1 problem kept aside, which you never see: nearness 0.25 (the best before it: 0.28; the noise band: 0.03), tool failures 10.3 (the best before it: 2.7).",
      "It helped the problems you can see and not the ones you cannot: the sign of a change that fits these problems rather than the work.",
      "rounds/1/ holds its runs. version/ holds the best version. Make the next change.",
    ].join("\n"),
  );
  const kept = adjusterRoundMessage({ round: 2, kept: true, better: true, confirmed: true, train, aside: { ...aside, count: 2, nearness: 0.4 } });
  assert.match(kept, /^Its change was kept: it did better than the best version, beyond the noise, on the problems kept aside, and again on more runs\.$/m);
  assert.match(kept, /^The 2 problems kept aside, which you never see: nearness 0\.40 \(the best before it: 0\.28/m);
  assert.doesNotMatch(kept, /fits these problems/, "both sides rose");
  const fluke = adjusterRoundMessage({ round: 3, kept: false, better: true, confirmed: false, train, aside: { ...aside, nearness: 0.3 } });
  assert.match(fluke, /^Its change was not kept: it did better at first, but not again on more runs\.$/m);
  const alone = adjusterRoundMessage({ round: 4, kept: false, better: false, confirmed: null, train, aside: null });
  assert.match(alone, /^Its change was not kept: it did not do better than the best version, beyond the noise\.$/m);
  assert.doesNotMatch(alone, /kept aside, which/);
});

test("the judge's check of a change answers whether it names a problem, and where, in the subset the engine enforces", () => {
  assertObjectJsonSchema(NAMES_SCHEMA);
  assert.deepEqual(NAMES_SCHEMA.required, ["names", "where"]);
  assert.equal(validateJsonSchemaValue(NAMES_SCHEMA, { names: true, where: "a lantern" }).ok ?? true, true);
  const message = namesMessage({ change: ["Check each file once."], problems: ["# A lantern\nMake a lantern."] });
  assert.match(message, /What the change adds:\n<<<\nCheck each file once\.\n>>>/);
  assert.match(message, /The problems:\n<<<\n# A lantern\nMake a lantern\.\n>>>/);
  assert.match(message, /copy the change's own words/);
});

test("the judge's prompt says how to check a change for naming a problem", async () => {
  const { text } = await readPrompt("littlewhale/agents/training/judge.md");
  assert.match(text, /names one of the problems/);
  assert.match(text, /`where`/);
});

test("the refusal of a change the judge flags quotes only the change's words", () => {
  const change = ["Before you finish, build the Lantern with three wicks.", "Check every file you wrote."];
  assert.equal(namesRefusal("the lantern with three wicks", change), "Your change names a particular problem or its answer: 'the Lantern with three wicks'. Name the agent's job in its place, never this set's kind of work, one problem or its answer.");
  // The judge's words are not in the change (it quoted the problem): the change's own line that shares most with them.
  const quoted = namesRefusal("a glass lantern of seven wicks", change);
  assert.match(quoted, /'Before you finish, build the Lantern with three wicks\.'/);
  assert.doesNotMatch(quoted, /glass|seven/);
});
