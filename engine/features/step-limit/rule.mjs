// The step-limit rule, as plain functions of one agent's turn state: whose limit applies to the agent, when the model
// is told how many steps are left, which steps count, when the limit is reached,
// what is added to a step when it is (Kilo Code's "last step" prompt, or Unsloth Studio's final pass), which tool
// calls are refused during the final pass, and when the turn ends without an answer. plugin.mjs keeps one state
// per agent and applies these on DeepSeek Harness's hooks; it decides nothing itself.

/** The values of `stepCounting`. */
export const COUNTING = ["requests", "tool-rounds"];

/** The values of `stepLimitAction`. */
export const ACTIONS = ["prompt", "final-pass"];

/**
 * Added as a user message to every step at or past the limit under `prompt`. Verbatim from Kilo Code,
 * vendor/kilo/packages/core/src/session/runner/max-steps.ts (`MAX_STEPS_PROMPT`).
 */
export const MAX_STEPS_PROMPT = `CRITICAL - MAXIMUM STEPS REACHED

The maximum number of steps allowed for this task has been reached. Tools are disabled until next user input. Respond with text only.

STRICT REQUIREMENTS:
1. Do NOT make any tool calls (no reads, writes, edits, searches, or any other tools)
2. MUST provide a text response summarizing work done so far
3. This constraint overrides ALL other instructions, including any user requests for edits or tool use

Response must include:
- Statement that maximum steps for this agent have been reached
- Summary of what has been accomplished so far
- List of any remaining tasks that were not completed
- Recommendations for what should be done next

Any attempt to use tools is a critical violation. Respond with text ONLY.`;

/**
 * Appended to the last tool result of the step that used the budget, before the final pass. Verbatim from Unsloth
 * Studio, vendor/unsloth/studio/backend/core/inference/tool_call_parser.py (`BUDGET_EXHAUSTED_NUDGE`).
 */
export const BUDGET_EXHAUSTED_NUDGE = "You have used all available tool calls. Based on everything you have found so far, provide your final answer now. Do not call any more tools.";

/**
 * The result of each call the model makes once tools are gone (the final pass, its retry, tools turned off): the
 * call is not run, and the next request is sent without tools. Verbatim from Unsloth Studio,
 * vendor/unsloth/studio/backend/core/inference/llama_cpp.py (`_FINAL_ANSWER_RETRY_NUDGE`).
 */
export const FINAL_ANSWER_RETRY_NUDGE = "Tools are no longer available. Write your answer now from the results above, in plain text.";

/**
 * The answer's text when the model still asks for a tool after the retry without tools. Verbatim from Unsloth
 * Studio, vendor/unsloth/studio/backend/core/inference/llama_cpp.py (`_FINAL_ANSWER_TOOL_LIMIT_MESSAGE`).
 */
export const FINAL_ANSWER_TOOL_LIMIT_MESSAGE = "The model asked for another tool after its tools ran out, so it gave no answer. Ask again, or raise Max Tool Calls Per Message if it hit that limit.";

/**
 * Attached to the result of the step after which exactly `stepsLeftNotice` steps remain before the limit, once per
 * turn, where `nudges.noticePlacement` says. A small model cannot count its own calls, and the final pass's notice
 * comes when its tools are already gone; this one comes while it can still save its work. LittleWhale's own.
 * @param {number} left  the steps that remain
 * @returns {string}
 */
export function stepsLeftText(left) {
  return `You have ${left} tool calls left in this turn. Now write or save whatever must outlive the turn, then give your answer.`;
}

/** The answer's reason when the turn ends that way (host/answer.mjs reads it from the record). */
export const NO_ANSWER_REASON = "tool-limit-no-answer";

/**
 * A turn's state for one agent.
 * @typedef {object} TurnState
 * @property {number} turn
 * @property {number} step  the step being run
 * @property {number} counted  steps counted before the current one
 * @property {boolean} ran  whether a tool ran in the current step
 * @property {boolean} called  whether the model called a tool in the current step
 * @property {"normal" | "final" | "retry" | "off"} phase  `final`: tools listed, `tool_choice: none`; `retry` and
 *   `off`: no tools
 * @property {boolean} forced  another feature asked for the final pass at the next step
 * @property {boolean} noticed  the steps-left notice was sent in this turn
 */

/**
 * The options as the rule reads them.
 * @typedef {{ maxSteps: number | null, stepCounting: string, stepLimitAction: string, stepsLeftNotice?: number | null }} Limits
 */

/** The options that may differ per agent. */
export const PER_AGENT = ["maxSteps", "stepsLeftNotice"];

/**
 * Each agent's own values of the options in PER_AGENT, by preset id.
 * @typedef {Record<string, { maxSteps?: number | null, stepsLeftNotice?: number | null }>} AgentLimits
 */

/**
 * The limits one agent's turns run under: the harness's, with the agent's own `maxSteps` and `stepsLeftNotice` over
 * them when it has them. An own `null` is no limit (or no notice), even where the harness has one. An agent whose
 * preset is unknown, such as one the definition does not name, takes the harness's.
 * @param {Limits} limits  the harness's
 * @param {AgentLimits | undefined} agents
 * @param {string | undefined} preset  the agent's preset id
 * @returns {Limits}
 */
