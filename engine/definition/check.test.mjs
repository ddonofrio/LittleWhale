// Checking a definition: every problem at once, with a path and a sentence, and the definition completed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDefinition, leadOf } from "./check.mjs";

const presets = (littlewhale, deepseek = littlewhale, kilo = littlewhale, unsloth = littlewhale) => ({ littlewhale, deepseek, kilo, unsloth });

const features = [
  {
    id: "turns",
    title: "Turns",
    options: [
      { id: "maxSteps", kind: "number", min: 1, max: 100, unlimited: true, perAgent: true, presets: presets(20, null, 50, null) },
      { id: "mode", kind: "select", choices: [{ id: "remind" }, { id: "ask" }], presets: presets("remind", "remind", "ask") },
    ],
    compile: () => ({}),
  },
  {
    id: "tool-output",
    title: "Tool output",
    options: [{ id: "maxLines", kind: "number", min: 1, max: 1000, presets: presets(200, 1000, 500) }],
    compile: () => ({}),
  },
];
const families = [{ id: "files", title: "Files", tools: [{ id: "read", classes: [{ id: "valid", on: "scripted" }] }, { id: "write", classes: [{ id: "valid", on: "scripted" }] }], compile: () => ({}) }];
const registries = { features, families };

const base = () => ({
  version: 1,
  name: "Review",
  preset: "littlewhale",
  providers: [{ id: "local", kind: "ollama", api: "openai", baseURL: "http://127.0.0.1:11434/v1" }],
  agents: [
    { id: "lead", name: "Lead", description: "Leads.", toolDescription: "", models: [{ providerId: "local", modelId: "qwen3:4b" }], prompt: "You lead.", tools: ["read"] },
    { id: "helper", name: "Helper", description: "", toolDescription: "Helps.", models: [{ providerId: "local", modelId: "qwen3:1.7b", effort: "low", sampling: { temperature: 0.6, topK: 20 } }], prompt: "", tools: [] },
  ],
  swarms: [{ id: "main", name: "Main", agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "helper" }] }],
});

/** The definition with `change` applied to a fresh copy. */
const changed = (change) => {
  const value = base();
  change(value);
  return value;
};
const check = (value) => checkDefinition(value, registries);
const paths = (value) => check(value).problems.map((problem) => problem.path);
const full = { fullContext: "readwrite", compactedContext: "readwrite", dialogue: "read", episodic: "readwrite", plans: "readwrite" };

test("a well-formed definition is ok and comes back completed", () => {
  const result = check(base());
  assert.deepEqual(result.problems, []);
  assert.equal(result.ok, true);
  assert.deepEqual(result.definition, {
    version: 1,
    name: "Review",
    preset: "littlewhale",
    providers: [{ id: "local", kind: "ollama", api: "openai", baseURL: "http://127.0.0.1:11434/v1" }],
    agents: [
      { id: "lead", name: "Lead", description: "Leads.", toolDescription: "", models: [{ providerId: "local", modelId: "qwen3:4b", input: ["text"] }], prompt: "You lead.", tools: ["read"] },
      { id: "helper", name: "Helper", description: "", toolDescription: "Helps.", models: [{ providerId: "local", modelId: "qwen3:1.7b", effort: "low", sampling: { temperature: 0.6, topK: 20 }, input: ["text"] }], prompt: "", tools: [] },
    ],
    swarms: [{
      id: "main",
      name: "Main",
      agents: [{ agentId: "lead", startOnLaunch: true, memory: full }, { agentId: "helper", startOnLaunch: false, memory: full }],
      switchModel: true,
      switchEffort: true,
      subagents: { enabled: false, agentIds: ["lead"], parallel: 1, serial: 4, stopOthers: false },
      messaging: true,
    }],
    options: { turns: { maxSteps: 20, mode: "remind" }, "tool-output": { maxLines: 200 } },
    agentOptions: {},
  });
});

test("the completed definition shares nothing with the value it was given", () => {
  const value = base();
  const { definition } = check(value);
  definition.agents[0].tools.push("write");
  definition.agents[1].models[0].sampling.temperature = 1;
  assert.deepEqual(value.agents[0].tools, ["read"]);
  assert.equal(value.agents[1].models[0].sampling.temperature, 0.6);
});

