// The one place that knows where DeepSeek Harness's built packages are. The host side asks it for the CLI and the
// SDK client; the runtime side imports the packages its plugins use through it, by their real path, so that the
// engine shares each module instance with the runtime instead of loading a second copy. It also reads the model
// catalog of the pi-ai package DeepSeek Harness routes through. It starts nothing and holds no state but a cache.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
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

/**
 * The file an `exports` map of a package's `package.json` gives a subpath, under the conditions an ES module import
 * matches (`import`, `node`, `default`), or null when it gives none.
 * @param {unknown} exports  the `exports` field
 * @param {string} subpath  `.` or `./<path>`
 * @returns {string | null}  relative to the package's folder
 */
export function exportTarget(exports, subpath) {
  const pick = (entry) => {
    if (typeof entry === "string") return entry;
    if (Array.isArray(entry)) return entry.map(pick).find(Boolean) ?? null;
    if (entry === null || typeof entry !== "object") return null;
    for (const [condition, value] of Object.entries(entry)) {
      if (condition === "import" || condition === "node" || condition === "default") {
        const found = pick(value);
        if (found) return found;
      }
    }
    return null;
  };
  if (typeof exports === "string" || Array.isArray(exports)) return subpath === "." ? pick(exports) : null;
  if (exports === null || typeof exports !== "object") return null;
  const keyed = Object.keys(exports).some((key) => key.startsWith("."));
  if (!keyed) return subpath === "." ? pick(exports) : null;
  return Object.hasOwn(exports, subpath) ? pick(exports[subpath]) : null;
}

/**
 * Import a package one of DeepSeek Harness's packages depends on, as that package resolves it: from its own
 * `node_modules`, by its ES module entry. A test fixture that speaks a protocol DeepSeek Harness implements (an MCP
 * server, for one) imports the same library this way.
 * @param {string} folder  the depending package's folder under `packages/`, such as `mcp/mcp-client`
 * @param {string} specifier  a package name with an optional subpath, such as `@modelcontextprotocol/server/stdio`
 * @param {string} [vendor]
 * @returns {Promise<any>}  the module's namespace
 */
export function importDshDependency(folder, specifier, vendor = currentVendor()) {
  const parts = specifier.split("/");
  const length = specifier.startsWith("@") ? 2 : 1;
  const name = parts.slice(0, length).join("/");
  const subpath = parts.length > length ? `./${parts.slice(length).join("/")}` : ".";
  const root = realpathSync(join(vendor, "packages", folder, "node_modules", name));
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const target = manifest.exports === undefined ? (subpath === "." ? (manifest.module ?? manifest.main ?? "index.js") : subpath) : exportTarget(manifest.exports, subpath);
  if (!target) throw new Error(`${name} does not export ${subpath} to an ES module import.`);
  return import(pathToFileURL(join(root, target)).href);
}

/**
 * Import a package that a dependency of one of DeepSeek Harness's packages depends on, as that dependency resolves
 * it: from the `node_modules` folder that holds the dependency, by its ES module entry. The browser family reaches
 * `playwright-core` this way, through the `@playwright/mcp` of DeepSeek Harness's experimental Playwright plugin.
 * @param {string} folder  the depending package's folder under `packages/`, such as `experimental/browser-use-playwright-mcp`
 * @param {string} via  its dependency, such as `@playwright/mcp`
 * @param {string} specifier  a package name with an optional subpath, such as `playwright-core`
 * @param {string} [vendor]
 * @returns {Promise<any>}  the module's namespace
 */
export function importDshDependencyOf(folder, via, specifier, vendor = currentVendor()) {
  const parts = specifier.split("/");
  const length = specifier.startsWith("@") ? 2 : 1;
  const name = parts.slice(0, length).join("/");
  const subpath = parts.length > length ? `./${parts.slice(length).join("/")}` : ".";
  const viaRoot = realpathSync(join(vendor, "packages", folder, "node_modules", via));
  // The node_modules folder holding `via` holds its dependencies too, as pnpm lays them out.
  const modules = viaRoot.slice(0, viaRoot.lastIndexOf(`${sep}node_modules${sep}`) + `${sep}node_modules`.length);
  const root = realpathSync(join(modules, name));
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const target = manifest.exports === undefined ? (subpath === "." ? (manifest.module ?? manifest.main ?? "index.js") : subpath) : exportTarget(manifest.exports, subpath);
  if (!target) throw new Error(`${name} does not export ${subpath} to an ES module import.`);
  return import(pathToFileURL(join(root, target)).href);
}

const costs = new Map();

/**
 * The prices the installed pi-ai catalog gives one provider kind's models, by model id: US dollars per million
 * tokens, as pi-ai's catalog writes them (`input`, `output`, `cacheRead`, `cacheWrite`). The catalog is the snapshot
 * DeepSeek Harness was built with; nothing is fetched.
 * @param {string} provider  the pi-ai provider id, such as `openrouter`
 * @param {string} [vendor]
 * @returns {Map<string, { input?: number, output?: number, cacheRead?: number, cacheWrite?: number }> | null}  null when
 *   the catalog has no such provider
 */
export function catalogModelPrices(provider, vendor = currentVendor()) {
  const key = `${vendor}\n${provider}`;
  if (costs.has(key)) return costs.get(key);
  let prices = null;
  try {
    const piAi = realpathSync(join(vendor, "packages/llm/llm-pi-ai/node_modules/@earendil-works/pi-ai"));
    const file = join(piAi, "dist/providers/data", `${provider}.json`);
    if (/^[\w.-]+$/.test(provider) && existsSync(file)) {
      prices = new Map();
      for (const byKey of Object.values(JSON.parse(readFileSync(file, "utf8")))) {
        for (const model of Object.values(byKey)) {
          if (model?.type !== "chat" || !model.id || !model.cost || prices.has(model.id)) continue;
          const price = {};
          for (const field of ["input", "output", "cacheRead", "cacheWrite"]) if (Number.isFinite(model.cost[field])) price[field] = model.cost[field];
          prices.set(model.id, price);
        }
      }
    }
  } catch {
    prices = null;
  }
  costs.set(key, prices);
  return prices;
}
