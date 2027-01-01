import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import family, { harnessModels, optionRefusal } from "./family.mjs";
import { agentOfLaunch, declaredEnum, declaredRequired, inBackground, labelOfLaunch, leftOutAllowed, SHOWN_REQUIRED, subagentParameters, withoutBlanks } from "./plugin.mjs";
import { descriptionOf, LIBRARY, libraryTool, parametersOf, replaceAppendix, withEfforts, withModels, withoutLaunchLimit } from "./texts.mjs";
import { problemsOfFamily } from "../../definition/options.mjs";

const SUBAGENTS = { maxDepth: 1, childContext: "fresh", subagentResult: "foreground", childModelChoice: "agent", resumeChild: true };
const agent = (id, tools = [], models = [{ providerId: "p", modelId: `${id}-m` }]) => ({ id, name: id.toUpperCase(), tools, models });
const swarm = (extra = {}) => ({
  id: "s",
  name: "S",
  agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "coder", startOnLaunch: false }],
  subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false },
  messaging: true,
  switchModel: true,
  switchEffort: true,
  ...extra,
});

test("the family declares valid tools, each with a live class", () => {
  assert.deepEqual(problemsOfFamily(family), []);
  for (const tool of family.tools) assert.ok(tool.classes.some((item) => item.on === "live"), tool.id);
});

test("every registered tool has a library file and a prompt whose parameters match", () => {
  for (const [id, entry] of Object.entries(LIBRARY)) {
    const json = JSON.parse(readFileSync(new URL(`../../../${entry.file}`, import.meta.url), "utf8"));
    assert.equal(json.id, id);
    assert.equal(json.prompt, entry.prompt);
    const prompt = readFileSync(new URL(`../../../prompts/${entry.prompt}`, import.meta.url), "utf8");
    for (const parameter of json.parameters) assert.ok(prompt.includes(`- ${parameter.name}: ${parameter.description}`), `${id} ${parameter.name}`);
    const { description } = libraryTool(id);
    assert.ok(description.length > 40 && !description.includes("## Parameters") && !description.startsWith("---"), id);
  }
});

test("a prompt file's description leaves out its front matter and parameters", () => {
  assert.equal(descriptionOf("---\nname: x\n---\n\nDo it.\n\nMore.\n\n## Parameters\n\n- a: b\n"), "Do it.\n\nMore.");
});

test("appendices replace the paragraph the harness fills, as web/runtime/swarm-state.mjs did", () => {
  assert.equal(replaceAppendix("A.\n\nThe harness appends x.\n\nB.", "List"), "A.\n\nList\n\nB.");
  assert.equal(replaceAppendix("A.", "List"), "A.\n\nList");
  assert.equal(withModels("A.", [{ id: "m", name: "M", provider: "r" }, { id: "n", name: "N", provider: "r" }], "n"), "A.\n\nYour models:\nm: M (r)\nn: N (r) [current]");
  assert.equal(withEfforts("A.", ["low", "high"], "high"), "A.\n\nLevels of your current model:\nlow\nhigh [current]");
  assert.equal(withEfforts("A.", [], null), "A.\n\nLevels of your current model:\nYour current model reports no levels.");
});

test("the launch tool speaks of a limit in all only to an agent whose swarm sets one", () => {
  const { description } = libraryTool("subagent");
  assert.match(description, /Your swarm limits how many subagents it launches in all/);
  assert.doesNotMatch(withoutLaunchLimit(description), /limit/);
  assert.match(withoutLaunchLimit(description), /^Launch another agent of your swarm[\s\S]*The harness appends/);
  const configOf = (subagents) => {
    const definition = { agents: [agent("lead", ["subagent"]), agent("coder")], swarms: [swarm({ subagents: { ...swarm().subagents, ...subagents } })] };
    return family.compile({ definition, agent: definition.agents[0], tools: ["subagent"], options: { subagents: SUBAGENTS }, routes: { p: "lw-p" } }).preset[0].config;
  };
  assert.equal(configOf({}).launchLimit, true);
  assert.equal(configOf({ serial: null }).launchLimit, false);
});

