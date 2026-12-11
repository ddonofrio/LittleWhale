// The lifecycle-hooks feature's Cordis plugin, mounted in an agent's preset. It reads the hook files the harness
// lists, merges them after the agent's own rows (rules.mjs), writes the result to the node's private folder, outside
// the environment where an agent could change it, and loads DeepSeek Harness's hook bridge for the format on it as a
// child plugin. The bridge runs each hook through the `shell` service, so the OS sandbox and the process
// environment apply to hook processes as to the agent's own commands, and it writes `hook/invoked` and
// `hook/result` to the session log. A hook file that cannot be read is skipped with a notice.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { hookFilePath, mergeConfigs, unreadableFileText } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-lifecycle-hooks";

/** The bridge: the node's private folder, and notices. */
export const inject = ["littlewhale"];

/** Each format's bridge, by its built entry under `packages/`. */
export const BRIDGES = {
  "claude-code": "experimental/hooks-claude-code/lib/index.js",
  codex: "experimental/hooks-codex/lib/index.js",
};

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ preset: string, format: "claude-code" | "codex", config: object, files: string[], environment: string, model: string }} config
 */
export async function apply(ctx, config) {
  const environment = config.environment ?? ctx.littlewhale.paths.environment;
  // A preset may load while the node opens, before a client listens: a notice waits for the first entry of a
  // session log after this plugin loaded.
  const pending = [];
  const tell = (text) => pending.push(text);
  ctx.on("session/event", () => {
    for (const text of pending.splice(0)) ctx.littlewhale.emit("notice", { level: "warn", text, feature: "lifecycle-hooks" });
  });
  const configs = [config.config];
  for (const listed of config.files ?? []) {
    const path = hookFilePath(listed, environment);
    try {
      configs.push(JSON.parse(await readFile(path, "utf8")));
    } catch (error) {
      const reason = error?.code === "ENOENT" ? "it does not exist" : error instanceof SyntaxError ? "it is not JSON" : String(error?.message ?? error);
      tell(unreadableFileText(path, reason));
    }
  }
  const merged = mergeConfigs(configs);
  if (!Object.keys(merged.hooks).length) return;
  const folder = join(ctx.littlewhale.paths.node, "lifecycle-hooks");
  await mkdir(folder, { recursive: true });
  const configPath = join(folder, `${config.preset}.json`);
  await writeFile(configPath, `${JSON.stringify(merged, null, 2)}\n`);
  const bridge = await importDsh(BRIDGES[config.format] ?? BRIDGES["claude-code"]);
  ctx.plugin(bridge, config.format === "codex" ? { configPath, model: config.model ?? "" } : { configPath });
}
