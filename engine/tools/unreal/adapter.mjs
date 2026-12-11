// The Unreal call_tool adapter, as plain functions: Epic's Unreal MCP server hides its toolsets behind one tool,
// `call_tool`, and small models call it wrongly in a few predictable ways. Before a call, a `<toolset>.<tool>` tool name
// is split into `toolset_name` and `tool_name`; after a failed call, a parameter Epic asks for that the toolset's schema
// lets be left out is filled (its default, else null) and the call is sent once more, and a toolset or tool that does
// not exist gets the real names appended to the error. It sends nothing itself: the plugin (plugin.mjs) gives it
// `invoke`, which runs `call_tool`, and `describe`, which runs one of the server's other tools.
//
// Ported from Unsloth Studio, `studio/backend/integrations/unreal/mcp_adapter.py`, commit 2453070, AGPL-3.0.

/** The tool of Epic's Unreal MCP server that runs a toolset's tool. */
export const CALL_TOOL = "call_tool";

/** The tool that lists a toolset's tools with their input schemas. */
export const DESCRIBE_TOOLSET = "describe_toolset";

/** The tool that lists the server's toolsets, one `- <name>: <description>` line each. */
export const LIST_TOOLSETS = "list_toolsets";

/** How long a toolset's schemas and a server's toolset names are kept, in milliseconds. Studio's `_SCHEMA_TTL_S` (300 s). */
export const SCHEMA_TTL_MS = 300_000;

// Epic's error texts, as Studio reads them (mcp_adapter.py): the result text, `Error: ` and the server's message.
const UNKNOWN_TOOL = /^Error: (?:Unknown tool (?<a>\S+)|Tool '(?<b>[^']+)' not found)/m;
const UNKNOWN_TOOLSET = /^Error: Toolset '(?<ts>[^']+)' not found/m;
const NEEDS_DEFAULT = /input param "(?<p>[^"]+)" needs a default value/;
const MISSING_PARAM = /input param "(?<p>[^"]+)" is required by the function input schema Json, but is missing/;
const TOOLSET_LINE = /^- ([A-Za-z0-9_.]+):/gm;

/** Appended to an unknown toolset's error, before the server's toolset names. */
export const TOOLSETS_HINT = "\nToolsets on this server: ";

/** Appended to an unknown tool's error, before the toolset's tool names. */
export const toolsHint = (toolset) => `\nTools in ${toolset}: `;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The arguments of a `call_tool` call with a dotted tool name split: `toolset.tool` with that toolset loses its
 * prefix, and `toolset.tool` without a toolset becomes both. Other arguments are returned as they are, the same object.
 * @param {unknown} args
 * @returns {unknown}
 */
export function prepare(args) {
  if (!isObject(args)) return args;
  const tool = args.tool_name;
  const toolset = args.toolset_name;
  if (typeof tool !== "string" || !tool.includes(".")) return args;
  if (typeof toolset === "string" && toolset && tool.startsWith(`${toolset}.`)) return { ...args, tool_name: tool.slice(toolset.length + 1) };
  if (!toolset) {
    const cut = tool.lastIndexOf(".");
    const head = tool.slice(0, cut);
    const short = tool.slice(cut + 1);
    if (head && short) return { ...args, toolset_name: head, tool_name: short };
  }
  return args;
}

/**
 * The input schema of each tool `describe_toolset` lists, by short name (past the last dot), or an empty object when
 * the text is not its JSON.
 * @param {string} text
 * @returns {Record<string, object>}
 */
export function parseDescribe(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return {};
  }
  const tools = isObject(data) ? data.tools : null;
  const out = {};
  for (const tool of Array.isArray(tools) ? tools : []) {
    if (isObject(tool) && typeof tool.name === "string") out[tool.name.slice(tool.name.lastIndexOf(".") + 1)] = tool.inputSchema || {};
  }
  return out;
}

/**
 * The toolset names `list_toolsets` lists.
 * @param {string} text
 * @returns {string[]}
 */
export function parseToolsetNames(text) {
  return [...String(text ?? "").matchAll(TOOLSET_LINE)].map((match) => match[1]);
}

/**
 * The arguments with every property the schema does not require and the call left out: its default, else null.
 * Null when there is nothing to add.
 * @param {unknown} schema
 * @param {Record<string, unknown>} args
 * @returns {Record<string, unknown> | null}
 */
export function fillOptional(schema, args) {
  const props = isObject(schema) ? schema.properties : null;
  if (!isObject(props)) return null;
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const filled = { ...args };
  let added = false;
  for (const [name, spec] of Object.entries(props)) {
    if (Object.hasOwn(filled, name) || required.has(name)) continue;
    filled[name] = isObject(spec) && Object.hasOwn(spec, "default") ? spec.default : null;
    added = true;
  }
  return added ? filled : null;
}

