// The client-tools feature's rules, as plain functions: which tools a client declared are offered to which agents,
// which are left out and why, and the texts a model reads about a call the client runs. A client declares its tools
// when it opens a node (`client.tools`, docs/api.md "Client tools"); plugin.mjs registers them and hands each call to
// the client. Unsloth Studio (AGPL-3.0, commit 2453070) passes a client's tools to the model and hands their calls
// back (`studio_tool_loop.py`, client tools beside Studio's, Studio's winning a name both use); its browser tools wait
// for the client's result (`browser_agent.py`, 600 seconds).
import { leadOf } from "../../definition/check.mjs";

/** The form of a tool name a model may call: OpenAI's function-name rule, which Unsloth Studio enforces. */
export const CLIENT_TOOL_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/** Names the runtime keeps for itself: DeepSeek Harness's program tool, and the MCP namespace. */
const RESERVED = [/^run_code$/, /^mcp__/];

/** The parameters of a tool that declares none: an object with no fields. */
export const NO_PARAMETERS = { type: "object", properties: {} };

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Told to the client about a tool it declared that is not offered.
 * @param {string} name
 * @param {string} reason
 * @returns {string}
 */
export function notOfferedNote(name, reason) {
  return `The client tool ${name} is not offered: ${reason}.`;
}

/**
 * The client's tools each agent is offered, and notes for those left out. A tool goes to the agents it names, or to
 * the lead; one with a malformed name or parameters, one named like a tool of the engine (any tool of the library,
 * `run_code`, an MCP tool), or a second of one name, is left out with a note. With the feature off, every tool is.
 * @param {object} input
 * @param {import("../../definition/types.mjs").Definition} input.definition
 * @param {unknown} input.tools  the client's `tools`
 * @param {string} input.mode  `clientToolMode`
 * @param {{ tools: { id: string }[] }[]} input.families
 * @returns {{ byAgent: Map<string, { name: string, description: string, parameters: object }[]>, notes: string[] }}
 */
export function clientToolPlan({ definition, tools, mode, families }) {
  const byAgent = new Map();
  const notes = [];
  const list = Array.isArray(tools) ? tools : [];
  if (mode === "off") {
    for (const tool of list) notes.push(notOfferedNote(String(tool?.name), "this harness does not offer the client's tools (clientToolMode is off)"));
    return { byAgent, notes };
  }
  const engineTools = new Set(families.flatMap((family) => family.tools.map((tool) => tool.id)));
  const agentIds = definition.agents.map((agent) => agent.id);
  const lead = leadOf(definition)?.id;
  const seen = new Set();
  for (const tool of list) {
    const name = tool?.name;
    if (!isObject(tool) || typeof name !== "string" || !CLIENT_TOOL_NAME.test(name)) {
      notes.push(notOfferedNote(String(name), "its name must hold 1 to 64 letters, digits, hyphens, or underscores"));
      continue;
    }
    if (engineTools.has(name) || RESERVED.some((pattern) => pattern.test(name))) {
      notes.push(notOfferedNote(name, "the engine has a tool of that name, which wins"));
      continue;
    }
    if (seen.has(name)) {
      notes.push(notOfferedNote(name, "the client declared a tool of that name already"));
      continue;
    }
    if (tool.parameters !== undefined && (!isObject(tool.parameters) || tool.parameters.type !== "object")) {
      notes.push(notOfferedNote(name, 'its parameters must be a JSON schema of type "object"'));
      continue;
    }
    const agents = tool.agents === undefined ? [lead] : tool.agents;
    if (!Array.isArray(agents) || !agents.length || agents.some((id) => !agentIds.includes(id))) {
      notes.push(notOfferedNote(name, `its agents must be ids of the definition's agents: ${agentIds.join(", ")}`));
      continue;
    }
    seen.add(name);
    const declared = { name, description: typeof tool.description === "string" ? tool.description : "", parameters: tool.parameters ?? NO_PARAMETERS };
    for (const id of new Set(agents)) byAgent.set(id, [...(byAgent.get(id) ?? []), declared]);
  }
  return { byAgent, notes };
}

/**
 * The result a model reads when the turn ends to hand a call to the client (end-turn).
 * @param {string} tool
 * @returns {string}
 */
export function handedText(tool) {
  return `The client runs ${tool} itself; its result will come with the next message. End your turn now.`;
}

/**
 * How the client's result of an end-turn call reaches the agent with its next turn, paired with the call.
 * @param {{ tool: string, call: string, text: string, error: boolean }} result
 * @returns {string}
 */
export function resultMessage({ tool, call, text, error }) {
  return `The client ran ${tool} (call ${call}) and ${error ? "it failed" : "returned"}:\n${text}`;
}

/**
 * The result of a round-trip call the client did not answer in time.
 * @param {string} tool
 * @param {number} seconds
 * @returns {string}
 */
export function timeoutText(tool, seconds) {
  return `The client did not answer the call to ${tool} within ${seconds} seconds, so it did not run. Continue without its result, or call it again if it is needed.`;
}

/** The error of a call no client can run: nobody in this run answers tool calls. */
export const UNAVAILABLE_TEXT = "No client answers tool calls in this run, so the tool did not run. Continue without it.";

/** The error of a call the client cancelled, or one the node closed under. */
export const CANCELLED_TEXT = "The client cancelled the tool call, so it did not run.";
