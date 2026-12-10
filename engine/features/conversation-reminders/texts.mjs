// The conversation-reminders feature's texts and rule: when the agent or the model running a session changed since
// the last step, and the reminder that says so, in Kilo Code's words or LittleWhale's. Plain functions of values.

/**
 * Kilo Code's agent-switch reminder, with `${prior}`, `${current}`, and `${capability}` to fill. From
 * packages/opencode/src/kilocode/session/agent-switch.txt, MIT, commit 7c44bcc.
 */
export const KILO_SWITCH = "<system-reminder>\nThe active agent has changed from ${prior} to ${current}.\nThis supersedes earlier agent-switch reminders. Your instructions and permissions are those of the ${current} agent as given in the current system prompt; earlier turns reflect the previous agent, not your current capabilities.\n${capability}\n</system-reminder>\n";

/** Kilo Code's capability line for an agent that cannot change files. From kilocode/session/mode-reminders.ts, MIT. */
export const KILO_READONLY = "This agent cannot modify files or run mutating commands. If a request needs implementation, suggest switching to an agent that can.";

/** Kilo Code's capability line for an agent that can. From kilocode/session/mode-reminders.ts, MIT. */
export const KILO_WRITABLE = "This agent may modify files and run commands within its configured permissions.";

/** LittleWhale's capability line for an agent that can change files or run commands. */
export const LITTLEWHALE_WRITABLE = "You can change files and run commands.";

/** LittleWhale's capability line for an agent that cannot. */
export const LITTLEWHALE_READONLY = "You cannot change files or run commands; if the user needs that, say so.";

/** The tools that change files or run commands: an agent with one of them is writable. */
export const WRITING_TOOLS = ["write", "edit", "apply_patch", "bash", "pwsh", "run_code"];

/**
 * Whether an agent with these tools can change files or run commands.
 * @param {string[]} tools
 * @returns {boolean}
 */
export function isWritable(tools) {
  return tools.some((tool) => WRITING_TOOLS.includes(tool));
}

/**
 * Who answers a session: the agent's preset and name, the model's route (`provider/model`, the runtime's names), and
 * the model's id as the definition names it.
 * @typedef {{ preset: string, name: string, route: string, model: string }} Speaker
 */

/**
 * Whether a reminder is due: a speaker was recorded before and the agent or the model differs now.
 * @param {Speaker | null} last
 * @param {Speaker} now
 * @returns {boolean}
 */
export function switched(last, now) {
  return last !== null && (last.preset !== now.preset || last.route !== now.route);
}

/**
 * How a speaker is named in a reminder: the agent's name, with the model when the model is what changed or both did.
 * @param {Speaker} speaker
 * @param {Speaker} other
 * @returns {string}
 */
function label(speaker, other) {
  return speaker.route !== other.route ? `${speaker.name} (${speaker.model})` : speaker.name;
}

/**
 * The reminder for a switch, in the style's words: Kilo Code's for every style but LittleWhale's.
 * @param {{ style: string, last: Speaker, now: Speaker, writable: boolean }} input
 * @returns {string}  without leading blank lines
 */
export function reminderText({ style, last, now, writable }) {
  const prior = label(last, now);
  const current = label(now, last);
  if (style === "littlewhale") {
    return `<system-reminder>\nYou are now ${current}. Earlier replies came from ${prior}; they show its work, not what you can do. ${writable ? LITTLEWHALE_WRITABLE : LITTLEWHALE_READONLY}\n</system-reminder>`;
  }
  return KILO_SWITCH.replaceAll("${prior}", () => prior)
    .replaceAll("${current}", () => current)
    .replaceAll("${capability}", () => (writable ? KILO_WRITABLE : KILO_READONLY))
    .trimEnd();
}