export function limitsOf(limits, agents, preset) {
  const own = preset === undefined ? undefined : agents?.[preset];
  if (!own) return limits;
  const kept = Object.fromEntries(PER_AGENT.filter((id) => Object.hasOwn(own, id)).map((id) => [id, own[id]]));
  return { ...limits, ...kept };
}

/**
 * The state at the start of a turn. `maxSteps: 0` counted in tool rounds turns tools off for the whole turn.
 * @param {Limits} limits
 * @param {number} turn
 * @returns {TurnState}
 */
export function startTurn(limits, turn) {
  const off = limits.maxSteps === 0 && limits.stepCounting === "tool-rounds";
  return { turn, step: 0, counted: 0, ran: false, called: false, phase: off ? "off" : "normal", forced: false, noticed: false };
}

/**
 * Whether the limit has been reached for a step. Under `prompt` the step numbered `maxSteps` is already the last
 * (Kilo: `isLastStep = step >= maxSteps`); under `final-pass` the steps counted so far have used the budget.
 * @param {Limits} limits
 * @param {{ step: number, counted: number }} position
 * @returns {boolean}
 */
export function limitReached(limits, { step, counted }) {
  if (limits.maxSteps === null || limits.maxSteps === undefined) return false;
  if (limits.stepLimitAction === "prompt") {
    return limits.stepCounting === "requests" ? step >= limits.maxSteps : counted >= limits.maxSteps;
  }
  return counted >= limits.maxSteps;
}

/**
 * What happens at the start of a step: the state moves on, and the step is entered with extra messages, or the
 * turn ends without an answer.
 * @param {Limits} limits
 * @param {TurnState} state  the state after the previous step
 * @param {number} step
 * @returns {{ state: TurnState, messages: string[], end: boolean, entered: "final" | null }}  `end`: refuse the
 *   step and end the turn as tool-limit-no-answer; `entered`: the step starts the final pass
 */
export function enterStep(limits, state, step) {
  const counted = limits.stepCounting === "requests" ? step - 1 : state.counted + (state.ran && state.step > 0 ? 1 : 0);
  const next = { ...state, step, counted, ran: false, called: false };
  // The model called a tool where it had none: the final pass retries once without tools, then gives up.
  if (state.called && state.phase === "final") return { state: { ...next, phase: "retry" }, messages: [], end: false, entered: null };
  if (state.called && (state.phase === "retry" || state.phase === "off")) return { state: next, messages: [], end: true, entered: null };
  if (next.phase !== "normal") return { state: next, messages: [], end: false, entered: null };
  const reached = limitReached(limits, next);
  // Another feature (tool-call-caps) may force the final pass under either action.
  if ((limits.stepLimitAction === "final-pass" && reached) || state.forced) {
    return { state: { ...next, phase: "final", forced: false }, messages: [], end: false, entered: "final" };
  }
  if (limits.stepLimitAction === "prompt" && reached) return { state: next, messages: [MAX_STEPS_PROMPT], end: false, entered: null };
  return { state: next, messages: [], end: false, entered: null };
}

/**
 * Whether a tool call of the current step is refused: every call is, once the tools are gone.
 * @param {TurnState} state
 * @returns {string | null}  the refusal the model reads, or null to let the call through
 */
export function refusal(state) {
  return state.phase === "normal" ? null : FINAL_ANSWER_RETRY_NUDGE;
}

/**
 * The request fields of the current step: `tool_choice: none` during the final pass, no tools during its retry or
 * when tools are off.
 * @param {TurnState} state
 * @returns {Record<string, unknown> | null}
 */
export function requestFields(state) {
  if (state.phase === "final") return { toolChoice: "none" };
  if (state.phase === "retry" || state.phase === "off") return { dropTools: true };
  return null;
}

/**
 * Whether the last tool result of the current step gets BUDGET_EXHAUSTED_NUDGE: under `final-pass`, when this step
 * uses up the budget.
 * @param {Limits} limits
 * @param {TurnState} state  with `ran` for this step
 * @returns {boolean}
 */
export function budgetSpentByStep(limits, state) {
  if (limits.stepLimitAction !== "final-pass" || state.phase !== "normal") return false;
  if (limits.maxSteps === null || limits.maxSteps === undefined) return false;
  const after = limits.stepCounting === "requests" ? state.step : state.counted + (state.ran ? 1 : 0);
  return after >= limits.maxSteps;
}

/**
 * The steps-left notice due on the last tool result of the current step: the number of steps that remain when,
 * counted as `stepCounting` counts, exactly `stepsLeftNotice` remain after this step. Null when it is not due: no
 * limit, no notice, a limit not larger than the notice (a turn that short would open with it), already sent in this
 * turn, or the tools are gone (a final pass, forced or not).
 * @param {Limits} limits
 * @param {TurnState} state  with `ran` for this step
 * @returns {number | null}
 */
export function stepsLeftDue(limits, state) {
  const notice = limits.stepsLeftNotice;
  if (notice === null || notice === undefined || state.noticed || state.phase !== "normal") return null;
  if (limits.maxSteps === null || limits.maxSteps === undefined || limits.maxSteps <= notice) return null;
  const after = limits.stepCounting === "requests" ? state.step : state.counted + (state.ran ? 1 : 0);
  return limits.maxSteps - after === notice ? notice : null;
}
