// The repeated-calls rules: what counts as the same call again, and what to do about it. A call is its tool name
// plus its arguments with every object's keys sorted. `consecutive` counts a run of identical calls (a user message
// starts it over); `earlier-success` counts calls whose identical twin already succeeded in this turn, where new
// work in the environment makes earlier results of workspace tools stale. At the thresholds, `remind` lets the
// call run and adds a reminder, `ask` asks the user, and `skip` answers with a notice instead of running it. Apart
// from those, and whatever `repeatDetection` is, an identical call whose last `takeAwayAt - 1` executions in a row
// failed and that is made again is denied, and its tool is taken from the agent until a call of another tool is
// executed, or for the rest of the turn: every call of the tool is denied meanwhile. Only executions count: a call
// refused before it ran (by any rule, this one included) belongs to the rule that refused it, and neither adds to the
// count nor starts it over. The state is a plain object per agent that these functions read and change; plugin.mjs keeps one per agent and
// applies the decisions through the tool pipeline's hooks.
//
// Ported texts and algorithms:
// - DeepSeek Harness (MIT), packages/guard/repeat-tool-reminder/src/index.ts: canonical arguments, wildcard
//   patterns, the gentle and the detailed reminder, the preview of arguments, the consecutive chain.
// - Unsloth Studio (AGPL-3.0), commit 2453070ae4802f4e14ecffd10e593c613a1f70f8,
//   studio/backend/core/inference/tool_loop_controller.py: `_noop_result("duplicate")`, the successful keys, the
//   workspace staleness of `record_result`, the one rerun of a safe tool whose result was dropped, and
//   `duplicate_noop_limit`; studio/backend/core/inference/llama_cpp.py: identical calls in one batch collapsed.
// - Kilo Code (MIT), commit 7c44bcc13dec1b7e04470da33e66284eaa30c6f9, packages/opencode/src/session/processor.ts
//   (the doom-loop ask on three identical calls) and src/cli/cmd/run/permission.shared.ts (its wording).

/** The values of `repeatDetection`. */
export const DETECTIONS = ["off", "consecutive", "earlier-success"];

/** The values of `repeatAction`. */
export const ACTIONS = ["remind", "ask", "skip"];

/** The values of `repeatTakeAwayFor`: how long a tool taken after failing calls stays taken. */
export const TAKE_AWAY_SPANS = ["until-another-tool", "rest-of-turn"];

/** The longest canonical arguments the detailed reminder quotes (DeepSeek Harness's `argumentsPreviewChars` default). */
export const ARGUMENTS_PREVIEW_CHARS = 500;

/**
 * Tools whose result depends on the environment's files: after a call that does new work, their earlier results are
 * stale and an identical call runs again. Unsloth's `_WORKSPACE_TOOLS` (python, terminal, edit_file, view_image),
 * as LittleWhale names them, with the file readers added so that a file read again after an edit is read again, and
 * the worktree tools, which change the folder the others work in. Tools of MCP servers (`mcp__…`) follow the same rule.
 */
export const WORKSPACE_TOOLS = new Set(["bash", "pwsh", "python", "edit", "write", "apply_patch", "read", "read_image", "glob", "grep", "enter_worktree", "exit_worktree"]);

/** Workspace tools that only read, so calling them is never new work (Unsloth's `reads_only`, with the file readers). */
export const READS_ONLY = new Set(["read", "read_image", "glob", "grep"]);

/** Tools that may run once more when their earlier result was dropped from the prompt (Unsloth's `_BUILT_IN_SAFE_RERUNS`: web_search, read_skill). */
export const SAFE_RERUNS = new Set(["web_search", "skill"]);

/** The prefix of the tools of MCP servers. */
const MCP_PREFIX = "mcp__";

/**
 * Sent after the call at the first threshold, under `remind`: DeepSeek Harness's GENTLE_REMINDER.
 */
export const GENTLE_REMINDER =
  "You are repeating the exact same tool call with identical arguments. Carefully analyze the previous result before calling again: if the task is not complete, try a different approach or different arguments instead of repeating the call.";

/**
 * Sent after the call at a later threshold, under `remind`: DeepSeek Harness's detailedReminder.
 * @param {string} tool
 * @param {number} count
 * @param {string} args  the canonical arguments, previewed
 * @returns {string}
 */