test("parameters keep the names asked for, their library types as schemas, and additionalProperties", () => {
  const spec = parametersOf(
    [
      { name: "a", type: "string", required: true, description: "A" },
      { name: "b", type: "array<string>", description: "B" },
      { name: "c", type: "object", additionalProperties: true, description: "C" },
      { name: "d", type: '"x" | "y"', description: "D" },
    ],
    (name) => name !== "a",
  );
  assert.deepEqual(spec, {
    b: { type: "array", items: { type: "string" }, description: "B" },
    c: { type: "object", additionalProperties: true, description: "C" },
    d: { type: "string", enum: ["x", "y"], description: "D" },
  });
});

test("the subagent tool keeps task_id, model, background, and output_schema only under the options that use them", () => {
  const keep = subagentParameters({ resumeChild: false, childModelChoice: "agent", subagentResult: "foreground", structured: false });
  assert.deepEqual(["prompt", "task_id", "model", "background", "output_schema"].filter(keep), ["prompt"]);
  const all = subagentParameters({ resumeChild: true, childModelChoice: "caller-may-pick", subagentResult: "model-chooses", structured: true });
  assert.deepEqual(["task_id", "model", "background", "output_schema"].filter(all), ["task_id", "model", "background", "output_schema"]);
  assert.equal(inBackground("background", false), true);
  assert.equal(inBackground("foreground", true), false);
  assert.equal(inBackground("model-chooses", true), true);
  assert.equal(inBackground("model-chooses", undefined), false);
});

test("an optional text sent empty or blank is left out, and any other value is kept", () => {
  assert.deepEqual(withoutBlanks({ prompt: "P", task_id: "", name: "  ", model: "\n", description: " ", agent: "" }), { prompt: "P" });
  assert.deepEqual(withoutBlanks({ prompt: "", task_id: "none", name: "coder-2", model: "m", description: "D", agent: "coder" }), {
    prompt: "",
    task_id: "none",
    name: "coder-2",
    model: "m",
    description: "D",
    agent: "coder",
  });
  assert.deepEqual(withoutBlanks({ description: "", name: "" }, ["name"]), { description: "" });
});

test("a launch without agent goes to the one agent the caller may launch, and to none when it may launch several", () => {
  const one = [{ agentId: "coder", code: "coder" }];
  const two = [...one, { agentId: "scout", code: "code-scout" }];
  assert.equal(agentOfLaunch(undefined, one), "coder");
  assert.equal(agentOfLaunch(undefined, two), undefined);
  assert.equal(agentOfLaunch(undefined, []), undefined);
  assert.equal(agentOfLaunch("spy", one), "spy");
});

test("the launch tool's declaration marks agent required, while a call's arguments are checked without that mark", () => {
  const library = libraryTool("subagent").parameters;
  assert.deepEqual(library.filter((item) => item.required).map((item) => item.name), ["prompt", "agent"]);
  const checked = parametersOf(leftOutAllowed(library, SHOWN_REQUIRED));
  assert.equal(checked.prompt.required, true);
  assert.equal(checked.agent.required, undefined);
  assert.equal(checked.agent.description, library.find((item) => item.name === "agent").description);
  const execute = async () => "";
  const definition = { name: "subagent", parameters: { type: "object", properties: { description: {}, prompt: {}, agent: {}, task_id: {} }, required: ["prompt"] }, execute };
  const declared = declaredRequired(definition, SHOWN_REQUIRED);
  assert.deepEqual(declared.parameters.required, ["prompt", "agent"]);
  assert.deepEqual(declared.parameters.properties, definition.parameters.properties);
  assert.equal(declared.execute, execute);
  assert.deepEqual(definition.parameters.required, ["prompt"]);
});