test("a value that is not an object is one problem and no definition", () => {
  for (const value of [null, undefined, "x", 3, []]) {
    assert.deepEqual(check(value), {
      ok: false,
      problems: [{ path: "", message: "A definition must be an object: { version: 1, name, preset, providers, agents, swarms, options, agentOptions, mcpServers, services }." }],
      definition: null,
    });
  }
});

test("malformed values of every field are reported, never thrown", () => {
  const values = [
    { version: 1, providers: [null, 3], agents: [null, { models: [null, { sampling: 4 }], tools: [5] }], swarms: [null, { agents: [null, 2], subagents: [] }] },
    { version: 1, providers: {}, agents: "a", swarms: 1, options: [], agentOptions: 2 },
    { ...base(), options: { turns: null, other: 1 }, agentOptions: { lead: null, helper: { turns: 1 } } },
    { ...base(), swarms: [{ id: "s", agents: [{ agentId: "lead", memory: [] }] }] },
  ];
  for (const value of values) {
    const result = checkDefinition(value, registries);
    assert.equal(result.ok, false);
    assert.ok(result.problems.length > 0);
    assert.equal(result.definition, null);
    for (const problem of result.problems) {
      assert.equal(typeof problem.path, "string");
      assert.match(problem.message, /^\S.*\.$/);
    }
  }
});

test("every problem is reported at once", () => {
  const value = changed((definition) => {
    definition.version = 2;
    definition.providers[0].api = "grpc";
    definition.agents[1].models[0].providerId = "cloud";
    definition.swarms[0].agents[1].agentId = "ghost";
  });
  assert.deepEqual(paths(value), ["version", "providers[0].api", "agents[1].models[0].providerId", "swarms[0].agents[1].agentId"]);
});

test("the registries default to none, so every tool is unknown", () => {
  assert.deepEqual(checkDefinition(base()).problems.map((problem) => problem.path), ["agents[0].tools[0]"]);
});

test("version must be 1", () => {
  assert.deepEqual(check(changed((definition) => { definition.version = 2; })).problems, [{ path: "version", message: "version must be 1; it is 2." }]);
  assert.deepEqual(paths(changed((definition) => { delete definition.version; })), ["version"]);
});

test("an unknown field of the definition is a problem", () => {
  assert.deepEqual(check(changed((definition) => { definition.agent = []; })).problems, [
    { path: "agent", message: 'Unknown field "agent". Remove it, or check its spelling: a definition holds version, name, preset, providers, agents, swarms, options, agentOptions, mcpServers, services.' },
  ]);
});

test("the name is a string of at most 80 characters, trimmed, and New Harness when empty", () => {
  assert.deepEqual(check(changed((definition) => { definition.name = "x".repeat(81); })).problems, [{ path: "name", message: "name is 81 characters long. Shorten it to 80 at most." }]);
  assert.deepEqual(paths(changed((definition) => { definition.name = 3; })), ["name"]);
  assert.equal(check(changed((definition) => { definition.name = "  Review  "; })).definition.name, "Review");
  assert.equal(check(changed((definition) => { delete definition.name; })).definition.name, "New Harness");
});

test("the preset is one of the four and defaults to littlewhale", () => {
  assert.deepEqual(check(changed((definition) => { definition.preset = "openhands"; })).problems, [
    { path: "preset", message: 'preset "openhands" is not a preset. Use one of littlewhale, deepseek, kilo, unsloth.' },
  ]);
  assert.equal(check(changed((definition) => { delete definition.preset; })).definition.preset, "littlewhale");
});

test("provider ids are unique and well formed", () => {
  const value = changed((definition) => {
    definition.providers.push({ id: "local", kind: "x", api: "openai" }, { id: "has space", kind: "x", api: "openai" });
  });
  assert.deepEqual(check(value).problems, [
    { path: "providers[1].id", message: 'Provider id "local" is used twice. Give each provider its own id.' },
    { path: "providers[2].id", message: 'Provider id "has space" must start with a letter or digit and hold only letters, digits, dots, hyphens, or underscores, at most 128 characters.' },
  ]);
});

