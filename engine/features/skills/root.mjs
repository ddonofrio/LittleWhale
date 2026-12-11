// The skills feature's Cordis plugin at the root of a node. When the node starts it downloads the skills of the
// remote sources into their cache folders (remote.mjs), and it tells the client, as notices, of each skill another
// of the same name hides, each skill that cannot be read, and each source that could not be fetched. The notices
// wait for the first entry of a session log, so a client that is listening hears them. It adds nothing a model
// reads: the agents' presets do (plugin.mjs).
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
 * @param {{ roots: string[], rule: string, sources: { url: string, cache: string }[] }} config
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
  ctx.on("session/event", () => {
    for (const text of pending.splice(0)) ctx.littlewhale.emit("notice", { level: "warn", text, feature: "skills" });
  });
}
