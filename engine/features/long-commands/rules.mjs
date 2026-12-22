// The long-commands feature's rules: how long a call waits for a command before the agent is told how it goes, and
// the texts the agent reads then. Plain functions of values: they read no clock, start nothing, and stop nothing;
// plugin.mjs applies them. The tool families that mount the shell and the job tools ask `longCommandsOn` here.

const SECOND = 1000;

/**
 * The least a wait lasts, in seconds, and the least between two looks at a command that prints nothing in between.
 * Each look is a model call that reads the whole context again, which takes a local model some seconds, so a shorter
 * wait would spend more on looking than on waiting. It delays nothing: a wait ends as soon as its command does.
 */
export const SHORTEST_WAIT_SECONDS = 10;

/** How long the engine waits for a command it told to stop: longer than the 3 seconds after which it is killed. */
export const STOP_WAIT_MS = 10_000;

/** The tools that run a command, and the tool that waits for one: the calls whose length is a wait of this feature's. */
export const SHELL_TOOLS = ["bash", "pwsh"];
export const WAIT_TOOL = "job_output";
export const STOP_TOOL = "job_kill";

/**
 * Whether a harness gives the turn back while a command runs.
 * @param {Record<string, Record<string, unknown>> | undefined} options  every feature's options
 * @returns {boolean}
 */
export const longCommandsOn = (options) => options?.["long-commands"]?.longCommands === true;

/** The tools whose calls end by themselves at the end of a wait, so that no other limit has to stop them. */
export const waitingTools = (options) => (longCommandsOn(options) ? [...SHELL_TOOLS, WAIT_TOOL] : []);

/**
 * How long a call waits, in milliseconds: what it asks for, or the harness's wait when it says nothing, between the
 * shortest wait and the longest. A value that is no positive number is left to the tool, which refuses it.
 * @param {unknown} asked  milliseconds, or undefined
 * @param {{ waitMs: number, longestMs: number, shortestMs: number }} limits
 * @returns {unknown}
 */
export function waitOf(asked, { waitMs, longestMs, shortestMs }) {
  if (asked === undefined || asked === null) return Math.min(waitMs, longestMs);
  if (!Number.isFinite(asked) || asked <= 0) return asked;
  return Math.min(Math.max(asked, shortestMs), longestMs);
}

/**
 * The arguments a call runs with, or null when they stay as they are: a command, and a wait for one, get their wait;
 * a look without waiting that comes right after another waits until the shortest time between them has passed.
 * @param {{ tool: string, args: Record<string, unknown>, sinceLook: number | null, limits: { waitMs: number, longestMs: number, shortestMs: number } }} input
 *   `sinceLook`: milliseconds since the agent last looked at this command, null when it did not
 * @returns {Record<string, unknown> | null}
 */
export function argumentsOf({ tool, args, sinceLook, limits }) {
  if (SHELL_TOOLS.includes(tool)) return args.run_in_background === true ? null : { ...args, timeoutMs: waitOf(args.timeoutMs, limits) };
  if (tool !== WAIT_TOOL) return null;
  if (args.wait === true) return { ...args, timeout_ms: waitOf(args.timeout_ms, limits) };
  if (sinceLook === null || sinceLook >= limits.shortestMs) return null;
  return { ...args, wait: true, timeout_ms: Math.max(1, limits.shortestMs - sinceLook) };
}

const plural = (count, unit) => `${count} ${unit}${count === 1 ? "" : "s"}`;

/**
 * A time as an agent reads it: seconds under a minute, else whole minutes, with the hours.
 * @param {number} ms
 * @returns {string}
 */
export function timeText(ms) {
  const seconds = Math.max(0, Math.floor(ms / SECOND));
  if (seconds < 60) return plural(seconds, "second");
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return plural(minutes, "minute");
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return `${plural(hours, "hour")}${rest ? ` ${plural(rest, "minute")}` : ""}`;
}

/** What a look found: nothing printed since the start, nothing since the last look, or the text above. */
const FOUND = {
  nothing: "No output yet.",
  nothingNew: "No new output since you last looked.",
  first: "What it printed so far is above.",
  more: "What it printed since you last looked is above.",
};