export function detailedReminder(tool, count, args) {
  return (
    "Repeated tool call detected:\n" +
    `- tool: ${tool}\n` +
    `- consecutive_calls: ${count}\n` +
    `- arguments: ${args}\n` +
    "The repeated calls are not making progress. Do not call this tool with these exact arguments again. Inspect the latest result and choose a different action, different arguments, or finish the task if enough evidence has been gathered."
  );
}

/**
 * The result of a call skipped under `skip`: Unsloth's duplicate no-op. `final` ends it by asking for the final
 * answer; `resultShown` false says the earlier result was dropped from the prompt.
 * @param {string} tool
 * @param {{ final?: boolean, resultShown?: boolean }} [options]
 * @returns {string}
 */
export function duplicateNotice(tool, { final = false, resultShown = true } = {}) {
  const followUp = final
    ? "Provide the final answer now without calling more tools."
    : "Answer from the results you have; call a different tool only if it would return information you do not have yet.";
  const resultNote = resultShown ? "so its result above still holds. Do not repeat the same tool call." : "but its result was dropped to save space; do not guess it.";
  return `One earlier request to call tool '${tool}' in this batch was not executed because an identical call had already completed successfully and nothing has changed since, ${resultNote} ${followUp}`;
}

/**
 * The result of a call denied because its tool is taken away, the call that took it included: the tool, why it was
 * taken, until when, and what to do now.
 * @param {string} tool
 * @param {number} count  the identical calls in a row that took it, the denied one included
 * @param {"until-another-tool" | "rest-of-turn"} span
 * @returns {string}
 */
export function takenNotice(tool, count, span) {
  const failures = count - 1 === 1 ? "once" : `${count - 1} times in a row`;
  const until = span === "rest-of-turn" ? "for the rest of this turn" : "until you use another tool";
  return `Tool '${tool}' is taken away: the same call of it failed ${failures} and was made again. This call was not run, and '${tool}' is not available ${until}. Use another tool, or answer with what you have.`;
}

/**
 * Shown to the person asked whether a repeated call may run, under `ask`: Kilo Code's doom-loop question
 * ("Continue after repeated failures"), with the tool and the input it asks about.
 * @param {string} tool
 * @param {number} count
 * @param {string} args  the canonical arguments, previewed
 * @returns {string}
 */
export function askText(tool, count, args) {
  return `Continue after repeated failures: ${tool} was called ${count} times in a row with the same input ${args}. This keeps the session running despite repeated failures.`;
}

/**
 * Deep key-sort of a JSON value, so that arguments differing only in key order are the same (DeepSeek Harness's sortJsonValue).
 * @param {unknown} value
 * @returns {unknown}
 */
export function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value !== null && typeof value === "object") {
    const sorted = {};
    for (const key of Object.keys(value).sort()) sorted[key] = sortJson(value[key]);
    return sorted;
  }
  return value;
}

/**
 * The canonical text of a call's arguments.
 * @param {unknown} args
 * @returns {string}
 */
export function canonicalArguments(args) {
  return JSON.stringify(sortJson(args ?? {}));
}

/**
 * The identity of a call: its tool and canonical arguments.
 * @param {string} tool
 * @param {unknown} args
 * @returns {string}
 */
export function callKey(tool, args) {
  return JSON.stringify([tool, canonicalArguments(args)]);
}

/**
 * Canonical arguments cut for quoting, marking how much was left out (DeepSeek Harness's previewArguments).
 * @param {string} canonical
 * @param {number} [cap]
 * @returns {string}
 */
export function previewArguments(canonical, cap = ARGUMENTS_PREVIEW_CHARS) {
  return canonical.length <= cap ? canonical : `${canonical.slice(0, cap)}… (+${canonical.length - cap} more chars)`;
}

/**
 * A `*` wildcard as an anchored regular expression; every other character is literal (DeepSeek Harness's wildcardToRegExp).
 * @param {string} pattern
 * @returns {RegExp}
 */
export function wildcard(pattern) {
  const escaped = pattern.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
  return new RegExp(`^${escaped.replaceAll("*", ".*")}$`);
}

/**
 * Whether new work makes a tool's earlier results stale.
 * @param {string} tool
 * @returns {boolean}
 */
export function isWorkspaceTool(tool) {
  return WORKSPACE_TOOLS.has(tool) || tool.startsWith(MCP_PREFIX);
}

/**
 * The thresholds as the rules read them: whole numbers of 2 or more, ascending, each once.
 * @param {Array<{ count: number } | number>} rows  the option's rules, or numbers
 * @returns {number[]}
 */
