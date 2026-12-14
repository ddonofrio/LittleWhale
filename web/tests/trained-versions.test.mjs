// A trained version applied in memory when a run's harness node opens (trained-versions.mjs): the training that applies
// to a workflow, an agent, and the model that agent runs on is found by its key, and its version, the node whole, is
// applied to copies of the place's items; the saved items stay as they are. The first tests use LittleWhale's own
// Architect workflow of the Software development board, its Architect and the collaborators it launches.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkDefinition } from "../../engine/definition/check.mjs";
import { features } from "../../engine/features/index.mjs";
import { families } from "../../engine/tools/index.mjs";
import { SOURCE_ROOT, readBuiltins } from "../builtins.mjs";
import { harnessDefinition } from "../harness-definition.mjs";
import { readPrompt } from "../prompt-library.mjs";
import { modelKey } from "../public/model-key.js";
import { normalizeHarness } from "../public/harness.js";
import { normalizeSwarm } from "../public/swarm.js";
import { normalizeWorkflow } from "../public/workflow.js";
import { applyTrainings, runsOn, toolLibrary, trainingsThatApply } from "../trained-versions.mjs";
import { fingerprintOf, indexKey, placeOf } from "../training-store.mjs";
import { addedId, checkVersion, readVersion, startVersion, writeVersion } from "../training-version.mjs";

const WRITE = "vendor/deepseek-harness/files/write.json";
const PROVIDER = { id: "11111111-1111-4111-8111-111111111111", kind: "custom", name: "Local", baseURL: "http://127.0.0.1:9/v1", apiKey: "", api: "openai" };
const OWN = { providerId: PROVIDER.id, modelId: "acme/Own-Coder-7B", name: "Own Coder", vendor: "Acme", providerName: "Local", effort: null };
const SHARED = { providerId: PROVIDER.id, modelId: "shared-model", name: "Shared", vendor: "Acme", providerName: "Local", effort: null };
const ENGINE = { check: (definition) => checkDefinition(definition, { features, families }) };
const TRAINING = "77777777-7777-4777-8777-777777777777";
const entry = (name, version, problems = [], id = TRAINING) => ({ training: { id, name }, version, problems });

// ---- The Architect of the Software development board -----------------------------------------------------------

const ARCHITECT_FLOW = "1e0a0230-0000-4000-8000-000000000002";
const ARCHITECT = "1e0a0200-0000-4000-8000-000000000004";
const DESIGN_ADVISER = "1e0a0200-0000-4000-8000-000000000007";
const DEVELOPMENT_PLANNER = "1e0a0200-0000-4000-8000-000000000005";
const QA_PLANNER = "1e0a0200-0000-4000-8000-000000000006";
const TINY = { providerId: PROVIDER.id, modelId: "tiny-1", name: "Tiny", vendor: "Acme", providerName: "Local", effort: null };
const LARGE = { ...TINY, modelId: "large-1", name: "Large" };

/** The Architect workflow's node as LittleWhale ships it: its harness, swarm and agents, and its prompts' texts. */
async function architectPlace() {
  const agents = await readBuiltins("agents");
  const known = new Set(agents.map((agent) => agent.id));
  const harnesses = await readBuiltins("harnesses");
  const swarms = (await readBuiltins("swarms")).flatMap((value) => {
    const fields = normalizeSwarm(value, known);
    return fields ? [{ id: value.id, ...fields }] : [];
  });
  const raw = (await readBuiltins("workflows")).find((value) => value.id === ARCHITECT_FLOW);
  const workflow = { id: raw.id, ...normalizeWorkflow(raw, { harnessIds: new Set(harnesses.map((harness) => harness.id)) }) };
  const place = placeOf({ workflow, nodeId: "team", harnesses, swarms, agents, prompts: new Map() });
  const prompts = new Map();
  for (const path of place.prompts.keys()) prompts.set(path, (await readPrompt(path)).text);
  return { ...place, prompts };
}

