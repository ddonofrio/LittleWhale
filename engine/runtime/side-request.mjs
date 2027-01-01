// The engine's way to ask a model on the side: a request made for a run by a part of the engine that is not an
// agent's own loop, such as a planner's review or a summary. It gives such a request what the loop gives an agent's
// own: when an attempt fails, the features that own the agent's failed requests (offline-wait, stream-timeouts,
// model-request-retry) decide by the same rules and options whether to wait and send the same request again. They
// listen on SIDE_ERROR as they do on DeepSeek Harness's `agent/request-error`, which cannot carry a side request: its
// listeners also compact the agent, move it to its next model, and count by its step. So whoever asks gets its answer
// late, and sees only a failure that waiting does not cure. It holds no rule about failures itself, but one: a prompt
// too long goes back at once to whoever wrote it, since the features that own it for an agent do not hear of it here.
import { randomUUID } from "node:crypto";
import { isOverflow } from "../features/compaction-triggers/rules.mjs";
import { writesOutput } from "../features/model-request-retry/rule.mjs";
import { importDsh } from "./dsh.mjs";

/**
 * Who asks on the side.
 * @typedef {object} Asker
 * @property {string} id  of this request; every attempt of it has the same
 * @property {string} who  what the request is, in words that end a sentence: "the planner of coder-1"
 * @property {object} session  the session the request is made under, whose log holds the records about it
 */

/**
 * The waterfall event of a failed attempt: `({ asker, provider, model, tools, failure, wroteOutput, signal }, next)`.
 * `tools` are those the request offered, none as an empty list. A listener answers `{ kind: "retry" }` to have the
 * request sent again, `{ kind: "fail", failure }` to end it with another failure, or `next()` to leave it to the
 * others; undefined leaves the failure to whoever asked.
 */
export const SIDE_ERROR = "littlewhale/side-request-error";

/** The event of a side request's end, once: `({ asker, answered })`. */
export const SIDE_END = "littlewhale/side-request-end";

/** The event around the time a side request waits between two attempts: `({ asker, signal, waiting })`, true then false. */
export const SIDE_WAIT = "littlewhale/side-request-wait";

/**
 * The name of an agent, as a person reads it in a notice.
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ id: string } | null | undefined} agent
 * @returns {string}
 */
export function agentName(ctx, agent) {
  return (agent && ctx.get("littlewhaleAgents")?.instanceOf(agent)?.name) || "the agent";
}

/**
 * What bounds the attempts of a side request. `start` is called before each attempt; the attempt ends when its signal
 * aborts. `chunk` is called at each chunk, `stop` when the attempt ended.
 * @typedef {{ start(): { signal: AbortSignal, chunk?(): void, stop(answered: boolean): void } }} Limit
 */

/**
 * A time limit over one or more side requests, which counts only the attempts that brought an answer: the time a
 * provider is away, and an attempt that failed with it, are not the time of whoever asks.
 * @param {number | null} ms  null for no limit
 * @returns {Limit | null}
 */
export function timeLimit(ms) {
  if (ms === null) return null;
  let left = ms;
  return {
    start() {
      const over = new AbortController();
      const since = Date.now();
      const timer = setTimeout(() => over.abort(), left);
      return {
        signal: over.signal,
        stop(answered) {
          clearTimeout(timer);
          if (answered) left = Math.max(0, left - (Date.now() - since));
        },
      };
    },
  };
}

/**
 * The function that asks on the side.
 * @param {import("@deepseek-ai/cordis").Context} ctx  injecting `llm`
 * @param {() => { push(chunk: object): void, blocks(): object[], finish: object, usage?: object, replayState?: unknown }} newAssembler
 * @returns {(input: { session: { id: string }, who: string, request: object, signal?: AbortSignal, limit?: Limit | null }) =>
 *   Promise<{ finish: object, blocks: object[], usage?: object, replayState?: unknown, expired: boolean }>}
 *   `request`: what `ctx.llm.stream` takes, without session and signal; it is sent again as it is. `signal`: the stop of
 *   whoever asks. `expired`: `limit` ended the last attempt. A failure is in `finish`; it rejects when `signal` aborts
 */
export function sideAsker(ctx, newAssembler) {
  return async function ask({ session, who, request, signal = new AbortController().signal, limit = null }) {
    const asker = { id: randomUUID(), who, session };
    let done = false;
    try {
      for (;;) {
        signal.throwIfAborted();
        const attempt = limit?.start() ?? null;
        const assembler = newAssembler();
        let wroteOutput = false;
        let answered = false;
        try {
          for await (const chunk of ctx.llm.stream({ ...request, sessionId: session.id, signal: attempt ? AbortSignal.any([signal, attempt.signal]) : signal })) {
            attempt?.chunk?.();
            wroteOutput ||= writesOutput(chunk);
            assembler.push(chunk);
          }
          answered = !["error", "aborted"].includes(assembler.finish.kind);
        } finally {
          attempt?.stop(answered);
        }
        signal.throwIfAborted();
        const { finish, usage } = assembler;
        if (answered) {
          done = true;
          return { finish, blocks: assembler.blocks(), usage, replayState: assembler.replayState, expired: false };
        }
        if (attempt?.signal.aborted) return { finish, blocks: [], usage, expired: true };
        if (isOverflow(finish.failure)) return { finish, blocks: [], usage, expired: false };
        const action = await waited({ asker, provider: request.provider, model: request.model, tools: request.tools ?? [], failure: finish.failure, wroteOutput, signal });
        signal.throwIfAborted();
        if (action?.kind !== "retry") return { finish: { kind: "error", failure: action?.failure ?? finish.failure }, blocks: [], usage, expired: false };
      }
    } finally {
      ctx.emit(SIDE_END, { asker, answered: done });
    }
  };

  /** What the features that own failed requests decide about one, once whatever they wait for has come. */
  async function waited(payload) {
    const { asker, signal } = payload;
    ctx.emit(SIDE_WAIT, { asker, signal, waiting: true });
    try {
      return await ctx.waterfall(SIDE_ERROR, payload, () => Promise.resolve(undefined));
    } finally {
      ctx.emit(SIDE_WAIT, { asker, signal, waiting: false });
    }
  }
}

/**
 * `sideAsker` on DeepSeek Harness's own assembler: what a plugin calls once, in its `apply`.
 * @param {import("@deepseek-ai/cordis").Context} ctx  injecting `llm`
 * @returns {Promise<ReturnType<typeof sideAsker>>}
 */
export async function createSideAsker(ctx) {
  const { BlockAssembler } = await importDsh("llm/llm/lib/index.js");
  return sideAsker(ctx, () => new BlockAssembler());
}
