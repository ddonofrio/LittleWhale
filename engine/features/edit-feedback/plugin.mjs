// The edit-feedback feature's Cordis plugin, at the root of a node. After a call of a tool that changes files
// succeeds (`tools/post-execute`, after the listeners inside it), it runs the agent's formatters on each changed file
// (formatter.mjs), then, when the agent's diagnostics are on, tells the language servers that read those files about
// them, waits for their errors (lsp-client.mjs), and appends the text rules.mjs words to the tool's result. A file
// no server reads waits for nothing. The servers are the lsp family's known ones found on the PATH and the
// `languageServers` rows; each starts at its first file and stops with the plugin.
import { existsSync, realpathSync } from "node:fs";
import { onPath } from "../../host/programs.mjs";
import { foundServers } from "../../tools/lsp/family.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { detectionChecks, formatFile } from "./formatter.mjs";
import { createLspPool } from "./lsp-client.mjs";
import { changedFiles, feedbackText, formattersFor, scrubbedEnv, serverTable } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-edit-feedback";

/** The presets, to know whose call it is. */
export const inject = ["agentPresets"];

/** Write a diagnostic line to stderr: stdout carries the SDK protocol. */
function warn(message) {
  process.stderr.write(`littlewhale-edit-feedback: ${message}\n`);
}

/**
 * The result with text appended to its last text block.
 * @param {object | undefined} decision
 * @param {object} result
 * @param {string} text
 */
export function withText(decision, result, text) {
  const content = [...(decision?.content ?? result?.content ?? [])];
  const at = content.findLastIndex((block) => block?.type === "text");
  if (at < 0) content.push({ type: "text", text: text.replace(/^\n+/, "") });
  else content[at] = { ...content[at], text: `${content[at].text}${text}` };
  return { ...(decision ?? {}), kind: "accept", content };
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ folder: string, tools: Record<string, { paths: unknown[] }>, harness: object, agents: Record<string, object>, formatters: object[], languageServers: object[] }} config
 */
export function apply(ctx, config) {
  const folder = existsSync(config.folder) ? realpathSync(config.folder) : config.folder;
  const env = scrubbedEnv(process.env);
  const pool = createLspPool({ servers: serverTable(foundServers((command) => onPath(command)), config.languageServers), root: folder, env, warn });
  ctx.effect(() => () => void pool.close(), "littlewhale-edit-feedback servers");
  const entryOf = (agent) => config.agents[presetOf(ctx, agent)] ?? config.harness;

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    const declaration = config.tools[exec.name];
    if (!declaration || !exec.agent || result?.error || decision?.kind === "block" || decision?.kind === "deny") return decision;
    const entry = entryOf(exec.agent);
    if (entry.formatAfterEdit === "off" && !entry.diagnosticsAfterEdit) return decision;
    const files = changedFiles({ declaration, args: exec.arguments ?? {}, value: result?.value, folder }).filter((file) => existsSync(file));
    if (!files.length) return decision;
    for (const file of files) {
      const formatters = formattersFor({ mode: entry.formatAfterEdit, file, rows: config.formatters, checks: entry.formatAfterEdit === "detected" ? detectionChecks(file, folder) : undefined });
      if (formatters.length) await formatFile(formatters, file, { cwd: folder, env, warn });
    }
    if (!entry.diagnosticsAfterEdit || !files.some((file) => pool.reads(file))) return decision;
    const diagnostics = await pool.touch(files);
    const text = feedbackText({ tool: exec.name, files, diagnostics, folder, maxPerFile: entry.maxDiagnosticsPerFile, maxOtherFiles: entry.maxOtherFiles });
    return text ? withText(decision, result, text) : decision;
  });
}