/** The definition a run of the Architect node opens with, on `model`, with `trainings`. */
async function opened(place, trainings, model) {
  const library = await toolLibrary();
  const toolIds = new Map(place.agents.flatMap((agent) => agent.tools.filter((path) => library.has(path)).map((path) => [path, library.get(path)])));
  const applied = applyTrainings({ workflowId: ARCHITECT_FLOW, harness: place.harness, swarms: place.swarms, agents: place.agents, toolIds, workflowModel: model, trainings, library, engine: ENGINE, prompts: place.prompts });
  const built = harnessDefinition({ harness: applied.harness, swarms: applied.swarms, agents: applied.agents, providers: [PROVIDER], prompts: place.prompts, toolIds: applied.toolIds, workflowModel: model });
  return { applied, definition: applied.finish(built.definition) };
}

const promptOf = (definition, id) => definition.agents.find((agent) => agent.id === id)?.prompt;
const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** The change the adjuster of the first Architect training wanted and could not make. */
function wantedChange(version) {
  const design = version.agents["design-adviser"];
  assert.match(design.prompt, /States: <empty, waiting, and failed: what each shows>/);
  design.prompt = design.prompt.replace(
    "States: <empty, waiting, and failed: what each shows>",
    'States: <what a person sees at the start, in use, stopped or paused, and in each failure, with the exact words in quotes>',
  );
  const rule = "\n\nEach `Accepted when` quotes the design note's concrete values (words, keys, numbers, files) and names the files and the test command.\n";
  for (const slug of ["development-planner", "qa-planner"]) {
    assert.match(version.agents[slug].prompt, /`Accepted when`/);
    version.agents[slug].prompt = `${version.agents[slug].prompt.trimEnd()}${rule}`;
  }
  return version;
}

