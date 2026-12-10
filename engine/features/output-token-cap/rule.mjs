// The output-token-cap rule: the most tokens one reply may take, as a plain function of the option, the model's
// output limit, and the room the prompt leaves in the model's window. It decides no request; plugin.mjs sends the
// value through the gateway's `maxTokens` request field.
import { messagesTokens, toolsTokens } from "../token-budget/estimate.mjs";

/**
 * The fewest tokens a reply is ever capped at. A request whose prompt fills the window gets this rather than 0,
 * which servers refuse; the provider then reports the overflow, which the compaction features handle.
 */
export const MIN_REPLY_TOKENS = 1;

/**
 * The estimator the room is measured with when the token-budget feature is not mounted: four characters a token,
 * the token budget's `plain`.
 */
export const FALLBACK_ESTIMATOR = "plain";

/**
 * The reply's cap: the option, or the model's own limit when the option is the model limit (null) or above it, and
 * never more than the room the prompt leaves.
 * @param {{ option: number | null, modelLimit: number | null, room: number | null }} input
 *   `option`: maxOutputTokens, null for the model's limit; `modelLimit`: the model's declared output limit, null
 *   when none is declared; `room`: tokens the prompt leaves in the window, null when the window is unknown
 * @returns {number | null}  null when nothing bounds the reply: the adapter's own limit then stands
 */
export function capOf({ option, modelLimit, room }) {
  // No ceiling of the user's or the model's: the room alone does not replace the adapter's limit.
  if (!Number.isFinite(option) && !Number.isFinite(modelLimit)) return null;
  const limits = [option, modelLimit, room].filter((value) => Number.isFinite(value));
  return Math.max(MIN_REPLY_TOKENS, Math.floor(Math.min(...limits)));
}

/**
 * The room a request's prompt leaves in a window, estimated at four characters a token, for when the token-budget
 * feature, which measures it better, is not mounted.
 * @param {{ window: number | null, messages?: object[], tools?: object[] }} input
 * @returns {number | null}  null when the window is unknown
 */
export function estimatedRoom({ window, messages = [], tools = [] }) {
  if (!Number.isFinite(window)) return null;
  const measured = messagesTokens(messages, FALLBACK_ESTIMATOR) + toolsTokens(tools, FALLBACK_ESTIMATOR);
  return Math.max(0, window - measured);
}