export function thresholdsOf(rows) {
  const counts = (rows ?? []).map((row) => (typeof row === "number" ? row : row?.count)).filter((count) => Number.isInteger(count) && count >= 2);
  return [...new Set(counts)].sort((a, b) => a - b);
}

/**
 * @typedef {object} RepeatOptions
 * @property {"off" | "consecutive" | "earlier-success"} detection
 * @property {"remind" | "ask" | "skip"} action
 * @property {number[]} thresholds  ascending
 * @property {number | null} forceFinalAfter  no-op notices for one call before the final answer is asked for; null never
 * @property {number | null} takeAwayAt  the identical call, after the ones before it in a row all failed, that is denied and takes its tool; null never
 * @property {"until-another-tool" | "rest-of-turn"} takeAwayFor  how long the tool stays taken
 * @property {RegExp[]} ignore
 */

/**
 * The state of one agent's calls.
 * @returns {object}
 */
export function newState() {
  return {
    /** The turn and step the state was last told of. */
    turn: undefined,
    step: undefined,
    /** consecutive: the last tracked call and its run length. */
    chain: null,
    /** earlier-success: successful calls this turn, by key: the run length since, the call id of the result shown, the tool, whether its one rerun ran. */
    successes: new Map(),
    /** Keys called in the current step. */
    batch: new Set(),
    /** Workspace staleness: keys of workspace calls that ran, the count of calls that did new work, and that count when each key last ran. */
    workspaceRan: new Set(),
    novel: 0,
    novelAt: new Map(),
    /** No-op notices by key, and whether the final answer was asked for. */
    noops: new Map(),
    forcedFinal: false,
    /** The identical call whose executions failed in a row, with its tool and how many; null after a success or another call executed. */
    failing: null,
    /** The tools taken away, with the count that took each. */
    taken: new Map(),
  };
}

/**
 * Tell the state a step starts. A new turn starts the turn's records over and gives the taken tools back, starting
 * over the count of a failing call whose tool was taken; a user message among the step's new messages starts the
 * consecutive chain and the failing count over, and gives the taken tools back.
 * @param {object} state
 * @param {{ turn: number, step: number, userMessage: boolean }} input
 * @returns {string[]}  the tools given back
 */
export function startStep(state, { turn, step, userMessage }) {
  const back = [...state.taken.keys()];
  if (state.turn !== turn) {
    const failing = state.failing && !state.taken.has(state.failing.tool) ? state.failing : null;
    Object.assign(state, { ...newState(), chain: state.chain, failing, turn });
  }
  state.step = step;
  state.batch = new Set();
  if (userMessage) {
    state.chain = null;
    state.failing = null;
    state.taken = new Map();
  }
  return back.filter((tool) => !state.taken.has(tool));
}

/**
 * Whether a tool is left out of detection: it neither counts nor starts a chain over.
 * @param {string} tool
 * @param {RepeatOptions} options
 * @returns {boolean}
 */
export function isIgnored(tool, options) {
  return options.ignore.some((pattern) => pattern.test(tool));
}

/**
 * What to do with a call before it runs, and the state changed to count it.
 * @param {object} state
 * @param {object} input
 * @param {string} input.tool
 * @param {unknown} input.args
 * @param {RepeatOptions} input.options
 * @param {(callId: string) => boolean} [input.shown]  whether a call's result is still in the agent's messages; true by default
 * @returns {{ kind: "run", key?: string, reminder?: string } | { kind: "ask", key: string, reason: string } |
 *   { kind: "skip", key: string, notice: string, forceFinal: boolean } |
 *   { kind: "taken", key: string, notice: string, count: number, first: boolean }}  `taken`: denied because the tool
 *   is taken away; `first` when this call took it
 */
