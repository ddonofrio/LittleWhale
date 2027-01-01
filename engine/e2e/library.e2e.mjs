// The tool library shows what a model is given: for every tool every family lists, the description and parameter
// schema a model receives in a real request are the library's (tools/, prompts/; tools/README.md, "What the model
// receives"). Harnesses with every feature and family mounted offer each tool: once per preset with the options
// that add to a tool's schema on, once with the defaults, once with tools presented as programs (run_code), and once
// for a Ralph round, whose worker is given structured_output. The families' platform and program needs are lifted,
// as no request here runs a tool, and the computer family runs its stand-in driver, so every tool is offered on any
// machine but where a family looks for a program itself (the browser's Chrome), which a diagnostic names. The two
// Unreal toolsets are not functions in a tool list: the model is given their guide in its system prompt, and their
// tools' descriptions and schemas, which Epic's registry builds inside the editor from their Python files, are
// compared with those files. A tool the defaults withhold must say, in its family's `when`, when the engine offers it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { call, harness, say, systemText, test } from "../testing/index.mjs";
import { families } from "../tools/index.mjs";
import { differences, libraryEntries, descriptionOf, toolsetDifferences } from "../tools/library.mjs";
import { standInFamily } from "../tools/computer/e2e/stand-in-family.mjs";
import { startUnrealServer } from "../tools/unreal/e2e/unreal-server.mjs";
import { answered, userText } from "../tools/workflow/e2e/children.mjs";
import { FIXTURE_PATH } from "../features/mcp/e2e/fixture-server.mjs";

/** The tool families with their needs lifted, and the computer family on its stand-in driver. */
const FAMILIES = families.map((family) => (family.id === "computer" ? standInFamily() : { ...family, tools: family.tools.map((tool) => ({ ...tool, needs: {} })) }));

/** Every tool every family lists. */
const TOOLS = families.flatMap((family) => family.tools.map((tool) => tool.id));

/** The Unreal toolsets, reached through an MCP server, with the Python file that defines each. */
const TOOLSETS = {
  "unsloth_game_tools.GameTemplateTools": "unsloth_game_tools.py",
  "unsloth_level_tools.LevelSaveTools": "unsloth_level_tools.py",
};

/** The tools whose parameters each call supplies: structured_output's are the schema its caller asked for. */
const SUPPLIED_PARAMETERS = ["structured_output"];

/** The parameters each run closes to its own values, by tool: subagent's `agent` to the agents the caller may launch. */
const CLOSED_PARAMETERS = { subagent: ["agent"] };

/** The services a tool may need, each on the scripted model. */
const SERVICES = { embeddings: {}, image: {}, video: {}, speech: {}, transcription: {} };

/** The options that add to a tool's schema or offer a tool the defaults withhold. */
const FULL_OPTIONS = {
  "background-jobs": { terminals: true },
  "os-sandbox": { sandbox: "os-required", escalation: "ask" },
  "computer-use-policy": { computerUse: true },
  "plan-mode": { planMode: true },
  "goal-mode": { goals: true },
  "smart-planner": { smartPlanner: true },
  scheduling: { agentWakeups: true },
  skills: { skillCreate: true },
  "deep-research-mode": { deepResearch: true },
  mcp: { mcpToolLoading: "eager", mcpApproval: "never" },
  subagents: { childContext: "model-chooses", childModelChoice: "caller-may-pick", subagentResult: "model-chooses" },
};

/** What the harnesses offered: each tool's definitions as requests carried them, the notes, and the system prompts. */
const seen = { tools: new Map(), notes: new Set(), systems: [], defaults: new Set() };

/** Keep the tools and the system prompt of a request; `only`: the tools to keep, all when left out. */
function keep(request, only) {
  for (const { function: tool } of request.body.tools ?? []) {
    if (only && !only.includes(tool.name)) continue;
    if (!seen.tools.has(tool.name)) seen.tools.set(tool.name, []);
    seen.tools.get(tool.name).push(tool);
  }
  seen.systems.push(systemText(request));
}

/** Open a harness, send one message, and keep what the lead's first request carried and the node's notes. */
async function offer(t, spec) {
  const h = await harness(t, { features: "all", families: FAMILIES, services: SERVICES, script: [say("Done.")], onExhausted: "repeat-last", ...spec });
  await h.send("Hello.");
  keep(h.requests()[0]);
  for (const note of h.node.notes) seen.notes.add(note);
  return h;
}

