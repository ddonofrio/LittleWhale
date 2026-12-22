// The model-request-retry feature: what happens when a model request fails. A transient failure is retried with
// backoff, or after the provider's `Retry-After`; a request that still fails, or fails in a way no retry cures, is
// handed to the agent's next model when the definition lists one; otherwise the turn ends with the error. It
// replaces DeepSeek Harness's llm-retry row, which the baseline turns off. The rule is rule.mjs; plugin.mjs applies it.
import { agentModels } from "../provider-connections/agent-models.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "model-request-retry",
  title: "Model request retries",
  summary: "Retrying a failed model request, how long to wait between tries, and handing the request to the agent's next model.",
  options: [
    {
      id: "modelRetries",
      kind: "number",
      min: 0,
      max: 100,
      unlimited: true,
      label: "Retries per request",
      help: "How many times a failed model request is tried again, per model and per step, before the agent's next model takes over or the turn ends. No limit retries until the request succeeds or the turn is stopped.",
      presets: { littlewhale: 4, deepseek: 5, kilo: 5, unsloth: 0 },
      from: { deepseek: "retryPolicy.maxRetries (normal mode, 5)", kilo: "RETRY_MAX_RETRIES (5)", unsloth: "no retry of a failed request" },
    },
    {
      id: "retryInitialDelayMs",
      kind: "number",
      min: 100,
      max: 60000,
      advanced: true,
      label: "First wait (ms)",
      help: "The wait before the first retry, in milliseconds. Each later wait doubles, up to the longest wait.",
      presets: { littlewhale: 1000, deepseek: 500, kilo: 2000, unsloth: 1000 },
      from: { deepseek: "retryPolicy.backoff.initialDelayMs (500)", kilo: "RETRY_INITIAL_DELAY (2000)" },
    },
    {
      id: "retryMaxDelayMs",
      kind: "number",
      min: 1000,
      max: 600000,
      advanced: true,
      label: "Longest wait (ms)",
      help: "The longest wait between two retries, in milliseconds. A local server that is restarting needs tens of seconds.",
      presets: { littlewhale: 30000, deepseek: 10000, kilo: 30000, unsloth: 30000 },
      from: { deepseek: "retryPolicy.backoff.maxDelayMs (10000)", kilo: "RETRY_MAX_DELAY_NO_HEADERS (30000)" },
    },
    {
      id: "retryAfterMaxMs",
      kind: "number",
      min: 0,
      max: 86400000,
      unlimited: true,
      advanced: true,
      label: "Longest Retry-After honored (ms)",
      help: "When the provider asks to wait (Retry-After), the request waits that long if it is at most this; a longer wait gives up instead. No limit always waits as asked.",
      presets: { littlewhale: 60000, deepseek: 10000, kilo: null, unsloth: 60000 },
      from: { deepseek: "a Retry-After above maxDelayMs ends retrying", kilo: "Retry-After honored without a cap" },
    },
    {
      id: "retryBadRequest",
      kind: "toggle",
      label: "Retry rejected requests (HTTP 400)",
      help: "Retry a request the provider rejected as invalid, twice, one second apart. A 400 from a local server is almost always the same on every try.",
      presets: { littlewhale: false, deepseek: true, kilo: false, unsloth: false },
      from: { deepseek: "llm-retry retries HTTP 400 twice, 1 s apart", kilo: "a 400 is not retried", unsloth: "no retry" },
    },
    {
      id: "retryAfterOutput",
      kind: "toggle",
      label: "Retry after the answer started",
      help: "Retry a request that failed after the model had already written text or a tool call; the partial answer is discarded. Off, the turn ends with the error.",
      presets: { littlewhale: true, deepseek: true, kilo: false, unsloth: false },
      from: { deepseek: "retries any eligible failure", kilo: "blockRetry: \"Response interrupted after output\"", unsloth: "no retry" },
    },
    {
      id: "retryJitter",
      kind: "slider",
      min: 0,
      max: 100,
      advanced: true,
      label: "Jitter (%)",
      help: "How much each computed wait varies at random, up or down, so that many clients do not retry at once.",
      presets: { littlewhale: 10, deepseek: 10, kilo: 25, unsloth: 10 },
      from: { deepseek: "retryPolicy.backoff.jitterRatio (0.1)", kilo: "RETRY_JITTER_FACTOR (0.25)" },
    },
  ],
  behaviors: [
    { id: "retry-after-honored", text: "A 429 with Retry-After: 2 is retried after 2 seconds, and the turn completes with one failed attempt in the log.", on: "scripted" },
    { id: "retries-exhausted", text: "A request failing with 503 more times than modelRetries is retried modelRetries times, then the turn ends with the error.", on: "scripted" },
    { id: "retry-after-too-long", text: "A Retry-After longer than retryAfterMaxMs is not waited for: the turn ends with the error.", on: "scripted" },
    { id: "bad-request-not-retried", text: "With retryBadRequest off, an HTTP 400 ends the turn without a retry.", on: "scripted" },
    { id: "bad-request-retried", text: "With retryBadRequest on, an HTTP 400 is retried twice, one second apart.", on: "scripted" },
    { id: "after-output-not-retried", text: "With retryAfterOutput off, a failure after the answer wrote text ends the turn.", on: "scripted" },
    { id: "after-output-retried", text: "With retryAfterOutput on, a failure after the answer wrote text is retried and the partial answer discarded.", on: "scripted" },
    { id: "overflow-passed-on", text: "A context-overflow error is never retried by this feature.", on: "scripted" },
    { id: "stop-during-wait", text: "Stopping the agent while it waits to retry ends the turn as stopped, and no further request is sent.", on: "scripted" },
    { id: "counter-per-step", text: "The retry counter starts over at each step.", on: "scripted" },
    { id: "next-model-takes-over", text: "When an agent's model gives up, its next model answers the same step and the later steps.", on: "scripted" },
    { id: "side-request-retried", text: "A request a part of the engine makes on the side is retried by the same rule and options, counted for that request, and no other model takes it over.", on: "scripted" },
    { id: "last-model-gives-up", text: "When the agent's last model gives up, the turn ends with the error.", on: "scripted" },
  ],
  /**
   * The root row of the plugin, with the options and every agent's models.
   * @param {{ definition: object, options: object, routes: Record<string, string> }} input
   */
  compile({ definition, options, routes }) {
    return {
      root: [{ id: "littlewhale-model-request-retry", name: PLUGIN, config: { options: { ...options }, models: agentModels(definition, routes) } }],
    };
  },
};