test("a provider has a kind, a known api, and an http(s) base URL or none", () => {
  const value = changed((definition) => {
    definition.providers = [{ id: "a", kind: "", api: "grpc", baseURL: "ftp://x" }, { id: "b", kind: "openrouter", api: "anthropic" }];
  });
  const result = check(changed((definition) => { definition.providers = value.providers; definition.agents.forEach((agent) => agent.models.forEach((model) => { model.providerId = "b"; })); }));
  assert.deepEqual(result.problems, [
    { path: "providers[0].kind", message: 'Provider "a" has no kind. Say which kind of provider it is, such as "openrouter" or "ollama".' },
    { path: "providers[0].api", message: 'Provider "a" has api "grpc". Use one of openai, anthropic, google, azure, other.' },
    { path: "providers[0].baseURL", message: 'The baseURL of provider "a" must be an http or https URL, or empty; it is "ftp://x".' },
  ]);
  const ok = check(changed((definition) => { definition.providers[0] = { id: "local", kind: "openrouter", api: "anthropic" }; }));
  assert.equal(ok.definition.providers[0].baseURL, "");
});

test("a provider that holds an API key is a problem", () => {
  assert.deepEqual(check(changed((definition) => { definition.providers[0].apiKey = "sk-x"; })).problems, [
    { path: "providers[0].apiKey", message: "A definition holds no API key. Remove apiKey and give the key to engine.open in secrets, under the provider's id." },
  ]);
});

test("an unknown field of a provider is a problem", () => {
  assert.deepEqual(paths(changed((definition) => { definition.providers[0].url = "http://x"; })), ["providers[0].url"]);
});

test("agent ids are unique and each agent has a name", () => {
  const value = changed((definition) => {
    definition.agents.push({ ...base().agents[1] }, { id: "third", name: " ", models: [] });
  });
  assert.deepEqual(check(value).problems, [
    { path: "agents[2].id", message: 'Agent id "helper" is used twice. Give each agent its own id.' },
    { path: "agents[3].name", message: 'Agent "third" has no name. Give it a name of at most 80 characters.' },
  ]);
});

test("an agent's texts are strings and default to empty, and its models and tools to none", () => {
  assert.deepEqual(paths(changed((definition) => { definition.agents[0].prompt = ["a"]; definition.agents[0].description = 1; })), ["agents[0].description", "agents[0].prompt"]);
  const result = check(changed((definition) => { definition.agents[1] = { id: "helper", name: "Helper" }; }));
  assert.deepEqual(result.definition.agents[1], { id: "helper", name: "Helper", description: "", toolDescription: "", models: [], prompt: "", tools: [] });
});

test("the agents an agent may launch are the definition's, each once, and are left out when not given", () => {
  const set = (launches) => changed((definition) => { definition.agents[0].launches = launches; });
  assert.deepEqual(check(set(["helper", "lead", "helper"])).definition.agents[0].launches, ["helper", "lead"]);
  assert.deepEqual(check(set([])).definition.agents[0].launches, []);
  assert.ok(!Object.hasOwn(check(set(undefined)).definition.agents[0], "launches"));
  assert.deepEqual(paths(set(["helper", "gone"])), ["agents[0].launches[1]"]);
  assert.deepEqual(paths(set("helper")), ["agents[0].launches"]);
});

test("a model names an existing provider and a model id", () => {
  const value = changed((definition) => {
    definition.agents[1].models.push({ providerId: "cloud", modelId: "" });
  });
  assert.deepEqual(check(value).problems, [
    { path: "agents[1].models[1].providerId", message: 'There is no provider "cloud". Name one of the definition\'s providers: local.' },
    { path: "agents[1].models[1].modelId", message: "Model 2 of agent \"helper\" has no modelId. Give the model's id at its provider." },
  ]);
});

test("a model's effort, when given, is a string", () => {
  assert.deepEqual(paths(changed((definition) => { definition.agents[0].models[0].effort = 3; })), ["agents[0].models[0].effort"]);
});

test("a model may carry what a provider's listing says about it", () => {
  const model = { providerId: "local", modelId: "qwen3:4b", name: "Qwen3 4B", contextWindow: 32768, maxOutput: 8192, input: ["text", "image"] };
  const result = check(changed((definition) => { definition.agents[0].models[0] = model; }));
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.definition.agents[0].models[0], model);
});