/** A harness whose lead has every tool, two models (one that sees images), an MCP server, and an Unreal server. */
async function offerAll(t, { preset, options }) {
  const unreal = await startUnrealServer();
  t.after(() => unreal.close());
  await offer(t, {
    ...(preset ? { preset } : {}),
    agents: [
      { tools: TOOLS, mcpServers: ["store", "unreal"], models: [{ providerId: "scripted", modelId: "lead", input: ["text", "image"] }, { providerId: "scripted", modelId: "coder" }] },
      // A launchable agent that reports through structured_output gives the subagent tool its output_schema.
      { id: "coder", tools: ["structured_output"] },
    ],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 2, serial: 6, stopOthers: false } },
    mcpServers: [
      { name: "store", transport: "stdio", command: process.execPath, args: [FIXTURE_PATH, "stdio"] },
      { name: "unreal", title: "Unreal Editor", transport: "http", url: unreal.url },
    ],
    options,
    client: { questions: true, approvals: true, shows: ["chart", "html", "file"] },
  });
}

for (const preset of ["littlewhale", "deepseek", "kilo", "unsloth"]) {
  test(`under ${preset}, with the options that add to tools on, the lead is offered every tool`, async (t) => {
    await offerAll(t, { preset, options: FULL_OPTIONS });
  });
}

test("with the defaults, the lead is offered the tools the defaults allow", async (t) => {
  const h = await offer(t, { agents: [{ tools: TOOLS }], client: { questions: true } });
  for (const { function: tool } of h.requests()[0].body.tools ?? []) seen.defaults.add(tool.name);
});

test("with tools presented as programs, the lead is offered run_code", async (t) => {
  await offer(t, { agents: [{ tools: ["run_code", "read"] }], options: { "tool-presentation": { toolPresentation: "ptc" }, "os-sandbox": FULL_OPTIONS["os-sandbox"] } });
});

test("with long commands looked in on, an agent with a shell is offered job_background", async (t) => {
  // The other tools of a command are reworded there, by the rules of tool-texts, which the library does not show.
  const h = await harness(t, { features: ["long-commands"], families: FAMILIES, agents: [{ tools: ["bash"] }], options: { "long-commands": { longCommands: true } }, script: [say("Done.")] });
  await h.send("Hello.");
  keep(h.requests()[0], ["job_background"]);
});

test("a Ralph worker is offered structured_output", async (t) => {
  let worker = null;
  const report = { status: "complete", summary: "Done.", evidence: [], nextSteps: [], blocker: "" };
  const h = await harness(t, {
    features: ["agent-definition", "subagents", "agent-messaging"],
    families: FAMILIES,
    agents: [{ tools: ["ralph", "structured_output"] }],
    routes: [{ match: (request) => userText(request).includes("LIBRARY-CHECK"), respond: (request) => ((worker ??= request), answered(request) ? say("Reported.") : call("structured_output", report)) }],
    script: [call("ralph", { objective: "LIBRARY-CHECK report done" }), say("Done.")],
  });
  await h.send("Run it.");
  assert.ok(worker, "no Ralph worker was started");
  keep(worker);
});

test("every tool a model received is as the library shows it", (t) => {
  const library = libraryEntries();
  const found = [];
  for (const id of TOOLS.filter((tool) => !TOOLSETS[tool])) {
    const received = seen.tools.get(id);
    if (received) {
      found.push(...differences(id, received, library.get(id), { parameters: !SUPPLIED_PARAMETERS.includes(id), closed: CLOSED_PARAMETERS[id] }));
      continue;
    }
    // A tool no harness offered: only a program a family looks for itself may be missing from this machine.
    const why = [...seen.notes].filter((note) => note.startsWith(`The tool ${id} is not offered`));
    if (why.length && why.every((note) => /this machine has/.test(note))) t.diagnostic(`not compared: ${why[0]}`);
    else found.push(`${id}: no harness offered it${why.length ? ` (${why.join(" ")})` : ""}`);
  }
  for (const name of seen.tools.keys()) {
    if (!TOOLS.includes(name) && !name.startsWith("mcp__")) found.push(`${name}: the model receives it, and no family lists it`);
  }
  assert.deepEqual(found, []);
});

test("a tool the defaults withhold says when the engine offers it", () => {
  const declared = new Map(families.flatMap((family) => family.tools.map((tool) => [tool.id, tool.when])));
  const silent = TOOLS.filter((id) => !seen.defaults.has(id) && !declared.get(id));
  assert.deepEqual(silent, [], "these tools are withheld under the defaults, and their family declares no `when`");
});

test("each Unreal toolset's guide is in the system prompt, and its library entry is its Python file's", () => {
  const library = libraryEntries();
  const found = [];
  for (const [id, file] of Object.entries(TOOLSETS)) {
    const entry = library.get(id);
    for (const guidance of entry.tool.guidance) {
      const text = descriptionOf(readFileSync(new URL(`../../prompts/${guidance}`, import.meta.url), "utf8"));
      if (!seen.systems.some((system) => system.includes(text))) found.push(`${id}: the system prompt lacks the guide ${guidance}`);
    }
    found.push(...toolsetDifferences(entry, readFileSync(new URL(`../tools/unreal/python/${file}`, import.meta.url), "utf8")));
  }
  assert.deepEqual(found, []);
});
