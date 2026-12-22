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

/** How long a stop the agent asked for is waited for: longer than the 3 seconds after which it is killed. */
export const STOP_WAIT_MS = 10_000;

/** The tools that run a command, and the tool that waits for one: the calls whose length is a wait of this feature's. */
export const SHELL_TOOLS = ["bash", "pwsh"];
export const WAIT_TOOL = "job_output";
export const STOP_TOOL = "job_kill";
export const BACKGROUND_TOOL = "job_background";

/**
 * After this many answers held in a row over a command the agent leaves unattended, with no tool call between them,
 * the command is sent to the background for it, so that a model that can only answer does not go round for ever. It
 * is the smart-planner feature's own start for the same shape (`answersWithoutWork`).
 */
export const ANSWERS_HELD = 3;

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

const job = (id, more = "") => `{"job_id": "${id}"${more}}`;
/** The calls an agent may make about a command, each with what it is for. */
const WAY = {
  wait: (id) => `- To wait for it: ${WAIT_TOOL} ${job(id, ', "wait": true')}`,
  read: (id) => `- To read what it prints without waiting: ${WAIT_TOOL} ${job(id)}`,
  stop: (id) => `- To stop it: ${STOP_TOOL} ${job(id)}`,
  background: (id) => `- To let it run while you do other things: ${BACKGROUND_TOOL} ${job(id)}`,
};

/**
 * Added to the result of a command, or of a look at one, that is still running: how long it has run in all, what it
 * printed, and the calls the agent may make about it.
 * @param {{ id: string, elapsedMs: number, printed: boolean, news: boolean, first: boolean, background: boolean, cappedAtMs: number | null }} input
 *   `printed`: whether it ever printed; `news`: whether this result carries output; `background`: whether it is in the
 *   background already; `cappedAtMs`: the longest wait, when the call asked for more
 * @returns {string}
 */
export function lookText({ id, elapsedMs, printed, news, first, background, cappedAtMs }) {
  const found = !printed ? FOUND.nothing : !news ? FOUND.nothingNew : first ? FOUND.first : FOUND.more;
  return [
    `\n\nThe command is still running, after ${timeText(elapsedMs)}. ${found}`,
    ...(cappedAtMs === null ? [] : [`You asked to wait longer: one wait lasts ${timeText(cappedAtMs)} at most.`]),
    WAY.wait(id),
    WAY.read(id),
    WAY.stop(id),
    ...(background ? [] : [WAY.background(id)]),
  ].join("\n");
}

/** Added to the result of the agent's own stop, once the command has ended. */
export const stoppedText = (elapsedMs) => `\n\nThe command is stopped, after ${timeText(elapsedMs)}.`;

/** The first line of a command, short enough for a sentence. */
function commandText(label) {
  const [line, ...rest] = label.trim().split("\n");
  return line.length > 200 || rest.length ? `${line.slice(0, 200)}…` : line;
}

/** @typedef {{ id: string, label: string, elapsedMs: number }} Running  a command that is still running */

/** @param {Running} command */
const attendedLine = ({ label, elapsedMs }) => `your command \`${commandText(label)}\` is still running, after ${timeText(elapsedMs)}.`;
const waysOut = ({ id }) => [WAY.wait(id), WAY.stop(id), WAY.background(id)].join("\n");

/** The refusal of a second command while one the agent has not sent to the background runs. @param {Running} command */
export const secondCommandText = (command) => `This command did not run: ${attendedLine(command)}\n${waysOut(command)}`;

/** Sent to an agent that answers while a command it has not sent to the background runs. @param {Running} command */
export const heldText = (command) => `Your answer was not delivered: ${attendedLine(command)}\n${waysOut(command)}\nThen give your whole answer again.`;

/**
 * The note an agent gets once when it answers with commands in the background.
 * @param {Running[]} commands
 * @returns {string}
 */
export function reminderText(commands) {
  const one = commands.length === 1;
  return [
    `Before your answer goes out: ${one ? "a command" : "commands"} you sent to the background ${one ? "is" : "are"} still running.`,
    ...commands.map(({ id, label, elapsedMs }) => `\`${commandText(label)}\`, after ${timeText(elapsedMs)}:\n${WAY.wait(id)}\n${WAY.stop(id)}`),
    `If ${one ? "it is" : "they are"} meant to go on, give your whole answer again: ${one ? "it stays" : "they stay"} running.`,
  ].join("\n");
}