test("the launch tool's declaration closes agent to the codes the caller may launch, in their order, while a call's arguments are checked without that", () => {
  const execute = async () => "";
  const definition = { name: "subagent", parameters: { type: "object", properties: { prompt: { type: "string" }, agent: { type: "string", description: "Which" } }, required: ["prompt"] }, execute };
  const declared = declaredEnum(definition, "agent", ["scout", "builder"]);
  assert.deepEqual(declared.parameters, { type: "object", properties: { prompt: { type: "string" }, agent: { type: "string", description: "Which", enum: ["scout", "builder"] } }, required: ["prompt"] });
  assert.equal(declared.execute, execute);
  assert.equal(definition.parameters.properties.agent.enum, undefined, "the schema the call is checked against stays as it was");
  assert.equal(declaredEnum(definition, "agent", []), definition, "a schema's enum is never empty");
});

test("a launch's label is its description, or the first words of its prompt when it gives none", () => {
  assert.equal(labelOfLaunch({ description: "fix the bug", prompt: "Fix the bug in a.txt." }), "fix the bug");
  assert.equal(labelOfLaunch({ prompt: "Fix the bug in a.txt.\nThen run the tests." }), "Fix the bug in a.txt.");
});

test("the harness's options withhold the fork tool, the model list, and the launch tools at depth 0", () => {
  assert.equal(optionRefusal("subagent_fork", SUBAGENTS), "the harness's subagent context is fresh");
  assert.equal(optionRefusal("subagent_fork", { ...SUBAGENTS, childContext: "model-chooses" }), null);
  assert.equal(optionRefusal("list_subagent_models", SUBAGENTS), "the harness does not let a caller pick a subagent's model");
  assert.equal(optionRefusal("subagent", { ...SUBAGENTS, maxDepth: 0 }), "the harness's delegation depth is 0");
  assert.equal(optionRefusal("list_agents", SUBAGENTS), null);
});

test("the harness's models are every agent's, once each", () => {
  const definition = { agents: [agent("a", [], [{ providerId: "p", modelId: "x" }]), agent("b", [], [{ providerId: "p", modelId: "x" }, { providerId: "p", modelId: "y" }])] };
  assert.deepEqual(harnessModels(definition, { p: "lw-p" }).map((model) => model.id), ["x", "y"]);
});

test("compile offers what the swarm and options allow, notes the rest, and lists the launchable agents", () => {
  const lead = agent("lead", ["subagent", "subagent_fork", "send_message", "list_agents", "set_model", "structured_output"]);
  const coder = agent("coder", ["structured_output"]);
  const definition = { agents: [lead, coder], swarms: [swarm()], agentOptions: {} };
  const options = { subagents: SUBAGENTS, "agent-definition": { agentMode: "all" } };
  const out = family.compile({ definition, agent: lead, tools: lead.tools, options, routes: { p: "lw-p" } });
  assert.deepEqual(Object.keys(out.surface), ["subagent", "send_message", "list_agents", "structured_output"]);
  assert.deepEqual(out.notes, [
    "The tool subagent_fork is not offered to LEAD: the harness's subagent context is fresh.",
    "The tool set_model is not offered to LEAD: its swarm does not let agents switch their own model, or it has only one model.",
  ]);
  const config = out.preset[0].config;
  assert.deepEqual(config.tools, ["subagent", "send_message", "list_agents"]);
  assert.deepEqual(config.launchable, [{ agentId: "coder", code: "coder" }]);
  assert.equal(config.launchableText, "Available agent types and the tools they have access to:\n- coder: CODER");
  assert.equal(config.structured, true);
  const quiet = family.compile({ definition, agent: coder, tools: coder.tools, options, routes: {} });
  assert.deepEqual(quiet.preset, []);
  assert.deepEqual(Object.keys(quiet.surface), ["structured_output"]);
});
