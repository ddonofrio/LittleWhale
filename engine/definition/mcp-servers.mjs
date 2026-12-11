// The MCP servers of a definition: each server's name, title, and transport (a local command with its arguments and
// working folder, or an address), and the servers each agent is given. Secrets a server needs (environment values,
// headers) are not part of a definition: they are given to `engine.open` (docs/api.md, "MCP servers"). Plain checks
// that report problems the way check.mjs does; check.mjs calls them. It starts no server (features/mcp does).

/** The fields of a server entry. */
export const MCP_SERVER_FIELDS = ["name", "title", "transport", "command", "args", "cwd", "url", "enabled"];

/** The transports a server is reached by: a local command over stdio, or an address over Streamable HTTP. */
export const MCP_TRANSPORTS = ["stdio", "http"];

/**
 * A server's name: the namespace of its tools (`mcp__<name>__<tool>`), as DeepSeek Harness's MCP client accepts it
 * (`SERVER_NAME_PATTERN`, packages/mcp/mcp-client/src/config.ts).
 */
export const MCP_SERVER_NAME = /^[A-Za-z0-9_-]{1,32}$/;

/** The longest title, as a definition's names. */
const TITLE_MAX = 80;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const shown = (value) => (value === undefined ? "missing" : JSON.stringify(value));

/** Whether a text is an http or https URL. */
function isHttpURL(text) {
  try {
    const url = new URL(text);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Check a definition's `mcpServers` and complete each entry.
 * @param {unknown} value
 * @param {(path: string, message: string) => void} report
 * @returns {import("./types.mjs").McpServer[]}
 */
export function checkMcpServers(value, report) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    report("mcpServers", "mcpServers must be an array of { name, transport, command, args, cwd, url }.");
    return [];
  }
  const servers = [];
  const seen = new Set();
  value.forEach((server, index) => {
    const path = `mcpServers[${index}]`;
    if (!isObject(server)) return report(path, "An MCP server must be an object: { name, transport, command, args, cwd } or { name, transport, url }.");
    const problems = [];
    const problem = (where, message) => problems.push([where ? `${path}.${where}` : path, message]);
    const name = server.name;
    if (typeof name !== "string" || !MCP_SERVER_NAME.test(name)) problem("name", `The MCP server name ${shown(name)} must hold 1 to 32 letters, digits, hyphens, or underscores: its tools are named mcp__<name>__<tool>.`);
    else if (seen.has(name)) problem("name", `The MCP server name ${shown(name)} is used twice. Give each server its own name.`);
    else seen.add(name);
    const label = shown(name);
    if (server.title !== undefined && (typeof server.title !== "string" || server.title.length > TITLE_MAX)) problem("title", `The title of MCP server ${label} must be a string of at most ${TITLE_MAX} characters.`);
    if (!MCP_TRANSPORTS.includes(server.transport)) problem("transport", `MCP server ${label} has transport ${shown(server.transport)}. Use "stdio" for a local command or "http" for an address.`);
    if (server.transport === "stdio") {
      if (typeof server.command !== "string" || !server.command.trim()) problem("command", `MCP server ${label} runs over stdio and needs a command: the program to start.`);
      if (server.args !== undefined && (!Array.isArray(server.args) || !server.args.every((arg) => typeof arg === "string"))) problem("args", `The args of MCP server ${label} must be an array of strings.`);
      if (server.cwd !== undefined && typeof server.cwd !== "string") problem("cwd", `The cwd of MCP server ${label} must be a path, a string.`);
      if (server.url !== undefined) problem("url", `MCP server ${label} runs over stdio and takes no url. Remove it, or use transport "http".`);
    }
    if (server.transport === "http") {
      if (typeof server.url !== "string" || !isHttpURL(server.url)) problem("url", `MCP server ${label} is reached over http and needs a url, an http or https address; it is ${shown(server.url)}.`);
      for (const key of ["command", "args", "cwd"]) if (server[key] !== undefined) problem(key, `MCP server ${label} is reached over http and takes no ${key}. Remove it, or use transport "stdio".`);
    }
    if (server.enabled !== undefined && typeof server.enabled !== "boolean") problem("enabled", `enabled of MCP server ${label} must be true or false.`);
    for (const key of Object.keys(server)) {
      if (key === "env" || key === "headers") problem(key, `A definition holds no secrets. Remove ${key} from MCP server ${label} and give it to engine.open in secrets, under "mcp:${typeof name === "string" ? name : "<name>"}": { ${key}: { … } }.`);
      else if (!MCP_SERVER_FIELDS.includes(key)) problem(key, `Unknown MCP server field ${shown(key)}. Use ${MCP_SERVER_FIELDS.join(", ")}.`);
    }
    for (const [where, message] of problems) report(where, message);
    if (problems.length) return;
    const completed = { name, title: server.title?.trim() || name, transport: server.transport, enabled: server.enabled ?? true };
    if (server.transport === "stdio") Object.assign(completed, { command: server.command, args: [...(server.args ?? [])], cwd: server.cwd ?? "" });
    else completed.url = server.url;
    servers.push(completed);
  });
  return servers;
}

/**
 * Check an agent's `mcpServers`: the names of the definition's servers it is given, each once.
 * @param {unknown} value
 * @param {string} path  the agent's path, such as `agents[0]`
 * @param {string} agent  the agent's id, quoted
 * @param {string[]} names  the definition's server names
 * @param {(path: string, message: string) => void} report
 * @returns {string[] | undefined}  undefined when the agent gives none
 */
export function checkAgentMcpServers(value, path, agent, names, report) {
  if (value === undefined) return undefined;
  const where = `${path}.mcpServers`;
  if (!Array.isArray(value)) {
    report(where, `The mcpServers of agent ${agent} must be an array of the names of the definition's MCP servers.`);
    return [];
  }
  const kept = [];
  value.forEach((name, index) => {
    if (!names.includes(name)) report(`${where}[${index}]`, `There is no MCP server ${shown(name)}. Name one of the definition's mcpServers: ${names.join(", ") || "none yet, so add one"}.`);
    else if (kept.includes(name)) report(`${where}[${index}]`, `Agent ${agent} lists the MCP server ${shown(name)} twice. List each server once.`);
    else kept.push(name);
  });
  return kept;
}
