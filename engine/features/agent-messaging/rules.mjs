// The agent-messaging rules, as plain functions: who may stop whom, how list_agents describes the node's
// instances, and the texts the messaging tools send. plugin.mjs applies them. `canStop` is ported from
// web/swarm-harness.mjs; the steer notice is Kilo Code's (packages/opencode/src/kilocode/steering.ts `PREFIX`,
// commit 7c44bcc, MIT).

/** Kilo Code's prefix of the notice a parent receives when the user steers its subagent. */
export const STEER_PREFIX = "The user steered this subagent directly:\n\n";

/** wait_agent's timeout bounds and default, in milliseconds, as DeepSeek Harness's wait_agent takes them. */
export const WAIT_MIN_MS = 10_000;
export const WAIT_MAX_MS = 3_600_000;
export const WAIT_DEFAULT_MS = 30_000;

/** The longest answer list_agents and wait_agent quote, in characters. */
export const ANSWER_CHARS = 2000;

/**
 * Whether one instance may stop another: never itself or a root agent (one its swarm started); always one it
 * launched; another's subagent only when its swarm lets agents stop others. Ported from web/swarm-harness.mjs.
 * @param {{ name: string }} caller
 * @param {{ name: string, launchedBy: string | null }} target
 * @param {{ stopOthers: boolean }} swarm  the caller's swarm's subagent settings
 * @returns {boolean}
 */
export function canStop(caller, target, swarm) {
  if (target.name === caller.name || target.launchedBy === null) return false;
  if (target.launchedBy === caller.name) return true;
  return swarm.stopOthers === true;
}

/**
 * Sent when interrupt_agent names an agent the caller may not stop.
 * @param {string} name
 * @param {boolean} root  whether the target is a root agent
 * @returns {string}
 */
export function cannotStopText(name, root) {
  if (root) return `${name} started with its swarm; no agent may stop it.`;
  return `This swarm does not let you stop ${name}: you may stop only the subagents you launched.`;
}

/**
 * Sent when a messaging tool names no instance of the node.
 * @param {string} name
 * @returns {string}
 */
export function unknownAgentText(name) {
  return `No agent is named ${name}. Call list_agents for the names of the agents you can reach.`;
}

/** Sent when send_message names the caller. */
export const SELF_MESSAGE_TEXT = "You cannot send a message to yourself.";

/**
 * Sent when the target of send_message has ended and cannot receive messages.
 * @param {string} name
 * @returns {string}
 */
export function goneText(name) {
  return `${name} has ended and no longer receives messages.`;
}

/**
 * The confirmation of a delivered message.
 * @param {string} name
 * @param {"running" | "idle"} status  the target's status when the message arrived
 * @returns {string}
 */
export function deliveredText(name, status) {
  return status === "running" ? `Delivered to ${name}; it reads the message at its next step.` : `Delivered to ${name}; it starts working on the message now.`;
}

/**
 * The message a target receives, as DeepSeek Harness's createAgentMessage words it (subagent/continuation-messages.ts).
 * @param {string} sender
 * @returns {string}
 */
export function messageHeader(sender) {
  return `Agent ${sender} sent a message: `;
}

/**
 * The notice a parent receives when the user steers one of its subagents: Kilo Code's prefix after the
 * subagent's name, then the message.
 * @param {string} childName
 * @param {string} text
 * @returns {string}
 */
export function steerNotice(childName, text) {
  return `${childName}: ${STEER_PREFIX}${text}`;
}

/**
 * Clamp wait_agent's timeout into its bounds; a missing timeout is the default.
 * @param {number | undefined} timeout
 * @returns {number}
 */
export function waitTimeout(timeout) {
  if (typeof timeout !== "number" || !Number.isFinite(timeout)) return WAIT_DEFAULT_MS;
  return Math.min(WAIT_MAX_MS, Math.max(WAIT_MIN_MS, Math.round(timeout)));
}

/**
 * Cut a long answer to ANSWER_CHARS, saying how much was left out.
 * @param {string} text
 * @returns {string}
 */
export function clip(text) {
  if (text.length <= ANSWER_CHARS) return text;
  return `${text.slice(0, ANSWER_CHARS)}\n[… ${text.length - ANSWER_CHARS} more characters]`;
}

/**
 * One instance as list_agents and wait_agent describe it, one block of lines.
 * @param {{ name: string, agentName: string, status: string, launchedBy: string | null, label: string | null, answer?: string, self?: boolean }} entry
 * @returns {string}
 */
export function describeInstance({ name, agentName, status, launchedBy, label, answer, self }) {
  const lines = [`${name}${self ? " (you)" : ""}: ${agentName}, ${status}${launchedBy ? `, launched by ${launchedBy}` : ", started with its swarm"}`];
  if (label) lines.push(`  task: ${label}`);
  if (answer) lines.push(`  last answer: ${clip(answer).replaceAll("\n", "\n  ")}`);
  return lines.join("\n");
}

/**
 * list_agents' result: every instance of the node, in the order they started.
 * @param {Parameters<typeof describeInstance>[0][]} entries
 * @returns {string}
 */
export function agentListText(entries) {
  if (!entries.length) return "No agents are running.";
  return entries.map(describeInstance).join("\n");
}
