// What the runtime child is started with: its environment (the parent's, scrubbed of secrets by DeepSeek Harness's
// own `scrubbedParentEnv`, plus what compile adds), the patch file in the node's folder, and the SDK client that
// spawns it. It checks that no secret (a provider's key, an MCP server's environment value or header) reached either. Starting and speaking to the child is the SDK client's.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dshPaths } from "../runtime/dsh.mjs";

/** The SDK profile every node runs. */
export const PROFILE = "sdk";

/** Longest wait for the child's handshake, in milliseconds: the first start of a cold DeepSeek Harness is slow. */
export const INITIALIZE_TIMEOUT_MS = 60_000;

/** Hosts the child must reach without a proxy: the gateway listens on the loopback interface. */
const LOOPBACK = ["127.0.0.1", "localhost", "::1"];

/**
 * The patch file's name in a node's folder.
 * @param {string} nodeFolder
 * @returns {string}
 */
export function patchPath(nodeFolder) {
  return join(nodeFolder, "patch.cordis.yml");
}

/**
 * The child's environment: the scrubbed parent environment, compile's variables, and the loopback hosts added to
 * NO_PROXY so a proxy the user set does not carry gateway traffic.
 * @param {Record<string, string>} scrubbed
 * @param {Record<string, string>} compiled
 * @returns {Record<string, string>}
 */
export function childEnvironment(scrubbed, compiled) {
  const env = { ...scrubbed, ...compiled };
  for (const name of ["NO_PROXY", "no_proxy"]) {
    const listed = (env[name] ?? "").split(",").map((item) => item.trim()).filter(Boolean);
    env[name] = [...new Set([...listed, ...LOOPBACK])].join(",");
  }
  return env;
}

/**
 * Throw when any secret's value appears in a text, naming where without printing the secret.
 * @param {string} text
 * @param {Record<string, string>} secrets
 * @param {string} where
 */
export function assertNoSecret(text, secrets, where) {
  for (const [provider, key] of Object.entries(secrets ?? {})) {
    if (typeof key === "string" && key.length >= 4 && text.includes(key)) {
      throw new Error(`The key of provider "${provider}" would reach ${where}; the engine keeps keys on the host. This is a bug in the engine.`);
    }
    // An MCP server's secrets (`mcp:<name>`: { env, headers }) reach the runtime only over the bridge.
    if (key !== null && typeof key === "object") {
      for (const [field, values] of Object.entries(key)) {
        for (const [name, value] of Object.entries(values ?? {})) {
          if (typeof value === "string" && value.length >= 4 && text.includes(value)) {
            throw new Error(`The secret ${field}.${name} of "${provider}" would reach ${where}; the engine gives it to the runtime over the bridge only. This is a bug in the engine.`);
          }
        }
      }
    }
  }
}

/**
 * Write the patch and build the SDK client for one node. The client is not started.
 * @param {object} input
 * @param {string} input.vendor
 * @param {string} input.dshHome
 * @param {string} input.nodeFolder
 * @param {object[]} input.rows
 * @param {Record<string, string>} input.env  compile's variables
 * @param {Record<string, string>} input.secrets
 * @returns {Promise<object>}  the HarnessClient
 */
export async function prepareChild({ vendor, dshHome, nodeFolder, rows, env, secrets }) {
  const paths = dshPaths(vendor);
  const [{ HarnessClient }, { scrubbedParentEnv }] = await Promise.all([
    import(pathToFileURL(paths.sdkClient).href),
    import(pathToFileURL(join(vendor, "packages/subprocess/subprocess/lib/index.js")).href),
  ]);
  const patch = patchPath(nodeFolder);
  const text = `${JSON.stringify(rows, null, 2)}\n`;
  assertNoSecret(text, secrets, `the patch file ${patch}`);
  const environment = childEnvironment(scrubbedParentEnv(), env);
  assertNoSecret(JSON.stringify(environment), secrets, "the runtime's environment");
  await mkdir(nodeFolder, { recursive: true });
  await mkdir(dshHome, { recursive: true });
  // JSON is YAML; the file is the node's own and readable by its owner only.
  await writeFile(patch, text, { mode: 0o600 });
  return new HarnessClient({
    dshBin: paths.bin,
    profile: PROFILE,
    patches: [patch],
    dshHome,
    processCwd: nodeFolder,
    env: environment,
    initializeTimeoutMs: INITIALIZE_TIMEOUT_MS,
  });
}
