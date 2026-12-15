// The tools of a workflow's agents as each agent's model reads them, for the adjuster's `place/tools/<tool id>.md`
// (trainer.mjs). Each harness node's definition, as a run opens it (training-place.mjs `placeDefinitions`), is
// compiled as the engine compiles it when the node opens (engine/compile), which says which tools each agent is
// offered and with what settings. A tool's text is then the one its model reads in a request: the tool library's
// (tools/, prompts/; tools/README.md, "What the model is told") with the parts the engine fills in at run time put in
// from those settings (a `## When <setting> is <value>` part, a `{{name}}` whose `## Placeholders` line names its
// setting and default, the list a "The harness appends" paragraph stands for), the agent's own texts
// (tool-texts.json) over it; a board's tools and an agent's tool aliases are given in the request by their own
// declarations. What cannot be known before a run starts is said in the sheet instead of shown. Pure but for reading
// the tool library.
import { readFileSync } from "node:fs";
import { presetId } from "../engine/compile/baseline.mjs";
import { compile } from "../engine/compile/index.mjs";
import { features } from "../engine/features/index.mjs";
import { onPath } from "../engine/host/programs.mjs";
import { subagentParameters } from "../engine/tools/agents/plugin.mjs";
import { replaceAppendix, withModels } from "../engine/tools/agents/texts.mjs";
import { families } from "../engine/tools/index.mjs";
import { flattenSchema, libraryEntries } from "../engine/tools/library.mjs";

/** The repository's prompt library. */
const PROMPTS = new URL("../prompts/", import.meta.url);

/** The paragraph of a library description that stands for a list the engine appends in a run. */
const APPENDIX = /^The harness appends\b/m;

/** A compile note that says a tool given to an agent is not offered to it, and why (engine/compile). */
const WITHHELD = /^The tool (\S+) is not offered to (.+?): (.+?)\.?$/;

/**
 * The lists the engine appends to a library description, by tool id, from the agents family's settings for the agent
 * (engine/tools/agents/plugin.mjs): a text, or null when only a run knows it.
 */
const APPENDED = {
  subagent: (description, settings) => replaceAppendix(description, settings.launchableText),
  set_model: (description, settings) => withModels(description, settings.models, settings.models[0]?.id),
  set_reasoning_effort: () => null,
};

/** What only a run knows of an appended list, by tool id. */
const APPENDED_UNKNOWN = {
  set_reasoning_effort: "the reasoning levels of the agent's current model, which its provider reports when the run starts, listed where the library says \"The harness appends\"",
};

/**
 * A library description with the parts the engine fills in put in from an agent's settings.
 * @param {string} markdown  the tool's prompt file
 * @param {Record<string, unknown>} settings  the agent's preset rows' settings, merged
 * @returns {{ text: string, values: Record<string, string>, unknown: string[] }}
 */
export function filledDescription(markdown, settings) {
  const body = markdown.replace(/^---\n[\s\S]*?\n---\n/, "");
  const [described] = body.split(/\n## Parameters\b/);
  const [lead, ...rest] = described.split(/^## (.+)$/m);
  const values = {};
  const unknown = [];
  const appended = [];
  const kept = [];
  for (let index = 0; index < rest.length; index += 2) {
    const heading = rest[index].trim();
    const content = rest[index + 1].replace(/^\n+|\n+$/g, "");
    const when = /^When (\w+) is (\S+)$/.exec(heading);
    if (when && Object.hasOwn(settings, when[1])) {
      if (String(settings[when[1]]) !== when[2]) continue;
      const set = /^(?:\{\{(\w+)\}\} is: |(\w+) = )(.*)$/s.exec(content);
      if (set) values[set[1] ?? set[2]] = set[3];
      else appended.push(content.trim());
      continue;
    }
    kept.push(`## ${heading}\n\n${content.trim()}`);
    unknown.push(`which of the parts under the headings applies, such as "${heading}"`);
  }
  const placeholders = new Map();
  for (const [line, name, setting, fallback] of body.matchAll(/^\{\{([^}]+)\}\}: the configured (\w+) \(default ([^)]+)\)\.?$/gm)) {
    placeholders.set(name, line);
    if (!Object.hasOwn(values, name)) values[name] = Object.hasOwn(settings, setting) ? String(settings[setting]) : fallback;
  }
  let text = [lead.trim(), ...appended].filter(Boolean).join("\n\n");
  text = text.replace(/\{\{([^}]+)\}\}/g, (whole, name) => (Object.hasOwn(values, name) ? values[name] : whole));
  for (const [, name] of text.matchAll(/\{\{([^}]+)\}\}/g)) unknown.push(`{{${name}}}${placeholders.has(name) ? ` (${placeholders.get(name)})` : ", which the engine fills in when the run starts"}`);
  if (kept.length) text = [text, ...kept].join("\n\n");
  return { text, values, unknown: [...new Set(unknown)] };
}

/** A parameter of a tool as a sheet lists it. */
const parameterOf = ({ name, type, required, description, default: fallback }) => ({ name, type: type ?? "", required: required === true, description: description ?? "", ...(fallback !== undefined ? { default: fallback } : {}) });