test("a model's listing fields must be well formed", () => {
  const value = changed((definition) => {
    Object.assign(definition.agents[0].models[0], { name: 3, contextWindow: 0, maxOutput: 1.5, input: ["text", "audio", "text"] });
  });
  assert.deepEqual(check(value).problems, [
    { path: "agents[0].models[0].name", message: 'The name of model 1 of agent "lead" must be a string.' },
    { path: "agents[0].models[0].contextWindow", message: "contextWindow must be an integer of 1 or more; it is 0." },
    { path: "agents[0].models[0].maxOutput", message: "maxOutput must be an integer of 1 or more; it is 1.5." },
    { path: "agents[0].models[0].input[1]", message: 'Input "audio" is not one a model reads. Use text, image.' },
    { path: "agents[0].models[0].input[2]", message: 'Input "text" is listed twice. List each input once.' },
  ]);
  assert.deepEqual(paths(changed((definition) => { definition.agents[0].models[0].input = "text"; })), ["agents[0].models[0].input"]);
});

test("a model may say the reasoning levels it offers, each a known level, once", () => {
  const ok = check(changed((definition) => { definition.agents[0].models[0].efforts = ["none", "low", "high"]; }));
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.definition.agents[0].models[0].efforts, ["none", "low", "high"]);
  assert.deepEqual(check(changed((definition) => { definition.agents[0].models[0].efforts = ["low", "huge", "low"]; })).problems, [
    { path: "agents[0].models[0].efforts[1]", message: 'Effort "huge" is not a reasoning level. Use none, off, minimal, low, medium, high, xhigh, max.' },
    { path: "agents[0].models[0].efforts[2]", message: 'Effort "low" is listed twice. List each level once.' },
  ]);
  assert.deepEqual(paths(changed((definition) => { definition.agents[0].models[0].efforts = []; })), ["agents[0].models[0].efforts"]);
});

test("a model may carry its price in US dollars per million tokens", () => {
  const price = { input: 0.2, output: 0.8, cacheRead: 0.02, cacheWrite: 0.25 };
  const result = check(changed((definition) => { definition.agents[0].models[0].price = price; }));
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.definition.agents[0].models[0].price, price);
});

test("a model's price must be numbers of 0 or more under known fields", () => {
  assert.deepEqual(check(changed((definition) => { definition.agents[0].models[0].price = { input: -1, output: "2", tip: 1 }; })).problems, [
    { path: "agents[0].models[0].price.input", message: "input must be a number of 0 or more, US dollars per million tokens; it is -1." },
    { path: "agents[0].models[0].price.output", message: 'output must be a number of 0 or more, US dollars per million tokens; it is "2".' },
    { path: "agents[0].models[0].price.tip", message: 'Unknown price field "tip". Use input, output, cacheRead, cacheWrite.' },
  ]);
  assert.deepEqual(paths(changed((definition) => { definition.agents[0].models[0].price = 3; })), ["agents[0].models[0].price"]);
});

test("an unknown field of a model is a problem", () => {
  assert.deepEqual(check(changed((definition) => { definition.agents[0].models[0].context = 4096; })).problems, [
    { path: "agents[0].models[0].context", message: 'Unknown model field "context". Use providerId, modelId, effort, efforts, sampling, name, contextWindow, maxOutput, input, price.' },
  ]);
});

test("each sampling field must be in its range", () => {
  const sampling = { temperature: 2.1, topP: -0.1, topK: 1.5, minP: 2, presencePenalty: -3, frequencyPenalty: 3, repetitionPenalty: 0, maxTokens: 0 };
  const result = check(changed((definition) => { definition.agents[0].models[0].sampling = sampling; }));
  assert.deepEqual(result.problems.map((problem) => problem.path), Object.keys(sampling).map((key) => `agents[0].models[0].sampling.${key}`));
  assert.equal(result.problems[0].message, "temperature must be a number from 0 to 2; it is 2.1.");
  assert.equal(result.problems[2].message, "topK must be an integer of 0 or more; it is 1.5.");
  assert.equal(result.problems[6].message, "repetitionPenalty must be a number above 0; it is 0.");
  assert.equal(result.problems[7].message, "maxTokens must be an integer of 1 or more; it is 0.");
});

