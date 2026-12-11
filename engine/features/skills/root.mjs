// The skills feature's Cordis plugin at the root of a node. When the node starts it downloads the skills of the
// remote sources into their cache folders (remote.mjs), and it tells the client, as notices, of each skill another
// of the same name hides, each skill that cannot be read, and each source that could not be fetched. The notices
// wait for the first entry of a session log, so a client that is listening hears them. It adds nothing a model
// reads: the agents' presets do (plugin.mjs).
import { commandFiles, commandList, controlCommand, CONTROL_COMMANDS } from "./commands.mjs";
import { discoverSkills, invalidText, shadowedText } from "./discovery.mjs";
import { pullSource } from "./remote.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-skills-root";

/** The bridge, for notices. */
export const inject = ["littlewhale"];

/** How long a node waits for its remote skills before it starts without the ones not fetched. */
export const PULL_TIMEOUT_MS = 15_000;

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ roots: string[], rule: string, sources: { url: string, cache: string }[], commands?: { templates: boolean, dirs: string[], skills: boolean } }} config
 */
export async function apply(ctx, config) {
  const pending = [];
  const signal = AbortSignal.timeout(PULL_TIMEOUT_MS);
  for (const source of config.sources ?? []) {
    const pulled = await pullSource(source.url, source.cache, { signal });
    pending.push(...pulled.problems);
  }
  const found = discoverSkills(config.roots ?? [], config.rule);
  pending.push(...found.shadowed.map(shadowedText), ...found.invalid.map(invalidText));
  // The client lists what a user may type after "/" (api.md, "Slash commands"): the control commands this node
  // answers, the command files, and the skills, as the harness's options for every agent say.
  const stopCommands = ctx.littlewhale.command("commands", () => ({
    commands: commandList({
      controls: CONTROL_COMMANDS.filter((name) => ctx.littlewhale.commandOf?.(controlCommand(name, "", "").command)),
      files: config.commands?.templates ? commandFiles(config.commands.dirs ?? []) : [],
      skills: config.commands?.skills ? discoverSkills(config.roots ?? [], config.rule).skills : [],
    }),
  }));
  ctx.effect?.(() => stopCommands, "littlewhale-skills-root.commands");
  ctx.on("session/event", () => {
    for (const text of pending.splice(0)) ctx.littlewhale.emit("notice", { level: "warn", text, feature: "skills" });
  });
}
