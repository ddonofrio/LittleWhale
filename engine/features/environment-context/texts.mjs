// The texts the environment-context feature tells a model about where it works, in each project's words: the
// runtime context of DeepSeek Harness (the file policy and the approval policy), LittleWhale's short version of it,
// Kilo Code's `<env>` block and its project references, and Kilo Code's per-message `<environment_details>`. Plain
// functions of values; the plugin decides where each goes.
import { isAbsolute, resolve } from "node:path";
import { isInside } from "../environment/rule.mjs";

/** The values of `environmentBlock`. */
export const BLOCKS = ["off", "system-env", "runtime-context"];

/**
 * LittleWhale's runtime context about the environment folder: it names the folder and says it is the only place to
 * read and write.
 * @param {string} folder
 * @returns {string}
 */
export function littlewhaleFolderText(folder) {
  return `Environment folder: ${JSON.stringify(folder)}. Read and write files only inside it.`;
}

/** LittleWhale's runtime context when some calls ask the user, who answers. */
export const LITTLEWHALE_APPROVAL_ASK = "Some actions need the user's approval before they run; the user is asked.";

/** LittleWhale's runtime context when nobody answers approvals: what needs approval is refused. */
export const LITTLEWHALE_APPROVAL_NONE = "No one can approve actions in this session: an action that needs approval is refused, so do not try it another way.";

/** LittleWhale's runtime context when no call of the agent waits for anyone. */
export const LITTLEWHALE_NOTHING_ASKS = "Your actions wait for nobody's approval: each one runs, or is refused with the reason.";

/** A subagent's runtime context when the agents decide their approvals: the one that launched it does. */
export const LITTLEWHALE_APPROVAL_PARENT = "Some actions need approval before they run; the agent that launched you allows or refuses them.";

/** What an agent is told about approvals, by who answers them (approvals.mjs, `approverOf`). */
export const APPROVAL_TEXTS = { user: LITTLEWHALE_APPROVAL_ASK, parent: LITTLEWHALE_APPROVAL_PARENT, nobody: LITTLEWHALE_APPROVAL_NONE, "nothing-asks": LITTLEWHALE_NOTHING_ASKS };

/** This computer's own names, which a confined command cannot reach even when the harness lists them. */
const OWN_NAMES = ["localhost", "127.0.0.1", "::1"];

/**
 * LittleWhale's runtime context about an agent's commands, when the operating system confines them: where they write,
 * where their temporary files go, and what they reach on the network when that is not everything. Empty for an agent
 * without a shell, and for commands nothing confines.
 * @param {{ shell: boolean, browser: boolean, backend: string | null, network: string, hosts: string[] }} input  browser:
 *   the agent has browser_navigate; backend: what confines its commands, or null; network, hosts: network-egress's
 *   `shellNetwork` and `allowedHosts`
 * @returns {string}
 */
export function commandsText({ shell, browser, backend, network, hosts }) {
  if (!shell || !backend) return "";
  // Only Seatbelt closes this computer's own addresses: under bubblewrap a command reaches them past the proxy.
  const closed = backend === "macos-seatbelt";
  const listed = hosts.filter((host) => !closed || !OWN_NAMES.includes(host));
  const reach = {
    "public-only": closed ? "They reach the internet, but no address of this computer (localhost, 127.0.0.1) or its network." : "",
    allowlist: listed.length ? `On the network they reach only ${listed.join(", ")}.` : "They have no network.",
    deny: "They have no network.",
  }[network] ?? "";
  return [
    "Your commands run in a sandbox: they write only inside the environment folder, and their temporary files go in $TMPDIR, not /tmp.",
    reach,
    reach && closed && browser && network !== "deny" ? "The project's own server opens with browser_navigate." : "",
  ].filter(Boolean).join(" ");
}

/**
 * DeepSeek Harness's file policy context for the workspace-write sandbox the engine runs. From
 * packages/sandbox/sandbox-policy/src/index.ts (`workspace-write`), MIT.
 * @param {string} folder
 * @returns {string}
 */
export function dshSandboxText(folder) {
  return `Current DSH file policy: workspace-write. Any available operation enforced by the DSH file sandbox may modify files under the session workspace: ${JSON.stringify(folder)}. Some platform temporary areas may also be writable.`;
}

/** DeepSeek Harness's approval context under the `ask` policy. From packages/interaction/user-approval/src/index.ts, MIT. */
export const DSH_APPROVAL_ASK = "Approval prompts are enabled in this session: operations that require approval may ask through the configured answerers; without an available answerer, the request fails closed.";

/**
 * DeepSeek Harness's approval context under the `never` policy, which is what holds when the client answers no
 * approvals. From packages/interaction/user-approval/src/index.ts (`NEVER_SENTENCE`), MIT.
 */