test("sampling values at the edges of their ranges are accepted", () => {
  const sampling = { temperature: 0, topP: 1, topK: 0, minP: 0, presencePenalty: -2, frequencyPenalty: 2, repetitionPenalty: 0.01, maxTokens: 1 };
  assert.deepEqual(check(changed((definition) => { definition.agents[0].models[0].sampling = sampling; })).problems, []);
});

test("an unknown sampling field is a problem", () => {
  assert.deepEqual(check(changed((definition) => { definition.agents[0].models[0].sampling = { temp: 1 }; })).problems, [
    { path: "agents[0].models[0].sampling.temp", message: 'Unknown sampling field "temp". Use temperature, topP, topK, minP, presencePenalty, frequencyPenalty, repetitionPenalty, maxTokens.' },
  ]);
});

test("a tool no family lists is a problem naming it", () => {
  assert.deepEqual(check(changed((definition) => { definition.agents[0].tools = ["read", "browse"]; })).problems, [
    { path: "agents[0].tools[1]", message: 'No tool family lists the tool "browse". Remove it from agent "lead", or use a tool the engine runs.' },
  ]);
});

test("a tool listed twice for one agent is a problem", () => {
  assert.deepEqual(check(changed((definition) => { definition.agents[0].tools = ["read", "write", "read"]; })).problems, [
    { path: "agents[0].tools[2]", message: 'Agent "lead" lists the tool "read" twice. List each tool once.' },
  ]);
});

test("a definition needs at least one swarm, and at most 16", () => {
  assert.deepEqual(check(changed((definition) => { definition.swarms = []; })).problems, [
    { path: "swarms", message: "A definition needs at least one swarm. Add a swarm with the agents to run." },
  ]);
  const many = changed((definition) => {
    definition.swarms = Array.from({ length: 17 }, (_, index) => ({ id: `s${index}`, agents: [{ agentId: "lead" }] }));
  });
  assert.deepEqual(check(many).problems, [{ path: "swarms", message: "A definition runs at most 16 swarms; this one has 17." }]);
});

test("swarm ids are unique", () => {
  assert.deepEqual(paths(changed((definition) => { definition.swarms.push({ id: "main", agents: [{ agentId: "lead" }] }); })), ["swarms[1].id"]);
});

test("a swarm's name is trimmed, at most 80 characters, and New Swarm when empty", () => {
  assert.equal(check(changed((definition) => { definition.swarms[0].name = " "; })).definition.swarms[0].name, "New Swarm");
  assert.deepEqual(paths(changed((definition) => { definition.swarms[0].name = "x".repeat(81); })), ["swarms[0].name"]);
});

test("every agent of a swarm must exist", () => {
  assert.deepEqual(check(changed((definition) => { definition.swarms[0].agents[1].agentId = "ghost"; })).problems, [
    { path: "swarms[0].agents[1].agentId", message: 'There is no agent "ghost". Name one of the definition\'s agents: lead, helper.' },
  ]);
});

test("a swarm needs at least one agent and holds at most 32", () => {
  assert.deepEqual(check(changed((definition) => { definition.swarms[0].agents = []; })).problems, [
    { path: "swarms[0].agents", message: 'Swarm "main" has no agents. Add at least one.' },
  ]);
  const many = changed((definition) => {
    definition.agents = Array.from({ length: 33 }, (_, index) => ({ id: `a${index}`, name: `A${index}`, models: [{ providerId: "local", modelId: "m" }] }));
    definition.swarms[0].agents = definition.agents.map((agent) => ({ agentId: agent.id }));
  });
  assert.deepEqual(check(many).problems, [{ path: "swarms[0].agents", message: 'Swarm "main" has 33 agents. A swarm holds at most 32.' }]);
});

test("an agent listed twice in a swarm is kept once", () => {
  const result = check(changed((definition) => { definition.swarms[0].agents.push({ agentId: "lead", startOnLaunch: false }); }));
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.definition.swarms[0].agents.map((member) => member.agentId), ["lead", "helper"]);
  assert.equal(result.definition.swarms[0].agents[0].startOnLaunch, true);
});

test("when no agent of a swarm starts on launch, the first does", () => {
  const result = check(changed((definition) => { definition.swarms[0].agents[0].startOnLaunch = false; }));
  assert.deepEqual(result.definition.swarms[0].agents.map((member) => member.startOnLaunch), [true, false]);
});