export function beforeCall(state, { tool, args, options, shown = () => true }) {
  const takeAwayAt = options.takeAwayAt ?? null;
  if (isIgnored(tool, options) || (options.detection === "off" && takeAwayAt === null)) return { kind: "run" };
  const key = callKey(tool, args);
  const span = options.takeAwayFor ?? "until-another-tool";
  const taken = state.taken.get(tool);
  if (taken !== undefined) return { kind: "taken", key, notice: takenNotice(tool, taken, span), count: taken, first: false };
  if (takeAwayAt !== null && state.failing?.key === key && state.failing.count >= takeAwayAt - 1) {
    const count = state.failing.count + 1;
    state.taken.set(tool, count);
    state.failing = null;
    return { kind: "taken", key, notice: takenNotice(tool, count, span), count, first: true };
  }
  if (options.detection === "off") return { kind: "run", key };
  const canonical = canonicalArguments(args);
  let count;
  let earlierCall = null;
  if (options.detection === "consecutive") {
    count = state.chain?.key === key ? state.chain.count + 1 : 1;
    earlierCall = state.chain?.key === key ? state.chain.callId : null;
    state.chain = { key, count, callId: null };
  } else {
    if (state.batch.has(key)) return skip(state, { key, tool, resultShown: true, count: false, options });
    state.batch.add(key);
    const success = state.successes.get(key);
    if (!success) {
      count = 1;
    } else {
      const resultShown = success.callId === null || shown(success.callId);
      // A safe tool whose earlier result was dropped from the prompt runs once more.
      if (!resultShown && SAFE_RERUNS.has(tool) && !success.reran) {
        success.reran = true;
        return { kind: "run", key };
      }
      success.count += 1;
      count = success.count;
      earlierCall = success.callId;
    }
  }
  const [first] = options.thresholds;
  if (first === undefined || count < first) return { kind: "run", key };
  if (options.action === "remind") {
    if (!options.thresholds.includes(count)) return { kind: "run", key };
    return { kind: "run", key, reminder: count === first ? GENTLE_REMINDER : detailedReminder(tool, count, previewArguments(canonical)) };
  }
  if (options.action === "ask") return { kind: "ask", key, reason: askText(tool, count, previewArguments(canonical)) };
  return skip(state, { key, tool, resultShown: earlierCall === null || shown(earlierCall), count: true, options });
}

/** A skip, counting the no-op toward the final answer when `count` is true. */
function skip(state, { key, tool, resultShown, count, options }) {
  let forceFinal = false;
  if (count) {
    const noops = (state.noops.get(key) ?? 0) + 1;
    state.noops.set(key, noops);
    if (options.forceFinalAfter !== null && noops >= options.forceFinalAfter && !state.forcedFinal) {
      state.forcedFinal = true;
      forceFinal = true;
    }
  }
  return { kind: "skip", key, notice: duplicateNotice(tool, { final: state.forcedFinal, resultShown }), forceFinal };
}

/**
 * Tell the state a call was executed (it reached its tool, whatever the tool; a call refused before it ran is never
 * told): its failure extends the failing count of its call, its success or another call's execution ends it, and a
 * tool allowed to repeat (no `key`) leaves it as it is. Under `until-another-tool`, the tools taken away other than
 * this one are given back.
 * @param {object} state
 * @param {{ tool: string, key?: string, failed: boolean, options: RepeatOptions }} input  `key`: the call's, absent
 *   for a tool allowed to repeat
 * @returns {string[]}  the tools given back
 */
export function toolRan(state, { tool, key, failed, options }) {
  if (key !== undefined) state.failing = failed ? { key, tool, count: state.failing?.key === key ? state.failing.count + 1 : 1 } : null;
  if ((options.takeAwayFor ?? "until-another-tool") !== "until-another-tool") return [];
  const back = [...state.taken.keys()].filter((taken) => taken !== tool);
  for (const taken of back) state.taken.delete(taken);
  return back;
}

/**
 * Tell the state a call ran (it was not skipped or refused before running), with its outcome: the consecutive chain
 * remembers its call id; a success becomes an earlier success; new work in the environment makes earlier successes
 * of workspace tools stale (Unsloth's `record_result`).
 * @param {object} state
 * @param {{ tool: string, key: string, callId: string, failed: boolean }} input
 */
export function afterCall(state, { tool, key, callId, failed }) {
  if (state.chain?.key === key) state.chain.callId = callId;
  if (isWorkspaceTool(tool)) {
    if (!READS_ONLY.has(tool) && !state.workspaceRan.has(key)) {
      state.workspaceRan.add(key);
      state.novel += 1;
    }
    for (const [earlier, success] of state.successes) {
      if (isWorkspaceTool(success.tool) && (state.novelAt.get(earlier) ?? 0) < state.novel) {
        state.successes.delete(earlier);
        state.noops.delete(earlier);
      }
    }
    state.novelAt.set(key, state.novel);
  }
  if (!failed) {
    const success = state.successes.get(key);
    if (success) success.callId = callId;
    else state.successes.set(key, { count: 1, callId, tool, reran: false });
  }
}
