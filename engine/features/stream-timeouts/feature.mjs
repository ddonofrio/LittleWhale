// The stream-timeouts feature: how long the engine waits for a model's answer to start, and for it to go on once it
// started. Both time-outs are kept by the gateway, which compile hands them to; the runtime adapter's own timers are
// set out of their way. A stalled answer is retried `stallRetries` times (plugin.mjs). The rule is rule.mjs.
import { gatewayTimeouts } from "./rule.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "stream-timeouts",
  title: "Answer time-outs",
  summary: "How long to wait for a model's answer to start, how long it may go silent, and how often a silent answer is tried again.",
  options: [
    {
      id: "firstTokenTimeout",
      kind: "number",
      min: 1,
      max: 604800,
      unlimited: true,
      label: "Wait for the answer to start (s)",
      help: "How long a request may go without the first byte of an answer before it fails as a time-out, in seconds. A small machine reading a long prompt on its processor can take many minutes.",
      presets: { littlewhale: 1200, deepseek: null, kilo: 300, unsloth: 1200 },
      from: { deepseek: "pi-ai timeoutMs (unset)", kilo: "provider timeout (300 s, connect and first byte)", unsloth: "first-token timeout (20 min)" },
    },
    {
      id: "stallTimeout",
      kind: "number",
      min: 1,
      max: 3600,
      unlimited: true,
      label: "Longest silence in an answer (s)",
      help: "How long an answer that started may go silent before it fails as stalled, in seconds.",
      presets: { littlewhale: 120, deepseek: 300, kilo: null, unsloth: 120 },
      from: { deepseek: "streamIdleTimeoutMs (300 s)", kilo: "chunkTimeout (unset)", unsloth: "stall timeout (120 s)" },
    },
    {
      id: "stallRetries",
      kind: "number",
      min: 0,
      max: 100,
      unlimited: true,
      label: "Retries of a stalled answer",
      help: "How many times a stalled answer is tried again in one step before the turn ends with the error. No limit retries until the answer completes or the turn is stopped. Inert when the longest silence has no limit.",
      presets: { littlewhale: 2, deepseek: null, kilo: 5, unsloth: 0 },
      from: { deepseek: "an idle time-out is always retried", kilo: "shared with the request retries (5)", unsloth: "a stall aborts the answer" },
    },
  ],
  behaviors: [
    { id: "first-token-timeout", text: "A request that gets no first byte within firstTokenTimeout fails as a time-out, which the request retries handle.", on: "scripted" },
    { id: "stall-retried", text: "An answer silent for stallTimeout after its first data fails as stalled, is retried stallRetries times, then the turn ends with the error.", on: "scripted" },
    { id: "side-stall-retried", text: "An answer to a request made on the side that goes silent is retried stallRetries times, as an agent's is.", on: "scripted" },
    { id: "no-limit-waits", text: "With no limits, an answer that starts late and pauses for seconds is not aborted.", on: "scripted" },
  ],
  /**
   * The gateway's time-outs and the root row of the stall retries.
   * @param {{ options: { firstTokenTimeout: number | null, stallTimeout: number | null, stallRetries: number | null } }} input
   */
  compile({ options }) {
    return {
      timeouts: gatewayTimeouts(options),
      root: [{ id: "littlewhale-stream-timeouts", name: PLUGIN, config: { stallRetries: options.stallRetries } }],
    };
  },
};
