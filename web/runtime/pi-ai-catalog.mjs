// The chat models the installed pi-ai catalog describes for each provider, read from the package that DeepSeek
// Harness's pi-ai adapter loads. A run's patch needs it to tell a catalog model, which DeepSeek Harness serves as
// is, from a model the catalog has not caught up with, which the route must list with its wire protocol.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PI_AI = fileURLToPath(new URL("../../vendor/deepseek/packages/llm/llm-pi-ai/node_modules/@earendil-works/pi-ai", import.meta.url));

const cache = new Map();

/**
 * The chat models the installed catalog describes for one provider, by id, each with its wire protocol.
 * @param {string} provider  the pi-ai provider id, as LittleWhale's provider kind names it
 * @returns {Map<string, string> | null}  model id to pi-ai api; null when the catalog cannot be read
 */
export function catalogChatModels(provider) {
  if (cache.has(provider)) return cache.get(provider);
  let models = null;
  try {
    const file = `${realpathSync(PI_AI)}/dist/providers/data/${provider}.json`;
    if (existsSync(file)) {
      models = new Map();
      for (const byKey of Object.values(JSON.parse(readFileSync(file, "utf8")))) {
        for (const model of Object.values(byKey)) if (model?.type === "chat" && model.id) models.set(model.id, model.api);
      }
    }
  } catch {
    models = null;
  }
  cache.set(provider, models);
  return models;
}