/** An agent's own texts (tool-texts.json, the tool-texts feature's option) for one tool, over its text. */
function withOwnTexts(tool, rules) {
  let { description, parameters, unknown } = tool;
  for (const rule of rules) {
    if (rule.tool !== tool.id) continue;
    if (!rule.parameter) {
      description = rule.text;
      unknown = unknown.filter((item) => item.startsWith("parameters:"));
      continue;
    }
    parameters = parameters.map((parameter) => (parameter.name.replaceAll("[]", "") === rule.parameter ? { ...parameter, description: rule.text } : parameter));
  }
  return { ...tool, description, parameters, unknown };
}

/**
 * The tools of one compiled agent as its model reads them, and those it is given but not offered, each with why.
 * @param {object} definition  the node's checked definition
 * @param {object} agent  one of its agents
 * @param {{ plugins: object[] }} preset  the agent's preset row's config
 * @param {{ tools?: object[] }} client
 * @param {string[]} notes  the compile's notes
 * @param {Map<string, object>} library  the tool library, by id
 */
function agentTools(definition, agent, preset, client, notes, library) {
  const rows = preset.plugins;
  const surface = rows.find((row) => row.id === "littlewhale-tool-surface")?.config ?? {};
  const settings = Object.assign({}, ...rows.filter((row) => row.id !== "littlewhale-tool-surface").map((row) => row.config ?? {}));
  const family = rows.find((row) => row.id === "littlewhale-agent-tools")?.config ?? null;
  const aliasRow = rows.find((row) => row.id === "littlewhale-tool-aliases")?.config ?? { aliases: [], hide: [] };
  const rules = { ...definition.options["tool-texts"], ...definition.agentOptions?.[agent.id]?.["tool-texts"] }.toolTexts ?? [];
  const declared = new Map((client.tools ?? []).map((tool) => [tool.name, tool]));
  const offered = [];
  const withheld = [];
  for (const note of notes) {
    const found = WITHHELD.exec(note);
    if (found && found[2] === agent.name) withheld.push({ id: found[1], reason: found[3] });
  }
  for (const id of Object.keys(surface.tools ?? {})) {
    const alias = aliasRow.aliases.find((item) => item.name === id);
    if (aliasRow.hide.includes(id)) {
      const by = aliasRow.aliases.filter((item) => item.replaces && item.calls === id).map((item) => item.name);
      withheld.push({ id, reason: `its tool alias ${by.join(", ")} replaces it (tool-aliases.json)` });
      continue;
    }
    let tool;
    if (alias) tool = { id, from: "alias", description: alias.description, parameters: flattenSchema(alias.parameters).map(parameterOf), unknown: [], notes: [`A tool alias of this agent (tool-aliases.json): a call runs ${alias.calls}.`] };
    else if (declared.has(id)) {
      const own = declared.get(id);
      tool = { id, from: "client", description: own.description ?? "", parameters: flattenSchema(own.parameters ?? { type: "object", properties: {} }).map(parameterOf), unknown: [], notes: ["Offered by the board the problems arrive on."] };
    } else if (library.has(id) && library.get(id).tool.prompt) tool = libraryTool(library.get(id), settings, family);
    else tool = { id, from: "unknown", description: null, parameters: [], unknown: ["its description and parameters, which are not in the tool library and are known only when the run starts"], notes: [] };
    if (surface.presentation === "ptc") tool.notes = [...tool.notes, "This agent's tools are presented as programs (tool-presentation): its model is offered run_code, and calls this tool from the programs it writes."];
    offered.push(withOwnTexts(tool, rules));
  }
  return { offered, withheld };
}

/** A tool of the library as an agent with these settings reads it. */
function libraryTool(entry, settings, family) {
  const { tool } = entry;
  const filled = filledDescription(readFileSync(new URL(tool.prompt, PROMPTS), "utf8"), settings);
  let description = filled.text;
  const unknown = [...filled.unknown];
  if (APPENDIX.test(description)) {
    const append = APPENDED[tool.id];
    const made = append && family ? append(description, family) : null;
    if (made !== null) description = made;
    else unknown.push(APPENDED_UNKNOWN[tool.id] ?? "the text the engine appends where the library says \"The harness appends\", known only when the run starts");
  }
  const fill = (text) => text.replace(/\{\{([^}]+)\}\}/g, (whole, name) => filled.values[name] ?? whole);
  let parameters = (tool.parameters ?? []).map((parameter) => parameterOf({ ...parameter, description: fill(parameter.description ?? "") }));
  const notes = [];
  if (tool.id === "subagent" && family) parameters = parameters.filter((parameter) => subagentParameters(family)(parameter.name));
  else if (tool.id === "subagent_fork" && family) parameters = parameters.filter((parameter) => parameter.name !== "background" || family.subagentResult === "model-chooses");
  else if (/\bappears?\b/.test(tool.availability ?? "") && parameters.some((parameter) => new RegExp(`\\b${parameter.name}\\b|\\bparameters\\b`).test(tool.availability))) {
    unknown.push(`parameters: whether each parameter the library offers only under a condition is offered; the tool library says: "${tool.availability}"`);
  }
  return { id: tool.id, from: "library", description, parameters, unknown, notes };
}