const listed = (commands) => commands.map(({ id, label, elapsedMs }) => `- ${id}, after ${timeText(elapsedMs)}: \`${commandText(label)}\``).join("\n");

/** What a command started in the background, or sent there, tells its agent. */
const backgroundWays = (id) => `You can run other commands meanwhile.\n${WAY.wait(id)}\n${WAY.read(id)}\n${WAY.stop(id)}`;
export const startedText = (id) => `\n\nThe command runs in the background until it ends or is stopped, also after your answer. ${backgroundWays(id)}`;
export const sentText = ({ id, elapsedMs }) => `The command is in the background now, after ${timeText(elapsedMs)}, and runs until it ends or is stopped, also after your answer. ${backgroundWays(id)}`;

/** The answer to a call that sends to the background a command that is not running. */
export const notRunningText = (id) => `The command ${id} is not running any more. Read what it printed: ${WAIT_TOOL} ${job(id)}`;
/** The answer to a call that names no command of the run. @param {Running[]} commands  the agent's, still running */
export const unknownText = (id, commands) => `There is no command ${id}.${commands.length ? ` Yours that are still running:\n${listed(commands)}` : " None of yours is running."}`;

/**
 * The refusal of one more command in the background when as many as the harness allows run there.
 * @param {Running[]} commands
 * @returns {string}
 */
export const tooManyText = (commands) => `Not in the background: ${plural(commands.length, "command")} of yours ${commands.length === 1 ? "runs" : "run"} there, and that is the most at once.\n${listed(commands)}\nWait for one with ${WAIT_TOOL}, or stop one with ${STOP_TOOL}, then try again.`;

/**
 * Added to a subagent's answer for the agent that launched it, when it left commands running.
 * @param {string} name  the subagent
 * @param {Running[]} commands
 * @param {boolean} shell  whether the reader has the tools that follow a command
 * @returns {string}
 */
export function leftRunningText(name, commands, shell) {
  const [{ id }] = commands;
  const which = commands.length === 1 ? "" : ", or the id of another";
  return `${name} left ${commands.length === 1 ? "a command" : "commands"} running, until ${commands.length === 1 ? "it ends or is" : "they end or are"} stopped:\n${listed(commands)}\n${shell ? "Read" : "To have it read or stopped, give its id to an agent you launch that runs commands: it reads"} what it prints with ${WAIT_TOOL} ${job(id)}${which}, and ${shell ? "stop" : "stops"} it with ${STOP_TOOL} ${job(id)}.`;
}

/** Added to the lead's final answer for the user, when commands of the run go on. @param {Running[]} commands */
export function userText(commands) {
  const one = commands.length === 1;
  return `Still running:\n${commands.map(({ label, elapsedMs }) => `- \`${commandText(label)}\`, for ${timeText(elapsedMs)}`).join("\n")}\n${one ? "It goes on until it ends" : "They go on until they end"} or you stop the run. Ask to see what ${one ? "it prints" : "they print"} or to have ${one ? "it" : "one"} stopped.`;
}

/**
 * What the arguments of a command and of a wait mean here, in place of the library's texts, which speak of a time-out.
 * @param {{ waitMs: number, longestMs: number }} limits
 * @returns {import("../tool-texts/rules.mjs").ToolTextRule[]}
 */
export function waitTexts({ waitMs, longestMs }) {
  const range = `Default ${Math.min(waitMs, longestMs)}, at most ${longestMs}.`;
  return [
    ...SHELL_TOOLS.flatMap((tool) => [
      { tool, parameter: "timeoutMs", text: `Milliseconds to wait before you are told how the command is going. The command is not stopped then: it keeps running, and you decide. ${range}` },
      { tool, parameter: "run_in_background", text: "Start it in the background: you get the turn back at once and can run other commands while it goes on, also after your answer." },
    ]),
    { tool: WAIT_TOOL, parameter: "timeout_ms", text: `With wait: true, milliseconds to wait before you are told how it is going. ${range}` },
  ];
}