test("startOnLaunch, switchModel, switchEffort, and messaging must be true or false", () => {
  const value = changed((definition) => {
    Object.assign(definition.swarms[0], { switchModel: "yes", switchEffort: 0, messaging: null });
    definition.swarms[0].agents[0].startOnLaunch = 1;
  });
  assert.deepEqual(paths(value), ["swarms[0].agents[0].startOnLaunch", "swarms[0].switchModel", "swarms[0].switchEffort", "swarms[0].messaging"]);
});

test("a swarm agent's memory takes the most access for each memory it leaves out", () => {
  const result = check(changed((definition) => { definition.swarms[0].agents[1].memory = { episodic: "read", plans: "none" }; }));
  assert.deepEqual(result.definition.swarms[0].agents[1].memory, { ...full, episodic: "read", plans: "none" });
});

test("an access a memory does not offer, or an unknown memory, is a problem", () => {
  const result = check(changed((definition) => { definition.swarms[0].agents[0].memory = { dialogue: "write", plans: "all", notes: "read" }; }));
  assert.deepEqual(result.problems, [
    { path: "swarms[0].agents[0].memory.dialogue", message: 'Access "write" to dialogue is not offered. Use one of none, read.' },
    { path: "swarms[0].agents[0].memory.plans", message: 'Access "all" to plans is not offered. Use one of none, read, write, readwrite.' },
    { path: "swarms[0].agents[0].memory.notes", message: 'Unknown memory "notes". Use fullContext, compactedContext, dialogue, episodic, plans.' },
  ]);
});

test("subagents launch agents of the swarm, each once, and the first when none is named", () => {
  const result = check(changed((definition) => { definition.swarms[0].subagents = { enabled: true, agentIds: ["helper", "helper"] }; }));
  assert.deepEqual(result.definition.swarms[0].subagents, { enabled: true, agentIds: ["helper"], parallel: 1, serial: 4, stopOthers: false });
  const none = check(changed((definition) => { definition.swarms[0].subagents = { enabled: true, agentIds: [] }; }));
  assert.deepEqual(none.definition.swarms[0].subagents.agentIds, ["lead"]);
});

test("a launchable agent that is not in the swarm is a problem", () => {
  const value = changed((definition) => {
    definition.agents.push({ id: "outsider", name: "Outsider" });
    definition.swarms[0].subagents = { enabled: true, agentIds: ["outsider"] };
  });
  assert.deepEqual(check(value).problems, [
    { path: "swarms[0].subagents.agentIds[0]", message: 'Agent "outsider" is not in swarm "main", so it cannot be launched. Add it to the swarm, or remove it here.' },
  ]);
});

test("subagent limits are integers in their ranges and the flags are true or false", () => {
  const value = changed((definition) => { definition.swarms[0].subagents = { enabled: "on", parallel: 17, serial: 0, stopOthers: 1, agentIds: "lead" }; });
  const result = check(value);
  assert.deepEqual(result.problems.map((problem) => problem.path), ["swarms[0].subagents.enabled", "swarms[0].subagents.agentIds", "swarms[0].subagents.parallel", "swarms[0].subagents.serial", "swarms[0].subagents.stopOthers"]);
  assert.equal(result.problems[2].message, "parallel must be an integer from 1 to 16; it is 17.");
  assert.equal(result.problems[3].message, "serial must be an integer from 1 to 100, or null for no limit; it is 0.");
  const edges = check(changed((definition) => { definition.swarms[0].subagents = { parallel: 16, serial: 100 }; }));
  assert.deepEqual(edges.problems, []);
});

test("a swarm's launches in all may have no limit, as null; those at the same time may not", () => {
  const free = check(changed((definition) => { definition.swarms[0].subagents = { serial: null }; }));
  assert.deepEqual(free.problems, []);
  assert.equal(free.definition.swarms[0].subagents.serial, null);
  const wrong = check(changed((definition) => { definition.swarms[0].subagents = { parallel: null }; }));
  assert.equal(wrong.problems[0].message, "parallel must be an integer from 1 to 16; it is null.");
});

test("an unknown field of a swarm, a swarm agent, or subagents is a problem", () => {
  const value = changed((definition) => {
    definition.swarms[0].color = "blue";
    definition.swarms[0].agents[0].role = "lead";
    definition.swarms[0].subagents = { depth: 2 };
  });
  assert.deepEqual(paths(value), ["swarms[0].agents[0].role", "swarms[0].subagents.depth", "swarms[0].color"]);
});