/**
 * A cache of each toolset's schemas and of the server's toolset names, each kept `SCHEMA_TTL_MS`. Only an answer
 * that listed something is kept, as Studio keeps it.
 * @param {{ now?: () => number, ttlMs?: number }} [options]  `now` in milliseconds
 */
export function schemaCache({ now = () => performance.now(), ttlMs = SCHEMA_TTL_MS } = {}) {
  const entries = new Map();
  const fresh = (key) => {
    const hit = entries.get(key);
    return hit && now() - hit.at < ttlMs ? hit.value : undefined;
  };
  const keep = (key, value) => entries.set(key, { at: now(), value });
  return {
    /**
     * The schemas of a toolset's tools, by short name.
     * @param {string} toolset
     * @param {(tool: string, args: object) => Promise<string>} describe
     * @returns {Promise<Record<string, object>>}
     */
    async schemas(toolset, describe) {
      const key = `toolset:${toolset}`;
      const hit = fresh(key);
      if (hit) return hit;
      const schemas = parseDescribe(await describe(DESCRIBE_TOOLSET, { toolset_name: toolset }));
      if (Object.keys(schemas).length) keep(key, schemas);
      return schemas;
    },
    /**
     * The server's toolset names.
     * @param {(tool: string, args: object) => Promise<string>} describe
     * @returns {Promise<string[]>}
     */
    async toolsets(describe) {
      const hit = fresh("toolsets");
      if (hit) return hit;
      const names = parseToolsetNames(await describe(LIST_TOOLSETS, {}));
      if (names.length) keep("toolsets", names);
      return names;
    },
  };
}

/**
 * What to do about a failed `call_tool`: the arguments to send once more, or null, and the text to append to the
 * result, or "". A parameter Epic asks for is filled only when the schema lets it be left out: a required one is the
 * model's to send.
 * @param {{ args: unknown, result: string, cache: ReturnType<typeof schemaCache>, describe: (tool: string, args: object) => Promise<string> }} input
 *   `result`: the call's text, `Error: ` and the server's message when it failed
 * @returns {Promise<{ retry: Record<string, unknown> | null, hint: string }>}
 */
export async function repair({ args, result, cache, describe }) {
  const none = { retry: null, hint: "" };
  if (typeof result !== "string" || !result.startsWith("Error") || !isObject(args)) return none;
  const toolset = args.toolset_name;
  const tool = args.tool_name;
  const missing = NEEDS_DEFAULT.exec(result) ?? MISSING_PARAM.exec(result);
  if (missing) {
    if (typeof toolset === "string" && typeof tool === "string") {
      const schema = (await cache.schemas(toolset, describe))[tool];
      const inner = isObject(args.arguments) ? args.arguments : {};
      const filled = fillOptional(schema ?? {}, inner);
      if (filled && Object.hasOwn(filled, missing.groups.p)) return { retry: { ...args, arguments: filled }, hint: "" };
    }
    return none;
  }
  if (UNKNOWN_TOOLSET.test(result)) {
    const names = await cache.toolsets(describe);
    return names.length ? { retry: null, hint: TOOLSETS_HINT + names.join(", ") } : none;
  }
  if (UNKNOWN_TOOL.test(result) && typeof toolset === "string" && toolset) {
    const names = Object.keys(await cache.schemas(toolset, describe)).sort();
    if (names.length) return { retry: null, hint: toolsHint(toolset) + names.join(", ") };
  }
  return none;
}

/**
 * Run one `call_tool` the way Studio's adapter does: split a dotted name, call, and on a failure either call once
 * more with the filled arguments or append the real names. `invoke` returns the call's outcome with its text, which
 * starts with `Error: ` when the call failed.
 * @template {{ text: string }} O
 * @param {{ args: unknown, invoke: (args: unknown) => Promise<O>, describe: (tool: string, args: object) => Promise<string>, cache: ReturnType<typeof schemaCache> }} input
 * @returns {Promise<{ outcome: O, args: unknown, hint: string }>}  the outcome the model gets, the arguments it ran with, and the text to append
 */
export async function callTool({ args, invoke, describe, cache }) {
  const prepared = prepare(args);
  const outcome = await invoke(prepared);
  const { retry, hint } = await repair({ args: prepared, result: outcome.text, cache, describe });
  if (retry) return { outcome: await invoke(retry), args: retry, hint: "" };
  return { outcome, args: prepared, hint };
}
