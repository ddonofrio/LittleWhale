// What this installation's engine (Little Whale Harness, engine/) can run of the tool library: the engine's tool
// families, asked once through `engine.tools()`, and for each tool whether a family runs it, when the engine offers
// it, and what it needs. The Tools view shows it (/api/tools).
import { statSync } from "node:fs";
import { delimiter, join } from "node:path";

let asked = null;

/**
 * The engine's tool families, asked once: `{families, error}`, `error` saying why there are none when the engine
 * could not start (for example, DeepSeek Harness is not built).
 * @param {() => Promise<{ tools: () => object[] }>} engine  the server's engine
 */
export function engineFamilies(engine) {
  asked ??= (async () => {
    try {
      return { families: (await engine()).tools(), error: null };
    } catch (error) {
      return { families: [], error: error?.message ?? String(error) };
    }
  })();
  return asked;
}

const PLATFORMS = { posix: "macOS, Linux, or another POSIX system", win32: "Windows", darwin: "macOS", linux: "Linux" };
const CLIENTS = { questions: "a client that answers questions", approvals: "a client that answers approvals" };
const SHOWN = { chart: "charts", html: "HTML pages", file: "files" };

/**
 * Whether the engine runs a tool, by its id, when it offers it, and what it needs, each need with whether this
 * installation meets it (`met`: true, false, or null when it depends on the run, such as the client or a provider).
 * @param {string} id
 * @param {{id: string, title: string, tools: {id: string, needs?: object, when?: string}[]}[]} families
 * @param {{ platform?: string, onPath?: (name: string) => boolean }} [here]
 * @returns {{ runnable: boolean, family: string | null, offered: string | null, needs: {text: string, met: boolean | null}[], ready: boolean }}
 *   `offered`: the sentence saying when the engine offers the tool, from the family's `when`; `ready`: runnable and
 *   no need is known to be unmet
 */
export function engineStatus(id, families, { platform = process.platform, onPath = isOnPath } = {}) {
  for (const family of families) {
    const tool = family.tools.find((item) => item.id === id);
    if (!tool) continue;
    const needs = describeNeeds(tool.needs ?? {}, platform, onPath);
    const offered = `To an agent whose tools list it${tool.when ? `, when ${tool.when}` : ""}.`;
    return { runnable: true, family: family.title, offered, needs, ready: needs.every((need) => need.met !== false) };
  }
  return { runnable: false, family: null, offered: null, needs: [], ready: false };
}

function describeNeeds({ binary, provider, client, shows, service, platform: wanted }, platform, onPath) {
  const needs = [];
  if (wanted) needs.push({ text: PLATFORMS[wanted] ?? wanted, met: wanted === "posix" ? platform !== "win32" : platform === wanted });
  if (binary) {
    const names = [binary].flat();
    needs.push({ text: names.length > 1 ? `one of ${names.join(", ")} on the PATH` : `${names[0]} on the PATH`, met: names.some((name) => onPath(name)) });
  }
  if (provider) needs.push({ text: `a ${provider} provider`, met: null });
  if (service) needs.push({ text: `a model for the harness's ${service} service (services.${service})`, met: null });
  if (client) needs.push({ text: CLIENTS[client] ?? `a client that supports ${client}`, met: null });
  if (shows) needs.push({ text: `a client that draws ${SHOWN[shows] ?? shows}`, met: null });
  return needs;
}

/** Whether a program can be started by name from this process's PATH. */
function isOnPath(name) {
  const extensions = process.platform === "win32" ? ["", ...(process.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";")] : [""];
  for (const folder of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      try {
        if (statSync(join(folder, name + extension)).isFile()) return true;
      } catch {
        // Not here; try the next folder.
      }
    }
  }
  return false;
}
