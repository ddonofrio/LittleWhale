// The one place that knows where DeepSeek Harness's built packages are. The host side asks it for the CLI and the
// SDK client; the runtime side imports the packages its plugins use through it, by their real path, so that the
// engine shares each module instance with the runtime instead of loading a second copy. It also reads the model
// catalog of the pi-ai package DeepSeek Harness routes through. It starts nothing and holds no state but a cache.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The vendored DeepSeek Harness next to `engine/`, used when no other folder is given. */
export const DEFAULT_VENDOR = fileURLToPath(new URL("../../vendor/deepseek/", import.meta.url));

/** The environment variable the host sets so the runtime side finds the same DeepSeek Harness it was started from. */
export const VENDOR_ENV = "LITTLEWHALE_DSH";

/** The command that builds DeepSeek Harness, for error messages. */
export const BUILD_COMMAND = "cd vendor/deepseek && pnpm install && pnpm run build:artifacts";

/**
 * The files of a DeepSeek Harness folder the host needs.
 * @param {string} [vendor]  the folder; the vendored one by default
 * @returns {{ root: string, bin: string, sdkClient: string }}
 */
export function dshPaths(vendor = DEFAULT_VENDOR) {
  return {
    root: vendor,
    bin: join(vendor, "apps/cli/lib/bin.js"),
    sdkClient: join(vendor, "packages/sdk/client/lib/index.js"),
  };
}

/**
 * Whether a DeepSeek Harness folder is built: its CLI and SDK client exist.
 * @param {string} [vendor]
 * @returns {boolean}
 */
export function isBuilt(vendor = DEFAULT_VENDOR) {
  const paths = dshPaths(vendor);
  return existsSync(paths.bin) && existsSync(paths.sdkClient);
}

/** The DeepSeek Harness folder of this process: the host's choice in the runtime, else the vendored one. */
function currentVendor() {
  return process.env[VENDOR_ENV] || DEFAULT_VENDOR;
}

/**
 * Import one built module of a DeepSeek Harness package by its path under `packages/`, resolved to its real path so
 * the runtime's own instance is shared.
 * @param {string} path  such as `core/tools/lib/pipeline.js`
 * @param {string} [vendor]  the DeepSeek Harness folder; this process's by default
 * @returns {Promise<any>}  the module's namespace
 */
export function importDsh(path, vendor = currentVendor()) {
  return import(pathToFileURL(realpathSync(join(vendor, "packages", path))).href);
}

/**
 * The file URL of a DeepSeek Harness package's built entry, for a patch row's `name`. Some packages are not
 * resolvable by their bare name from an agent preset's rows (`@deepseek-ai/dsh-tool-lsp`, for one); a row names
 * those by this URL. Pure: it builds the URL and reads nothing.
 * @param {string} folder  the package's folder under `packages/`, such as `lsp/tool-lsp`
 * @param {string} [vendor]  the DeepSeek Harness folder; the vendored one by default
 * @returns {string}
 */
export function dshPluginURL(folder, vendor = DEFAULT_VENDOR) {
  return pathToFileURL(join(vendor, "packages", folder, "lib/index.js")).href;
}

const catalogs = new Map();

/**
 * The chat models the installed pi-ai catalog describes for one provider kind, by id, each with its wire protocol.
 * @param {string} provider  the pi-ai provider id, such as `openrouter`
 * @param {string} [vendor]
 * @returns {Map<string, string> | null}  model id to pi-ai api; null when the catalog has no such provider
 */
export function catalogChatModels(provider, vendor = currentVendor()) {
  const key = `${vendor}\n${provider}`;
  if (catalogs.has(key)) return catalogs.get(key);
  let models = null;
  try {
    const piAi = realpathSync(join(vendor, "packages/llm/llm-pi-ai/node_modules/@earendil-works/pi-ai"));
    const file = join(piAi, "dist/providers/data", `${provider}.json`);
    if (/^[\w.-]+$/.test(provider) && existsSync(file)) {
      models = new Map();
      for (const byKey of Object.values(JSON.parse(readFileSync(file, "utf8")))) {
        for (const model of Object.values(byKey)) if (model?.type === "chat" && model.id) models.set(model.id, model.api);
      }
    }
  } catch {
    models = null;
  }
  catalogs.set(key, models);
  return models;
}