/**
 * Added to the result of a command, or of a look at one, that is still running: how long it has run in all, what it
 * printed, and the calls that wait for it, read it, and stop it.
 * @param {{ id: string, elapsedMs: number, printed: boolean, news: boolean, first: boolean, cappedAtMs: number | null }} input
 *   `printed`: whether it ever printed; `news`: whether this result carries output; `cappedAtMs`: the longest wait,
 *   when the call asked for more
 * @returns {string}
 */
export function lookText({ id, elapsedMs, printed, news, first, cappedAtMs }) {
  const found = !printed ? FOUND.nothing : !news ? FOUND.nothingNew : first ? FOUND.first : FOUND.more;
  const job = (more = "") => `{"job_id": "${id}"${more}}`;
  return [
    `\n\nThe command is still running, after ${timeText(elapsedMs)}. ${found}`,
    ...(cappedAtMs === null ? [] : [`You asked to wait longer: one wait lasts ${timeText(cappedAtMs)} at most.`]),
    `- To wait for it: ${WAIT_TOOL} ${job(', "wait": true')}`,
    `- To read what it prints without waiting: ${WAIT_TOOL} ${job()}`,
    `- To stop it: ${STOP_TOOL} ${job()}`,
  ].join("\n");
}

/** Added to the result of the agent's own stop, once the command has ended. */
export const stoppedText = (elapsedMs) => `\n\nThe command is stopped, after ${timeText(elapsedMs)}.`;

/** The first line of a command, short enough for a sentence. */
function commandText(label) {
  const [line, ...rest] = label.trim().split("\n");
  return line.length > 200 || rest.length ? `${line.slice(0, 200)}…` : line;
}

const listed = (commands) => commands.map(({ id, label, elapsedMs }) => `- ${id ? `${id}, ` : ""}after ${timeText(elapsedMs)}: ${commandText(label)}`).join("\n");

/**
 * Sent to an agent that answered with commands still running, which the engine has stopped.
 * @param {{ label: string, elapsedMs: number }[]} commands
 * @returns {string}
 */
export function endedText(commands) {
  const one = commands.length === 1;
  return `You answered while ${one ? "a command" : "commands"} you started ${one ? "was" : "were"} still running, so ${one ? "it was" : "they were"} stopped:\n${listed(commands)}\nIf your work needs ${one ? "it" : "them"}, run ${one ? "it" : "them"} again and wait for the end. Then give your whole answer again.`;
}

/**
 * The refusal of one more command while as many as the harness allows are left running.
 * @param {{ id: string, label: string, elapsedMs: number }[]} commands
 * @returns {string}
 */
export const tooManyText = (commands) => `This command did not run: ${plural(commands.length, "command")} you started ${commands.length === 1 ? "is" : "are"} still running, and that is the most at once.\n${listed(commands)}\nWait for one with ${WAIT_TOOL}, or stop one with ${STOP_TOOL}, then run this again.`;

/** The refusal of `run_in_background` from an agent that is not offered it. */
export const NO_BACKGROUND = "This command did not run: there is no run_in_background here. Run it without that argument: if it takes long you get the turn back while it keeps running.";

/**
 * What the arguments that set a wait mean here, in place of the library's texts, which speak of a time-out.
 * @param {{ waitMs: number, longestMs: number }} limits
 * @returns {import("../tool-texts/rules.mjs").ToolTextRule[]}
 */
export function waitTexts({ waitMs, longestMs }) {
  const range = `Default ${Math.min(waitMs, longestMs)}, at most ${longestMs}.`;
  return [
    ...SHELL_TOOLS.map((tool) => ({ tool, parameter: "timeoutMs", text: `Milliseconds to wait before you are told how the command is going. The command is not stopped then: it keeps running, and you decide. ${range}` })),
    { tool: WAIT_TOOL, parameter: "timeout_ms", text: `With wait: true, milliseconds to wait before you are told how it is going. ${range}` },
  ];
}