test("options a definition leaves out take its preset's values", () => {
  const result = check(changed((definition) => { definition.preset = "kilo"; definition.options = { turns: { maxSteps: 7 } }; }));
  assert.deepEqual(result.definition.options, { turns: { maxSteps: 7, mode: "ask" }, "tool-output": { maxLines: 500 } });
});

test("an unknown feature or option is a problem", () => {
  const result = check(changed((definition) => { definition.options = { turns: { maxStep: 3 }, memory: {} }; }));
  assert.deepEqual(result.problems, [
    { path: "options.turns.maxStep", message: 'Feature "turns" has no option "maxStep". Its options: maxSteps, mode.' },
    { path: "options.memory", message: 'There is no feature "memory". Features: turns, tool-output.' },
  ]);
});

test("an invalid option value is a problem naming the allowed range", () => {
  const result = check(changed((definition) => { definition.options = { "tool-output": { maxLines: null }, turns: { mode: "skip" } }; }));
  assert.deepEqual(result.problems, [
    { path: 'options["tool-output"].maxLines', message: 'Option "maxLines" of feature "tool-output" must be an integer from 1 to 1000; it is null.' },
    { path: "options.turns.mode", message: 'Option "mode" of feature "turns" must be one of "remind", "ask"; it is "skip".' },
  ]);
});

test("options and a feature's options must be objects", () => {
  assert.deepEqual(paths(changed((definition) => { definition.options = []; })), ["options"]);
  assert.deepEqual(paths(changed((definition) => { definition.options = { turns: 3 }; })), ["options.turns"]);
});

test("agent options name existing agents and options declared per agent, and are kept as given", () => {
  const result = check(changed((definition) => { definition.agentOptions = { helper: { turns: { maxSteps: null } } }; }));
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.definition.agentOptions, { helper: { turns: { maxSteps: null } } });
});

test("agent options for an unknown agent, a feature-wide option, or an invalid value are problems", () => {
  const value = changed((definition) => {
    definition.agentOptions = { ghost: {}, lead: { turns: { mode: "ask", maxSteps: 0 }, "tool-output": { maxLines: 3 }, nope: {} } };
  });
  assert.deepEqual(check(value).problems, [
    { path: "agentOptions.ghost", message: 'There is no agent "ghost". Name one of the definition\'s agents: lead, helper.' },
    { path: "agentOptions.lead.turns.mode", message: 'Option "mode" of feature "turns" is the same for every agent. Set it in options instead.' },
    { path: "agentOptions.lead.turns.maxSteps", message: 'Option "maxSteps" of feature "turns" must be an integer from 1 to 100, or null for no limit; it is 0.' },
    { path: 'agentOptions.lead["tool-output"].maxLines', message: 'Option "maxLines" of feature "tool-output" is the same for every agent. Set it in options instead.' },
    { path: "agentOptions.lead.nope", message: 'There is no feature "nope". Features: turns, tool-output.' },
  ]);
});

test("the lead is the first agent, in swarm order, that starts on launch and has a model", () => {
  const value = changed((definition) => {
    definition.agents[0].models = [];
    definition.swarms[0].agents[1].startOnLaunch = true;
  });
  const result = check(value);
  assert.deepEqual(result.problems, []);
  assert.equal(leadOf(result.definition).id, "helper");
  assert.equal(leadOf(check(base()).definition).id, "lead");
});

test("the lead may come from a later swarm", () => {
  const value = changed((definition) => {
    definition.agents[0].models = [];
    definition.swarms.push({ id: "second", agents: [{ agentId: "helper" }] });
  });
  assert.equal(leadOf(check(value).definition).id, "helper");
});

test("a definition without a lead is a problem", () => {
  const result = check(changed((definition) => { definition.agents[0].models = []; }));
  assert.deepEqual(result.problems, [
    { path: "swarms", message: "No agent can lead this harness: the lead is the first agent, in swarm order, that starts on launch and has a model. Give a model to an agent that starts on launch, or let an agent with a model start on launch." },
  ]);
  assert.equal(leadOf({ swarms: [], agents: [] }), null);
});
