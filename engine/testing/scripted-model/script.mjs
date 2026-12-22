// The script of a scripted model: which step answers each chat request. Routes are checked first, in order, and
// consume nothing; then the request's model gives the next step of its queue; an empty queue answers by the
// exhaustion rule. A step that is a function is called with the request. This module holds the queues; it does
// not speak HTTP (server.mjs) or render steps (wire.mjs).

/** @typedef {import("./types.mjs").Step} Step */
/** @typedef {import("./types.mjs").RecordedRequest} RecordedRequest */

/** What an empty queue does: answer with an error, or repeat the queue's last step. */
const EXHAUSTION_RULES = ["error", "repeat-last"];
/** Step kinds the server can answer with. */
const STEP_KINDS = new Set(["answer", "raw", "fail", "hang", "disconnect", "empty"]);

/** A value as a test reads it in a message. */
const shown = (value) => (typeof value === "string" ? JSON.stringify(value) : String(value));

/**
 * Build a script.
 * @param {object} options
 * @param {Record<string, import("./types.mjs").ModelScript>} options.models  one queue of steps per model id
 * @param {import("./types.mjs").Route[]} [options.routes]
 * @param {"error" | "repeat-last"} [options.onExhausted]
 * @returns {{
 *   choose: (request: RecordedRequest) => {step: Step | null, error: string | null},
 *   pending: (id: string) => number,
 *   leftovers: () => {model: string, steps: number}[],
 *   models: () => {id: string, contextWindow: number | null, maxOutput: number | null, input?: string[]}[],
 *   contextWindow: (id: string) => number | null,
 * }}
 */
export function createScript({ models, routes = [], onExhausted = "error" }) {
  if (!EXHAUSTION_RULES.includes(onExhausted)) throw new TypeError('onExhausted must be "error" or "repeat-last".');
  routes.forEach((route, index) => {
    if (typeof route?.match !== "function" || route.respond === undefined) throw new TypeError(`Route ${index} needs a match function and a respond step.`);
  });
  /** Model id -> {queue, last, contextWindow, maxOutput, input}. */
  const entries = new Map();
  for (const [id, model] of Object.entries(models ?? {})) {
    const script = model?.script ?? [];
    if (!Array.isArray(script)) throw new TypeError(`The script of model "${id}" must be an array of steps.`);
    entries.set(id, { queue: [...script], last: undefined, contextWindow: model?.contextWindow ?? null, maxOutput: model?.maxOutput ?? null, input: model?.input });
  }

  /** A step with its functions called, or the error that says why it is not a step. */
  function resolve(step, request, owner) {
    let value = step;
    while (typeof value === "function") value = value(request);
    if (value && typeof value === "object" && STEP_KINDS.has(value.kind)) return { step: value, error: null };
    return { step: null, error: `A step function of ${owner} returned ${shown(value)}, not a step. Return say(), call(), fail(), or another step.` };
  }

  function choose(request) {
    const route = routes.findIndex((item) => item.match(request));
    if (route >= 0) return resolve(routes[route].respond, request, `route ${route}`);
    const id = request.model;
    const entry = entries.get(id);
    if (!entry) return { step: null, error: `No script for model ${shown(id)}. The scripted models are: ${[...entries.keys()].join(", ") || "none"}.` };
    if (entry.queue.length) {
      entry.last = entry.queue.shift();
      return resolve(entry.last, request, `model "${id}"`);
    }
    if (onExhausted === "repeat-last" && entry.last !== undefined) return resolve(entry.last, request, `model "${id}"`);
    return { step: null, error: `The script of model "${id}" has no step left. Add a step to its script, or start the scripted model with onExhausted: "repeat-last".` };
  }

  return {
    choose,
    pending: (id) => entries.get(id)?.queue.length ?? 0,
    leftovers: () => [...entries].filter(([, entry]) => entry.queue.length).map(([model, entry]) => ({ model, steps: entry.queue.length })),
    models: () => [...entries].map(([id, entry]) => ({ id, contextWindow: entry.contextWindow, maxOutput: entry.maxOutput, ...(entry.input ? { input: entry.input } : {}) })),
    contextWindow: (id) => entries.get(id)?.contextWindow ?? null,
  };
}
