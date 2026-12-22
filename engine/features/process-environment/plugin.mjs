// The process-environment feature's Cordis plugin, at the root of a node. It provides `littlewhaleProcessEnvironment`,
// which the os-sandbox feature's launcher asks, for each launch, what environment and limits the agent's processes
// get (rule.mjs), and makes the allowlist's home folder (`.littlewhale/home`, mode 0700) before each launch that needs
// it. After a shell call (`tools/post-execute`) it adds a note when a process was stopped by a limit. It
// keeps no state beyond its configuration.
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { makeOwnFolder } from "../../own-folder.mjs";
import { childEnvironment, limitNote, limitPrelude, needsPrivateHome, PRIVATE_HOME } from "./rule.mjs";
import { PRIVATE_TMP } from "../os-sandbox/rule.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-process-environment";

/** The tool pipeline, and the presets, to know whose call it is. */
export const inject = ["tools", "agentPresets"];

/** A result with a line added to its last text block. */
function withLine(decision, result, line) {
  const content = [...(decision?.content ?? result?.content ?? [])];
  const at = content.findLastIndex((block) => block?.type === "text");
  if (at < 0) content.push({ type: "text", text: line });
  else content[at] = { ...content[at], text: `${content[at].text.replace(/\n*$/, "")}\n${line}` };
  return { ...(decision ?? {}), kind: decision?.kind === "block" ? "block" : "accept", content };
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ environment: string, variables?: Record<string, string>, agents: Record<string, { childEnvironment: string, extraEnv: string[], ownInstalls: boolean, limits: object }>, fallback: string, tools: Record<string, { commands: string[] }> }} config
 */
export function apply(ctx, config) {
  const environment = realpathSync(config.environment);
  const tmp = join(environment, PRIVATE_TMP);
  const entryOf = (preset) => config.agents[preset] ?? config.agents[config.fallback];
  const shellTools = new Set(Object.entries(config.tools ?? {}).filter(([, declaration]) => declaration.commands?.length).map(([id]) => id));

  ctx.provide("littlewhaleProcessEnvironment", {
    /**
     * The environment and limits of one launch of an agent's process.
     * @param {string | undefined} preset
     * @param {{ facts?: Record<string, string>, network?: Record<string, string>, runtime?: string | null }} [parts]  `runtime`: the
     *   launcher's runtime folder for the environment, which XDG_RUNTIME_DIR names
     */
    launch(preset, { facts = {}, network = {}, runtime = null } = {}) {
      const entry = entryOf(preset);
      // Made at each launch that needs it, as a command may have removed it; making it changes nothing when it is there.
      if (needsPrivateHome(entry.childEnvironment)) makeOwnFolder(environment, PRIVATE_HOME, { mode: 0o700 });
      return {
        env: childEnvironment({ mode: entry.childEnvironment, parent: process.env, environment, tmp, runtime, variables: config.variables ?? {}, extraEnv: entry.extraEnv, ownInstalls: entry.ownInstalls, facts, network }),
        prelude: limitPrelude(entry.limits),
        limits: entry.limits,
      };
    },
  });

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    if (!shellTools.has(exec.name) || !exec.agent) return decision;
    const entry = entryOf(presetOf(ctx, exec.agent));
    const value = result?.value ?? {};
    const text = (decision?.content ?? result?.content ?? []).filter((block) => block?.type === "text").map((block) => block.text).join("\n");
    const note = limitNote({ signal: value.signal ?? null, exitCode: value.exitCode ?? null, text }, entry.limits);
    return note ? withLine(decision, result, note) : decision;
  });
}
