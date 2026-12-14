// A trained version applied in memory when a run's harness node opens (trained-versions.mjs): the training that applies
// to a workflow, an agent, and the model that agent runs on is found by its key, and its version is applied to copies
// of the place's items; the saved items stay as they are.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkDefinition } from "../../engine/definition/check.mjs";
import { features } from "../../engine/features/index.mjs";
import { families } from "../../engine/tools/index.mjs";
import { harnessDefinition } from "../harness-definition.mjs";
import { modelKey } from "../public/model-key.js";
import { normalizeHarness } from "../public/harness.js";
import { normalizeSwarm } from "../public/swarm.js";
import { applyTrainings, runsOn, toolLibrary, trainingsThatApply } from "../trained-versions.mjs";
import { fingerprintOf, indexKey, placeOf } from "../training-store.mjs";
import { startVersion, writeVersion } from "../training-version.mjs";

const WRITE = "vendor/deepseek-harness/files/write.json";
const PROVIDER = { id: "11111111-1111-4111-8111-111111111111", kind: "custom", name: "Local", baseURL: "http://127.0.0.1:9/v1", apiKey: "", api: "openai" };
const OWN = { providerId: PROVIDER.id, modelId: "acme/Own-Coder-7B", name: "Own Coder", vendor: "Acme", providerName: "Local", effort: null };
const SHARED = { providerId: PROVIDER.id, modelId: "shared-model", name: "Shared", vendor: "Acme", providerName: "Local", effort: null };
const LEAD = { id: "22222222-2222-4222-8222-222222222222", name: "Lead", description: "", toolDescription: "", models: [OWN], prompts: [{ text: "You lead." }], tools: [WRITE] };
const HELPER = { id: "66666666-6666-4666-8666-666666666666", name: "Helper", description: "", toolDescription: "", models: [], prompts: [{ text: "You help." }], tools: [WRITE] };
const SWARM = { id: "33333333-3333-4333-8333-333333333333", ...normalizeSwarm({ name: "Team", agents: [{ agentId: LEAD.id, startOnLaunch: true }, { agentId: HELPER.id, startOnLaunch: true }] }, new Set([LEAD.id, HELPER.id])) };
const HARNESS = { id: "44444444-4444-4444-8444-444444444444", ...normalizeHarness({ name: "Doer", swarmIds: [SWARM.id] }) };
const WORKFLOW_ID = "55555555-5555-4555-8555-555555555555";
const ENGINE = { check: (definition) => checkDefinition(definition, { features, families }) };
const LIBRARY = new Map([[WRITE, "write"]]);

/** The place's items, fresh for each test. */
const items = () => ({ harness: structuredClone(HARNESS), swarms: [structuredClone(SWARM)], agents: [structuredClone(LEAD), structuredClone(HELPER)], prompts: new Map() });

/** A version of `agent` with its own prompt, as the adjuster would leave it. */
function versionOf(agent, prompt, change = {}) {
  const version = startVersion({ agent, swarm: SWARM, harness: HARNESS, prompts: new Map(), model: null });
  return { ...version, prompt, ...change, agent: { ...version.agent, ...change.agent } };
}

const entry = (name, version, problems = [], id = "77777777-7777-4777-8777-777777777777") => ({ training: { id, name }, version, problems });

function apply(given, trainings, { workflowModel = SHARED, listings = {} } = {}) {
  return applyTrainings({ workflowId: WORKFLOW_ID, nodeId: "h", ...given, toolIds: new Map([[WRITE, "write"]]), workflowModel, listings, trainings, library: LIBRARY, engine: ENGINE });
}