/**
 * Each harness node's agents and the tools each is offered, as compiled for the node.
 * @param {{ nodeId: string, label: string, definition?: object, client?: object, problem?: string }[]} nodes
 * @returns {{ nodeId: string, label: string, problem?: string, agents: { id: string, name: string, offered: object[], withheld: object[] }[] }[]}
 */
export function nodeTools(nodes) {
  const library = libraryEntries();
  return nodes.map((node) => {
    if (!node.definition) return { nodeId: node.nodeId, label: node.label, problem: node.problem ?? "its definition could not be made.", agents: [] };
    const { definition, client = {} } = node;
    let compiled;
    try {
      const baseURLs = Object.fromEntries(definition.providers.map((provider) => [provider.id, "http://127.0.0.1:9/"]));
      compiled = compile({ definition, features, families, paths: { environment: "/environment", node: "/node", swarmMemory: "/swarm-memory" }, node: node.nodeId, baseURLs, bridge: { address: "", token: "" }, client, binaries: (name) => onPath(name) });
    } catch (error) {
      return { nodeId: node.nodeId, label: node.label, problem: error.message, agents: [] };
    }
    const presets = compiled.rows.at(-1).insert;
    const agents = definition.agents.map((agent) => {
      const preset = presets.find((row) => row.id === `preset-${presetId(agent.id)}`).config;
      return { id: agent.id, name: agent.name, ...agentTools(definition, agent, preset, client, compiled.notes, library) };
    });
    return { nodeId: node.nodeId, label: node.label, agents };
  });
}

/** A tool's text, as a sheet shows it. */
function toolText(tool) {
  const out = [];
  for (const note of tool.notes) out.push(note, "");
  if (tool.description !== null) out.push("Description:", "", tool.description.trim() || "(empty)", "");
  out.push(tool.parameters.length ? "Parameters:" : "Parameters: none.", "");
  for (const parameter of tool.parameters) {
    const facts = [parameter.type, parameter.required ? "required" : "optional", ...("default" in parameter ? [`default ${JSON.stringify(parameter.default)}`] : [])].filter(Boolean).join(", ");
    out.push(`- \`${parameter.name}\` (${facts})${parameter.description ? `: ${parameter.description}` : ", with no description"}`);
  }
  if (tool.parameters.length) out.push("");
  if (tool.unknown.length) out.push("Not known when this folder is written, so not shown as the model reads it:", "", ...tool.unknown.map((item) => `- ${item.replace(/^parameters: /, "")}`), "");
  return out.join("\n").trimEnd();
}

/**
 * The sheets of `place/tools/`, by tool id: for each tool some agent is offered or given, the text each agent's model
 * reads, agents that read the same text together and the trained agent first, then the agents given it but not
 * offered it, with why.
 * @param {ReturnType<typeof nodeTools>} built
 * @param {{ nodeId: string, agentId: string }} trained
 * @returns {Map<string, string>}
 */
export function toolSheets(built, trained) {
  const several = built.length > 1;
  const nameOf = (node, agent) => `${agent.name}${several ? ` in the node ${node.label}` : ""}${node.nodeId === trained.nodeId && agent.id === trained.agentId ? " (the agent you train)" : ""}`;
  const isTrained = (node, agent) => node.nodeId === trained.nodeId && agent.id === trained.agentId;
  const byTool = new Map();
  const entry = (id) => byTool.get(id) ?? byTool.set(id, { groups: new Map(), withheld: [] }).get(id);
  for (const node of built) {
    for (const agent of node.agents) {
      for (const tool of agent.offered) {
        const text = toolText(tool);
        const groups = entry(tool.id).groups;
        const group = groups.get(text) ?? groups.set(text, { readers: [], first: false }).get(text);
        group.readers.push(nameOf(node, agent));
        group.first ||= isTrained(node, agent);
      }
      for (const { id, reason } of agent.withheld) entry(id).withheld.push(`- ${nameOf(node, agent)}: ${reason}.`);
    }
  }
  const failed = built.filter((node) => node.problem).map((node) => `The node ${node.label} could not be made as a run opens it, so the tools of its agents are not shown: ${node.problem}`);
  const sheets = new Map();
  for (const [id, { groups, withheld }] of [...byTool].sort(([a], [b]) => a.localeCompare(b))) {
    const out = [`# ${id}`, ""];
    const ordered = [...groups].sort(([, a], [, b]) => Number(b.first) - Number(a.first));
    for (const [text, { readers }] of ordered) out.push(`## As ${listed(readers)} ${readers.length === 1 ? "reads" : "read"} it`, "", text, "");
    if (withheld.length) out.push("## Given but not offered", "", ...withheld, "");
    if (failed.length) out.push(...failed, "");
    sheets.set(id, `${out.join("\n").trimEnd()}\n`);
  }
  return sheets;
}

/** Names as a sentence lists them: `A`, `A and B`, `A, B and C`. */
function listed(names) {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}