export const DSH_APPROVAL_NONE = "Approval prompts are disabled in this session: actions that require approval are rejected automatically — do not request sandbox escalation (do not set `sandbox_permissions`).";

/**
 * The runtime contexts of an agent, by name and DeepSeek Harness context order: the file policy, what its commands
 * reach, and the approvals, in DeepSeek Harness's words for the `deepseek` style (which says nothing of the commands)
 * and in LittleWhale's for the others.
 * @param {{ style: string, folder: string, approver: keyof typeof APPROVAL_TEXTS, approvals: boolean, commands: Parameters<typeof commandsText>[0] }} input
 *   approvals: whether somebody answers approvals, which is all DeepSeek Harness's words tell
 * @returns {{ name: string, order: number, text: string }[]}  an empty text is not sent
 */
export function runtimeContexts({ style, folder, approver, approvals, commands }) {
  if (style === "deepseek") {
    return [
      { name: "littlewhale:sandbox-policy", order: 110, text: dshSandboxText(folder) },
      { name: "littlewhale:approval-policy", order: 115, text: approvals && approver !== "nobody" ? DSH_APPROVAL_ASK : DSH_APPROVAL_NONE },
    ];
  }
  return [
    { name: "littlewhale:environment-folder", order: 110, text: littlewhaleFolderText(folder) },
    { name: "littlewhale:commands", order: 112, text: commandsText(commands) },
    { name: "littlewhale:approval-policy", order: 115, text: APPROVAL_TEXTS[approver] },
  ];
}

/**
 * Kilo Code's environment block for the system prompt, with LittleWhale's line naming the environment folder as the
 * only place to read and write. Kilo's project and global configuration lines are left out: there is no Kilo
 * configuration in an environment. The date line is the date-time feature's to add. From
 * packages/opencode/src/kilocode/system-prompt.ts (`environment`), MIT, commit 7c44bcc.
 * @param {{ model: string, providerId: string, folder: string, git: boolean, platform: string }} input
 * @returns {string}
 */
export function kiloEnvironmentText({ model, providerId, folder, git, platform }) {
  return [
    `You are powered by the model named ${model}. The exact model ID is ${providerId}/${model}`,
    "Here is some useful information about the environment you are running in:",
    "<env>",
    `  Environment folder (the only place to read and write files): ${folder}`,
    `  Is directory a git repo: ${git ? "yes" : "no"}`,
    `  Platform: ${platform}`,
    "</env>",
  ].join("\n");
}

/**
 * The reference folders, as Kilo Code lists them (sorted by name, only those with a description) for the `kilo`
 * style, and as a plain list for the others. From packages/opencode/src/session/system.ts, MIT. Empty when none.
 * @param {{ name: string, path: string, description: string }[]} references  paths resolved
 * @param {string} style
 * @returns {string}
 */
export function referencesText(references, style) {
  if (style === "kilo") {
    const described = references.filter((reference) => reference.description).toSorted((a, b) => a.name.localeCompare(b.name));
    if (!described.length) return "";
    return [
      "Project references provide additional directories that can be accessed when relevant.",
      "<available_references>",
      ...described.flatMap((reference) => ["  <reference>", `    <name>${reference.name}</name>`, `    <path>${reference.path}</path>`, `    <description>${reference.description}</description>`, "  </reference>"]),
      "</available_references>",
    ].join("\n");
  }
  if (!references.length) return "";
  return ["Reference folders, to read when they help:", ...references.map((reference) => `- ${reference.name}: ${reference.path}${reference.description ? `. ${reference.description}` : ""}`)].join("\n");
}

/**
 * The references with their paths resolved against the environment folder, each checked to be inside it.
 * @param {{ name: string, path: string, description: string }[]} references
 * @param {string} folder
 * @returns {{ name: string, path: string, description: string }[]}
 * @throws {Error}  naming the first reference outside the folder
 */
export function resolveReferences(references, folder) {
  return (references ?? []).map((reference) => {
    const path = isAbsolute(reference.path) ? resolve(reference.path) : resolve(folder, reference.path);
    if (!isInside(folder, path)) {
      throw new Error(`The reference "${reference.name}" points to ${path}, outside the environment folder ${folder}. Give it a folder inside the environment.`);
    }
    return { name: reference.name, path, description: reference.description ?? "" };
  });
}

/**
 * Kilo Code's per-message details, appended to a user message, with its two leading blank lines. From
 * packages/opencode/src/kilocode/editor-context.ts (`environmentDetails`), MIT; the editor's files are left out.
 * @param {{ now: number, directory: string, root: string }} input
 * @returns {string}
 */
export function environmentDetails({ now, directory, root }) {
  const time = new Date(now).toISOString().replace(/\.\d+Z$/, "Z");
  return ["", "", "<environment_details>", `Message time: ${time}`, `Working directory: ${directory}`, `Workspace root folder: ${root}`, "</environment_details>"].join("\n");
}