test("an agent with its own model is matched by that model", () => {
  const trainings = new Map([
    // The lead's own model, by its key: another provider's prefix and case make the same key.
    [indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", "other/own-coder-7b")), entry("Lead on its own model", versionOf(LEAD, "You lead, trained."))],
    // The workflow's model is not the lead's: this training is for another model.
    [indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", SHARED.modelId)), entry("Lead on the shared model", versionOf(LEAD, "Wrong version."))],
    // The helper has no model of its own, so it runs on the workflow's.
    [indexKey(WORKFLOW_ID, HELPER.id, modelKey("Acme", SHARED.modelId)), entry("Helper on the shared model", versionOf(HELPER, "You help, trained."))],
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
  const trainings = new Map([[indexKey(WORKFLOW_ID, HELPER.id, modelKey("Acme", "served-model")), entry("Helper when launched", versionOf(HELPER, "You help when launched.", { agent: { effort: "high" } }))]]);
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
  const version = versionOf(LEAD, "You lead, trained.", { options: { agent: { "step-limit": { maxSteps: 7 } }, place: {} }, helpers: { checker: { prompt: "You check.", agent: { name: "Checker", toolDescription: "Checks.", tools: [WRITE], effort: null, sampling: {}, options: {} } } } });
  const applied = apply(given, new Map([[indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", OWN.modelId)), entry("Lead", version)]]));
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
  assert.deepEqual(gone.refused, [{ trainingId: "77777777-7777-4777-8777-777777777777", agentId: LEAD.id, modelKey: modelKey("Acme", OWN.modelId), problems: ['version/agent.json: tools names "vendor/gone/nothing.json", which the tool library does not hold.'] }]);
  assert.deepEqual(gone.notes, [{ level: "warn", text: 'Lead runs as it is: its training "Lead" for Own Coder does not apply. version/agent.json: tools names "vendor/gone/nothing.json", which the tool library does not hold.' }]);
  // What the engine refuses in the options, in its own words.
  const option = apply(items(), new Map([[key, entry("Lead", versionOf(LEAD, "Trained.", { options: { agent: {}, place: { "no-such-feature": { anything: 1 } } } }))]]));
  assert.deepEqual(option.applied, []);
  assert.equal(option.notes[0].level, "warn");
  assert.match(option.notes[0].text, /^Lead runs as it is: its training "Lead" for Own Coder does not apply\. version\/options\.json: /);
  // A version that could not be read brings its own sentences.
  const unread = apply(items(), new Map([[key, entry("Lead", null, ["The kept version of this training is missing."])]]));
  assert.deepEqual(unread.notes, [{ level: "warn", text: 'Lead runs as it is: its training "Lead" for Own Coder does not apply. The kept version of this training is missing.' }]);
});

test("a run's note says what is wrong with a version and where, not what the adjuster is told to do about it", () => {
  const key = indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", OWN.modelId));
  const launching = apply(items(), new Map([[key, entry("Lead", versionOf(LEAD, "Trained.", { swarm: { ...versionOf(LEAD, "").swarm, launches: ["nobody"] } }))]]));
  assert.match(launching.refused[0].problems[0], /place\/helpers\.md/);
  assert.deepEqual(launching.notes, [{ level: "warn", text: 'Lead runs as it is: its training "Lead" for Own Coder does not apply. version/swarm.json: launches names "nobody", which is neither an agent of the place\'s swarm nor a helper of version/helpers/.' }]);
  // The engine's own instruction after what it refuses is left out too.
  const perPlace = apply(items(), new Map([[key, entry("Lead", versionOf(LEAD, "Trained.", { options: { agent: { "step-limit": { stepCounting: "requests" } }, place: {} } }))]]));
  assert.match(perPlace.refused[0].problems[0], /Set it in options instead\./);
  assert.doesNotMatch(perPlace.notes[0].text, /Set it in options/);
  assert.match(perPlace.notes[0].text, /^Lead runs as it is: its training "Lead" for Own Coder does not apply\. version\/options\.json: .*\.$/);
});

/** Two trainings of one node, the lead's and the helper's, each started from `harness`. */
function twoTrainings(harness, changeLead, changeHelper) {
  const start = (agent) => startVersion({ agent, swarm: SWARM, harness, prompts: new Map(), model: null });
  const lead = { ...start(LEAD), prompt: "You lead, trained." };
  const helper = { ...start(HELPER), prompt: "You help, trained." };
  changeLead(lead);
  changeHelper(helper);
  return new Map([
    [indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", OWN.modelId)), entry("Lead", lead, [], "77777777-7777-4777-8777-777777777771")],
    [indexKey(WORKFLOW_ID, HELPER.id, modelKey("Acme", SHARED.modelId)), entry("Helper", helper, [], "77777777-7777-4777-8777-777777777772")],
  ]);
}

const HARNESS_WITH_OPTIONS = { ...HARNESS, options: { "step-limit": { maxSteps: 50 }, "attachments-in-context": { pastedTextAsFileOverChars: 4000 } } };
const CHECKER = { prompt: "You check.", agent: { name: "Checker", toolDescription: "Checks.", tools: [WRITE], effort: null, sampling: {}, options: {} } };

test("two trainings of one node each keep what they change of the place: its options and its swarm's launches", () => {
  const given = { ...items(), harness: structuredClone(HARNESS_WITH_OPTIONS) };
  const trainings = twoTrainings(
    HARNESS_WITH_OPTIONS,
    (lead) => {
      lead.options.place["step-limit"].maxSteps = 7;
      lead.swarm.parallel = 3;
      lead.helpers = { checker: CHECKER };
    },
    (helper) => {
      helper.options.place["attachments-in-context"].pastedTextAsFileOverChars = 2000;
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
  // The helper's version launches nothing, so the helper is not given the tool that launches.
  assert.deepEqual(applied.agents.find((agent) => agent.id === HELPER.id).tools, [WRITE]);
});

test("of two trainings that set one place option otherwise, the later is not applied, with a warn note", () => {
  const given = { ...items(), harness: structuredClone(HARNESS_WITH_OPTIONS) };
  const trainings = twoTrainings(
    HARNESS_WITH_OPTIONS,
    (lead) => {
      lead.options.place["step-limit"].maxSteps = 7;
    },
    (helper) => {
      helper.options.place["step-limit"].maxSteps = 9;
    },
  );
  const applied = apply(given, trainings);
  assert.deepEqual(applied.applied.map((item) => item.agentId), [LEAD.id]);
  assert.equal(applied.harness.options["step-limit"].maxSteps, 7);
  assert.deepEqual(applied.agents.find((agent) => agent.id === HELPER.id).prompts, [{ text: "You help." }]);
  const sentence = 'version/options.json: place sets step-limit.maxSteps to 9, which the training "Lead" of Lead, applied first, sets to 7.';
  assert.deepEqual(applied.refused, [{ trainingId: "77777777-7777-4777-8777-777777777772", agentId: HELPER.id, modelKey: modelKey("Acme", SHARED.modelId), problems: [sentence] }]);
  assert.deepEqual(applied.notes.at(-1), { level: "warn", text: `Helper runs as it is: its training "Helper" for Shared does not apply. ${sentence}` });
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
  assert.equal(version.prompt, "Kept by Trained 2.");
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

test("each file applies as the trained agent's option", () => {
  const key = indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", OWN.modelId));
  const version = versionOf(LEAD, "You lead, trained.", {
    toolTexts: { write: { description: "Write a whole page.", parameters: { file_path: "The page's path." } } },
    reminders: [{ when: "after-tool-error", text: "Read the error first.", tool: "save_page" }],
    sanitizer: [{ where: "tool-name", match: "^functions\\.", replace: "" }],
    aliases: [SAVE_PAGE],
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
  // The other agent of the place reads the library's texts and has no alias.
  assert.equal(definition.agentOptions[HELPER.id], undefined);
});

test("an alias whose target the agent lacks is refused, and the agent runs as it is", () => {
  const key = indexKey(WORKFLOW_ID, LEAD.id, modelKey("Acme", OWN.modelId));
  const version = versionOf(LEAD, "You lead, trained.", { aliases: [{ ...SAVE_PAGE, calls: "bash" }] });
  const applied = apply(items(), new Map([[key, entry("Lead", version)]]));
  assert.deepEqual(applied.applied, []);
  assert.deepEqual(applied.refused[0].problems, ['version/tool-aliases.json: the tool alias "save_page" calls bash, which the trained agent does not have; its tools are write. Make it call one of them, or give the agent that tool in agent.json.']);
  assert.deepEqual(applied.agents.find((agent) => agent.id === LEAD.id).prompts, [{ text: "You lead." }]);
  // A tool the client offers the run, such as a board's, is one the agent has.
  const board = applyTrainings({ workflowId: WORKFLOW_ID, ...items(), toolIds: new Map([[WRITE, "write"]]), workflowModel: SHARED, trainings: new Map([[key, entry("Lead", versionOf(LEAD, "Trained.", { aliases: [{ ...SAVE_PAGE, calls: "board_read", arguments: {} }] }))]]), library: LIBRARY, engine: ENGINE, clientTools: ["board_read"] });
  assert.deepEqual(board.refused, []);
});