test("the change the Architect's adjuster wanted to its collaborators is read, checked, and opens the node with the trained model only", async (t) => {
  const place = await architectPlace();
  const saved = hash({ harness: place.harness, swarms: place.swarms, agents: place.agents });
  const files = await Promise.all(["design-adviser", "development-planner", "qa-planner"].map((name) => readFile(join(SOURCE_ROOT, "prompts", "littlewhale", "agents", "kanban", `${name}.md`), "utf8")));
  const dir = await mkdtemp(join(tmpdir(), "littlewhale-architect-version-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // Version 0 holds every collaborator as it is; the adjuster edits three of their prompts.
  const zero = startVersion({ agentId: ARCHITECT, ...place, effort: null });
  assert.deepEqual(Object.keys(zero.agents).sort(), ["architect", "design-adviser", "development-planner", "project-reader", "qa-planner", "security-adviser", "work-checker"]);
  await writeVersion(dir, wantedChange(structuredClone(zero)));
  const read = await readVersion(dir);
  assert.deepEqual(read.problems, []);
  const swarm = place.swarms[0];
  assert.deepEqual(checkVersion(read.version, { toolPaths: new Set((await toolLibrary()).keys()), swarm, agents: place.agents, toolIds: await toolLibrary() }), []);

  const trainings = new Map([[indexKey(ARCHITECT_FLOW, ARCHITECT, modelKey(TINY.vendor, TINY.modelId)), entry("Architect", read.version)]]);
  const asSaved = (await opened(place, new Map(), TINY)).definition;
  const trained = await opened(place, trainings, TINY);
  assert.deepEqual(trained.applied.refused, []);
  assert.deepEqual(trained.applied.applied.map((item) => item.agentId), [ARCHITECT]);
  assert.deepEqual(ENGINE.check(trained.definition).problems, []);
  assert.match(promptOf(trained.definition, DESIGN_ADVISER), /States: <what a person sees at the start, in use, stopped or paused, and in each failure, with the exact words in quotes>/);
  assert.doesNotMatch(promptOf(trained.definition, DESIGN_ADVISER), /empty, waiting, and failed/);
  for (const id of [DEVELOPMENT_PLANNER, QA_PLANNER]) assert.match(promptOf(trained.definition, id), /Each `Accepted when` quotes the design note's concrete values/);
  for (const agent of asSaved.agents.filter((item) => ![DESIGN_ADVISER, DEVELOPMENT_PLANNER, QA_PLANNER].includes(item.id))) {
    assert.deepEqual(trained.definition.agents.find((item) => item.id === agent.id), agent, `${agent.name} runs as saved`);
  }

  // With another model, every agent of the node runs as saved.
  const other = await opened(place, trainings, LARGE);
  assert.deepEqual(other.applied.applied, []);
  assert.deepEqual(other.definition.agents, (await opened(place, new Map(), LARGE)).definition.agents);

  // The saved items and the library's prompt files are as they were.
  assert.equal(hash({ harness: place.harness, swarms: place.swarms, agents: place.agents }), saved);
  const after = await Promise.all(["design-adviser", "development-planner", "qa-planner"].map((name) => readFile(join(SOURCE_ROOT, "prompts", "littlewhale", "agents", "kanban", `${name}.md`), "utf8")));
  assert.deepEqual(after, files);
});

test("a version splits a collaborator in two and changes the node's harness option: the trained model opens on the two, another model on the one", async () => {
  const place = await architectPlace();
  const version = startVersion({ agentId: ARCHITECT, ...place, effort: null });
  const design = version.agents["design-adviser"];
  delete version.agents["design-adviser"];
  version.agents["layout-adviser"] = { ...structuredClone(design), prompt: `${design.prompt}\n\nAnswer only the lines Shows, States and Opened.`, agent: { ...structuredClone(design.agent), name: "Layout Adviser" } };
  version.agents["words-adviser"] = { ...structuredClone(design), prompt: `${design.prompt}\n\nAnswer only the lines Words, Like, Seen and Not found.`, agent: { ...structuredClone(design.agent), name: "Words Adviser" } };
  version.swarm.launches = [...version.swarm.launches.filter((slug) => slug !== "design-adviser"), "layout-adviser", "words-adviser"];
  version.agents.architect.prompt = version.agents.architect.prompt.replaceAll("Design Adviser", "Layout Adviser and Words Adviser");
  version.options["step-limit"] = { ...version.options["step-limit"], maxSteps: 40 };
  const trainings = new Map([[indexKey(ARCHITECT_FLOW, ARCHITECT, modelKey(TINY.vendor, TINY.modelId)), entry("Architect split", version)]]);

  const trained = await opened(place, trainings, TINY);
  assert.deepEqual(trained.applied.refused, []);
  assert.deepEqual(ENGINE.check(trained.definition).problems, []);
  const names = (definition) => definition.agents.map((agent) => agent.name).sort();
  assert.ok(names(trained.definition).includes("Layout Adviser") && names(trained.definition).includes("Words Adviser"));
  assert.ok(!names(trained.definition).includes("Design Adviser"));
  const [layout, words] = ["layout-adviser", "words-adviser"].map((slug) => addedId(TRAINING, slug));
  const swarm = trained.applied.swarms.find((item) => item.id === place.swarms[0].id);
  assert.ok(swarm.subagents.agentIds.includes(layout) && swarm.subagents.agentIds.includes(words) && !swarm.subagents.agentIds.includes(DESIGN_ADVISER));
  assert.equal(trained.applied.harness.options["step-limit"].maxSteps, 40);
  // Each half runs with the Design Adviser's tools, and on the model the trained agent runs on.
  assert.deepEqual(trained.applied.agents.find((agent) => agent.id === layout).tools, design.agent.tools);

  const other = await opened(place, trainings, LARGE);
  assert.ok(names(other.definition).includes("Design Adviser"));
  assert.ok(!names(other.definition).includes("Layout Adviser"));
  assert.equal(other.applied.harness.options["step-limit"].maxSteps, place.harness.options["step-limit"].maxSteps);
});

test("a version whose shape breaks the node is refused with one sentence that says what is wrong", async () => {
  const place = await architectPlace();
  const key = indexKey(ARCHITECT_FLOW, ARCHITECT, modelKey(TINY.vendor, TINY.modelId));
  const without = startVersion({ agentId: ARCHITECT, ...place, effort: null });
  delete without.agents.architect;
  const refused = (await opened(place, new Map([[key, entry("Architect", without)]]), TINY)).applied;
  assert.deepEqual(refused.refused[0].problems, ["version/agents/architect/ is missing: Architect starts with the node, so it takes the node's input and gives its output; its folder stays."]);
  const dangling = startVersion({ agentId: ARCHITECT, ...place, effort: null });
  delete dangling.agents["qa-planner"];
  assert.deepEqual((await opened(place, new Map([[key, entry("Architect", dangling)]]), TINY)).applied.refused[0].problems, ['version/swarm.json: launches names "qa-planner", which is no folder of version/agents/.']);
});

// ---- A small node of two agents that both start ----------------------------------------------------------------

const LEAD = { id: "22222222-2222-4222-8222-222222222222", name: "Lead", description: "", toolDescription: "", models: [OWN], prompts: [{ text: "You lead." }], tools: [WRITE] };
const HELPER = { id: "66666666-6666-4666-8666-666666666666", name: "Helper", description: "", toolDescription: "", models: [], prompts: [{ text: "You help." }], tools: [WRITE] };
const SWARM = { id: "33333333-3333-4333-8333-333333333333", ...normalizeSwarm({ name: "Team", agents: [{ agentId: LEAD.id, startOnLaunch: true }, { agentId: HELPER.id, startOnLaunch: true }] }, new Set([LEAD.id, HELPER.id])) };
const HARNESS = { id: "44444444-4444-4444-8444-444444444444", ...normalizeHarness({ name: "Doer", swarmIds: [SWARM.id] }) };
const WORKFLOW_ID = "55555555-5555-4555-8555-555555555555";
const LIBRARY = new Map([[WRITE, "write"]]);

/** The place's items, fresh for each test. */
const items = () => ({ harness: structuredClone(HARNESS), swarms: [structuredClone(SWARM)], agents: [structuredClone(LEAD), structuredClone(HELPER)], prompts: new Map() });
const folderOf = (agent) => agent.name.toLowerCase();

/** A version trained for `agent`, with its own prompt, as the adjuster would leave it. */
function versionOf(agent, prompt, change = {}, harness = HARNESS) {
  const version = startVersion({ agentId: agent.id, harness, swarms: [SWARM], agents: [LEAD, HELPER], prompts: new Map() });
  const own = version.agents[folderOf(agent)];
  own.prompt = prompt;
  Object.assign(own, change.entry ?? {});
  Object.assign(own.agent, change.agent ?? {});
  if (change.options) version.options = change.options;
  if (change.swarm) version.swarm = change.swarm;
  return version;
}

function apply(given, trainings, { workflowModel = SHARED, listings = {} } = {}) {
  return applyTrainings({ workflowId: WORKFLOW_ID, ...given, toolIds: new Map([[WRITE, "write"]]), workflowModel, listings, trainings, library: LIBRARY, engine: ENGINE });
}

test("an agent with its own model is matched by that model", () => {
  const trainings = new Map([
    // The lead's own model, by its key: another provider's prefix and case make the same key.
    [indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", "other/own-coder-7b")), entry("Lead on its own model", versionOf(LEAD, "You lead, trained."), [], "77777777-7777-4777-8777-777777777771")],
    // The workflow's model is not the lead's: this training is for another model.
    [indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", SHARED.modelId)), entry("Lead on the shared model", versionOf(LEAD, "Wrong version."))],
    // The helper has no model of its own, so it runs on the workflow's.
    [indexKey(WORKFLOW_ID, HELPER.id, modelKey("Acme", SHARED.modelId)), entry("Helper on the shared model", versionOf(HELPER, "You help, trained."), [], "77777777-7777-4777-8777-777777777772")],
  ]);
  const applied = apply(items(), trainings);
  assert.deepEqual(applied.agents.find((agent) => agent.id === LEAD.id).prompts, [{ text: "You lead, trained." }]);
  assert.deepEqual(applied.agents.find((agent) => agent.id === HELPER.id).prompts, [{ text: "You help, trained." }]);
  assert.deepEqual(
    applied.applied.map((item) => [item.agentId, item.modelKey]),
    [
      [LEAD.id, modelKey("Acme", OWN.modelId)],
      [HELPER.id, modelKey("Acme", SHARED.modelId)],
    ],
  );
  assert.deepEqual(applied.notes, [
    { level: "info", text: 'Lead runs as trained for Own Coder (training "Lead on its own model").' },
    { level: "info", text: 'Helper runs as trained for Shared (training "Helper on the shared model").' },
  ]);
});

test("an agent the harness's subagent model serves is matched by that model, its vendor from the provider's listing", () => {
  const harness = { ...structuredClone(HARNESS), options: { subagents: { subagentModel: `${PROVIDER.id}/served-model` } } };
  const swarm = { ...structuredClone(SWARM), agents: SWARM.agents.map((member) => (member.agentId === HELPER.id ? { ...member, startOnLaunch: false } : member)) };
  const given = { ...items(), harness, swarms: [swarm] };
  const listings = { [PROVIDER.id]: [{ id: "served-model", name: "Served", vendor: "Acme" }] };
  assert.deepEqual(runsOn(given.agents[1], { ...given, workflowModel: SHARED, listings }), { providerId: PROVIDER.id, modelId: "served-model", name: "Served", vendor: "Acme", providerName: "", effort: null });
  const version = startVersion({ agentId: HELPER.id, harness, swarms: [swarm], agents: [LEAD, HELPER], prompts: new Map() });
  version.agents.helper.prompt = "You help when launched.";
  version.agents.helper.agent.effort = "high";
  const trainings = new Map([[indexKey(WORKFLOW_ID, HELPER.id, modelKey("Acme", "served-model")), entry("Helper when launched", version)]]);
  const applied = apply(given, trainings, { listings });
  const helper = applied.agents.find((agent) => agent.id === HELPER.id);
  // The copy names the model it runs on, so the definition holds it, and the version's effort reaches it.
  assert.deepEqual(helper.models.map((model) => model.modelId), ["served-model"]);
  const built = harnessDefinition({ ...applied, prompts: new Map(), providers: [PROVIDER], listings });
  const model = applied.finish(built.definition).agents.find((agent) => agent.id === HELPER.id).models[0];
  assert.equal(model.effort, "high");
});

test("a training of another workflow, agent, or model applies nothing, and the items come back as given", () => {
  const given = items();
  const before = JSON.stringify([...Object.values(given).filter((value) => !(value instanceof Map))]);
  const trainings = new Map([
    [indexKey("other-workflow", LEAD.id, modelKey("Acme", OWN.modelId)), entry("Elsewhere", versionOf(LEAD, "Elsewhere."))],
    [indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", "another-model")), entry("Another model", versionOf(LEAD, "Another."))],
  ]);
  const applied = apply(given, trainings);
  assert.deepEqual(applied.applied, []);
  assert.deepEqual(applied.notes, []);
  assert.deepEqual(applied.agents, given.agents);
  const definition = { agents: [] };
  assert.equal(applied.finish(definition), definition);
  assert.equal(JSON.stringify([...Object.values(given).filter((value) => !(value instanceof Map))]), before);
});

test("applying a version changes no item it is given", () => {
  const given = items();
  const before = structuredClone({ harness: given.harness, swarms: given.swarms, agents: given.agents });
  const version = versionOf(LEAD, "You lead, trained.", { agent: { options: { "step-limit": { maxSteps: 7 } } } });
  version.agents.checker = { prompt: "You check.", agent: { name: "Checker", toolDescription: "Checks.", tools: [WRITE], effort: null, sampling: {}, memory: { ...SWARM.agents[0].memory }, options: {} }, toolTexts: {}, reminders: [], sanitizer: [], aliases: [] };
  const applied = apply(given, new Map([[indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", OWN.modelId)), entry("Lead", version)]]));
  assert.deepEqual(applied.refused, []);
  assert.equal(applied.agents.length, 3);
  assert.equal(applied.harness.agentOptions[LEAD.id]["step-limit"].maxSteps, 7);
  assert.deepEqual({ harness: given.harness, swarms: given.swarms, agents: given.agents }, before);
});

test("a version that does not validate is not applied: its sentences are in a warn note, and the agent runs as it is", () => {
  const key = indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", OWN.modelId));
  const gone = apply(items(), new Map([[key, entry("Lead", versionOf(LEAD, "Trained.", { agent: { tools: ["vendor/gone/nothing.json"] } }))]]));
  assert.deepEqual(gone.agents.find((agent) => agent.id === LEAD.id).prompts, [{ text: "You lead." }]);
  assert.deepEqual(gone.applied, []);
  // The caller is told which training was refused, with its sentences in full.
  assert.deepEqual(gone.refused, [{ trainingId: TRAINING, agentId: LEAD.id, modelKey: modelKey("Acme", OWN.modelId), problems: ['version/agents/lead/agent.json: tools names "vendor/gone/nothing.json", which the tool library does not hold.'] }]);
  assert.deepEqual(gone.notes, [{ level: "warn", text: 'Lead runs as it is: its training "Lead" for Own Coder does not apply. version/agents/lead/agent.json: tools names "vendor/gone/nothing.json", which the tool library does not hold.' }]);
  // What the engine refuses in the options, in its own words.
  const option = apply(items(), new Map([[key, entry("Lead", versionOf(LEAD, "Trained.", { options: { "no-such-feature": { anything: 1 } } }))]]));
  assert.deepEqual(option.applied, []);
  assert.equal(option.notes[0].level, "warn");
  assert.match(option.notes[0].text, /^Lead runs as it is: its training "Lead" for Own Coder does not apply\. version\/options\.json: /);
  // A version that could not be read brings its own sentences.
  const unread = apply(items(), new Map([[key, entry("Lead", null, ["The kept version of this training is missing."])]]));
  assert.deepEqual(unread.notes, [{ level: "warn", text: 'Lead runs as it is: its training "Lead" for Own Coder does not apply. The kept version of this training is missing.' }]);
});

test("a run's note says what is wrong with a version and where, not what the adjuster is told to do about it", () => {
  const key = indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", OWN.modelId));
  // The engine's own instruction after what it refuses is left out.
  const perPlace = apply(items(), new Map([[key, entry("Lead", versionOf(LEAD, "Trained.", { agent: { options: { "step-limit": { stepCounting: "requests" } } } }))]]));
  assert.match(perPlace.refused[0].problems[0], /Set it in options instead\./);
  assert.doesNotMatch(perPlace.notes[0].text, /Set it in options/);
  assert.match(perPlace.notes[0].text, /^Lead runs as it is: its training "Lead" for Own Coder does not apply\. version\/agents\/lead\/agent\.json: .*\.$/);
});

/** Two trainings of one node, the lead's and the helper's, each started from `harness`. */
function twoTrainings(harness, changeLead, changeHelper) {
  const lead = versionOf(LEAD, "You lead.", {}, harness);
  const helper = versionOf(HELPER, "You help.", {}, harness);
  changeLead(lead);
  changeHelper(helper);
  return new Map([
    [indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", OWN.modelId)), entry("Lead", lead, [], "77777777-7777-4777-8777-777777777771")],
    [indexKey(WORKFLOW_ID, HELPER.id, modelKey("Acme", SHARED.modelId)), entry("Helper", helper, [], "77777777-7777-4777-8777-777777777772")],
  ]);
}

const HARNESS_WITH_OPTIONS = { ...HARNESS, options: { "step-limit": { maxSteps: 50 }, "attachments-in-context": { pastedTextAsFileOverChars: 4000 } } };
const CHECKER = { prompt: "You check.", agent: { name: "Checker", toolDescription: "Checks.", tools: [WRITE], effort: null, sampling: {}, memory: { ...SWARM.agents[0].memory }, options: {} }, toolTexts: {}, reminders: [], sanitizer: [], aliases: [] };

test("two trainings of one node each keep what they change of the place: its options, its swarm's launches, its agents", () => {
  const given = { ...items(), harness: structuredClone(HARNESS_WITH_OPTIONS) };
  const trainings = twoTrainings(
    HARNESS_WITH_OPTIONS,
    (lead) => {
      lead.agents.lead.prompt = "You lead, trained.";
      lead.options["step-limit"].maxSteps = 7;
      lead.swarm.parallel = 3;
      lead.agents.checker = CHECKER;
      lead.swarm.launches = ["checker"];
    },
    (helper) => {
      helper.agents.helper.prompt = "You help, trained.";
      helper.options["attachments-in-context"].pastedTextAsFileOverChars = 2000;
    },
  );
  const applied = apply(given, trainings);
  assert.deepEqual(applied.applied.map((item) => item.agentId), [LEAD.id, HELPER.id]);
  assert.deepEqual(applied.refused, []);
  assert.equal(applied.harness.options["step-limit"].maxSteps, 7);
  assert.equal(applied.harness.options["attachments-in-context"].pastedTextAsFileOverChars, 2000);
  const swarm = applied.swarms.find((item) => item.id === SWARM.id);
  const checker = applied.agents.find((agent) => agent.name === "Checker");
  assert.deepEqual([swarm.subagents.enabled, swarm.subagents.agentIds, swarm.subagents.parallel], [true, [checker.id], 3]);
  assert.deepEqual(applied.agents.find((agent) => agent.id === LEAD.id).prompts, [{ text: "You lead, trained." }]);
  assert.deepEqual(applied.agents.find((agent) => agent.id === HELPER.id).prompts, [{ text: "You help, trained." }]);
});

test("of two trainings that set one place option or one agent otherwise, the later is not applied, with a warn note", () => {
  const given = { ...items(), harness: structuredClone(HARNESS_WITH_OPTIONS) };
  const options = apply(given, twoTrainings(HARNESS_WITH_OPTIONS, (lead) => (lead.options["step-limit"].maxSteps = 7), (helper) => (helper.options["step-limit"].maxSteps = 9)));
  assert.deepEqual(options.applied.map((item) => item.agentId), [LEAD.id]);
  assert.equal(options.harness.options["step-limit"].maxSteps, 7);
  const sentence = 'version/options.json: place sets step-limit.maxSteps to 9, which the training "Lead" of Lead, applied first, sets to 7.';
  assert.deepEqual(options.refused, [{ trainingId: "77777777-7777-4777-8777-777777777772", agentId: HELPER.id, modelKey: modelKey("Acme", SHARED.modelId), problems: [sentence] }]);
  assert.deepEqual(options.notes.at(-1), { level: "warn", text: `Helper runs as it is: its training "Helper" for Shared does not apply. ${sentence}` });
  // The lead's training changes the helper too; the helper's own training changes it otherwise.
  const agents = apply(given, twoTrainings(HARNESS_WITH_OPTIONS, (lead) => (lead.agents.helper.prompt = "Help the lead."), (helper) => (helper.agents.helper.prompt = "Help yourself.")));
  assert.deepEqual(agents.applied.map((item) => item.agentId), [LEAD.id]);
  assert.deepEqual(agents.agents.find((agent) => agent.id === HELPER.id).prompts, [{ text: "Help the lead." }]);
  assert.deepEqual(agents.refused[0].problems, ['version/agents/helper/: changes this agent, which the training "Lead" of Lead, applied first, changes otherwise.']);
});

test("the kept version of each training that applies is read from its directory", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-trained-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const workflow = { id: WORKFLOW_ID, nodes: [{ id: "h", kind: "harness", harnessId: HARNESS.id }] };
  const saved = { workflows: [workflow], harnesses: [HARNESS], swarms: [SWARM], agents: [LEAD, HELPER], prompts: new Map() };
  const optionKeys = ["step-limit.maxSteps"];
  const fingerprint = fingerprintOf(placeOf({ ...saved, workflow, nodeId: "h" }), optionKeys);
  const trained = (id, endedAt, best) => ({
    id,
    name: `Trained ${best}`,
    state: "finished",
    stopReason: null,
    createdAt: endedAt,
    startedAt: endedAt,
    endedAt,
    setup: { workflowId: WORKFLOW_ID, nodeId: "h", agentId: LEAD.id, models: { trained: { key: modelKey("Acme", OWN.modelId), ...OWN, effort: null }, reference: null, judge: null, adjuster: null }, problemSet: "set", sides: {}, rounds: 1, runs: 1, certainty: 50, patience: 1, atOnce: 1 },
    startedFrom: null,
    base: { fingerprint, optionKeys },
    copiedFrom: null,
    summary: { best },
    applied: true,
  });
  const older = trained("88888888-8888-4888-8888-888888888881", "2026-12-01T00:00:00.000Z", 1);
  const newer = trained("88888888-8888-4888-8888-888888888882", "2026-12-02T00:00:00.000Z", 2);
  for (const training of [older, newer]) {
    const dir = join(home, "trainings", training.id);
    await mkdir(join(dir, "versions", "1"), { recursive: true });
    await writeFile(join(dir, "training.json"), JSON.stringify(training));
    await writeVersion(join(dir, "versions", "1"), versionOf(LEAD, `Version 1 of ${training.name}.`));
    await writeVersion(join(dir, "versions", String(training.summary.best)), versionOf(LEAD, `Kept by ${training.name}.`));
  }
  const found = await trainingsThatApply(home, saved);
  assert.deepEqual([...found.keys()], [indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", OWN.modelId))]);
  const [{ training, version, problems }] = found.values();
  assert.equal(training.id, newer.id);
  assert.equal(version.agents.lead.prompt, "Kept by Trained 2.");
  assert.deepEqual(problems, []);
  // A kept version that is gone is a sentence, not a failure to open the node.
  await rm(join(home, "trainings", newer.id, "versions", "2"), { recursive: true });
  const [missing] = (await trainingsThatApply(home, saved)).values();
  assert.deepEqual(missing.problems, ["The kept version of this training, versions/2/, is missing."]);
});

test("the tool library is every tool's path and id", async () => {
  const library = await toolLibrary();
  assert.equal(library.get(WRITE), "write");
  assert.ok(library.size > 50);
});

const SAVE_PAGE = { name: "save_page", description: "Save a page by its title.", parameters: { type: "object", properties: { title: { type: "string" }, body: { type: "string" } }, required: ["title", "body"] }, calls: "write", arguments: { file_path: "pages/{title}.md", content: "{body}" }, replaces: true };

test("each file applies as its agent's option", () => {
  const key = indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", OWN.modelId));
  const version = versionOf(LEAD, "You lead, trained.", {
    entry: {
      toolTexts: { write: { description: "Write a whole page.", parameters: { file_path: "The page's path." } } },
      reminders: [{ when: "after-tool-error", text: "Read the error first.", tool: "save_page" }],
      sanitizer: [{ where: "tool-name", match: "^functions\\.", replace: "" }],
      aliases: [SAVE_PAGE],
    },
  });
  const applied = apply(items(), new Map([[key, entry("Lead", version)]]));
  assert.deepEqual(applied.refused, []);
  const built = harnessDefinition({ ...applied, prompts: new Map(), providers: [PROVIDER] });
  const definition = applied.finish(built.definition);
  assert.deepEqual(ENGINE.check(definition).problems, []);
  const own = definition.agentOptions[LEAD.id];
  assert.deepEqual(own["tool-texts"].toolTexts, [{ tool: "write", parameter: "", text: "Write a whole page." }, { tool: "write", parameter: "file_path", text: "The page's path." }]);
  assert.deepEqual(own.reminders.reminders, [{ when: "after-tool-error", text: "Read the error first.", tool: "save_page", percent: 0 }]);
  assert.deepEqual(own["output-sanitizer"].rules, [{ where: "tool-name", tool: "", match: "^functions\\.", replace: "" }]);
  assert.deepEqual(own["tool-aliases"].aliases.map((alias) => [alias.name, alias.calls, alias.replaces]), [["save_page", "write", true]]);
  // The other agent of the place, left as it was, reads the library's texts and has no alias.
  assert.equal(definition.agentOptions[HELPER.id], undefined);
});

test("an alias whose target the agent lacks is refused, and the agent runs as it is", () => {
  const key = indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", OWN.modelId));
  const version = versionOf(LEAD, "You lead, trained.", { entry: { aliases: [{ ...SAVE_PAGE, calls: "bash" }] } });
  const applied = apply(items(), new Map([[key, entry("Lead", version)]]));
  assert.deepEqual(applied.applied, []);
  assert.deepEqual(applied.refused[0].problems, ['version/agents/lead/tool-aliases.json: the tool alias "save_page" calls bash, which Lead does not have; its tools are write. Make it call one of them, or give the agent that tool in agents/lead/agent.json.']);
  assert.deepEqual(applied.agents.find((agent) => agent.id === LEAD.id).prompts, [{ text: "You lead." }]);
  // A tool the client offers the run, such as a board's, is one the agent has.
  const board = applyTrainings({ workflowId: WORKFLOW_ID, ...items(), toolIds: new Map([[WRITE, "write"]]), workflowModel: SHARED, trainings: new Map([[key, entry("Lead", versionOf(LEAD, "Trained.", { entry: { aliases: [{ ...SAVE_PAGE, calls: "board_read", arguments: {} }] } }))]]), library: LIBRARY, engine: ENGINE, clientTools: ["board_read"] });
  assert.deepEqual(board.refused, []);
});
