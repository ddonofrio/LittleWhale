// Asks the agent that launched a subagent whether a call of the subagent may run: a side model request on that
// agent's own model, answered with one of two tools (parent-question.mjs), sent once more when the answer decides
// nothing. It never retries a request that failed and never waits past its time, so that a call is decided or refused
// soon. It decides nothing itself and records nothing; plugin.mjs does.
//
// The request goes out under the session of the subagent that asks, not of the agent asked: request fields are kept
// by session, and the subagent is held at its call, while the agent asked may be at a request of its own (a launch in
// the background) or be asked by several subagents at once. What the request costs is so counted with the call's.
import { importDsh } from "../../runtime/dsh.mjs";
import { modelLimits } from "../output-token-cap/models.mjs";
import { ANSWER_AGAIN, decisionOf, questionText, systemText, toolsFor } from "./parent-question.mjs";

/** The purpose the requests are labelled with: the features that act on an agent's own requests skip them. */
export const PURPOSE = "approval";

/** The longest an answer is waited for, in milliseconds: a thinking model on a busy local server needs a minute or two. */
export const ANSWER_MS = 300_000;

/** The most requests one question makes: the question, and one correction. */
const MAX_REQUESTS = 2;

/**
 * The function that asks.
 * @param {import("@deepseek-ai/cordis").Context} ctx  injecting `llm` and `littlewhale`
 * @param {{ models: object, answerMs?: number }} config  `models`: output-token-cap's `declaredModels`; `answerMs`: a test's own time
 */
export async function createAsker(ctx, { models, answerMs = ANSWER_MS }) {
  const { BlockAssembler, createAssistantMessage, createToolResultMessage } = await importDsh("llm/llm/lib/index.js");

  /** The request in flight of each subagent, by session: whether a catalog describes the model's provider. */
  const inFlight = new Map();
  /** The last question of each subagent, by session: two calls of one step are asked about one after the other. */
  const asking = new Map();
  // The features that shape every request of a session shape this one too. Set after them, so that these win: the two
  // tools are offered whatever the subagent's step limit says, and a server no catalog describes gets no limit on the
  // reply, as for an agent's own requests.
  ctx.on("llm/stream", (request, next) => {
    const stream = next();
    const session = String(request?.sessionId);
    const known = request?.purpose === PURPOSE ? inFlight.get(session) : null;
    if (known) ctx.littlewhale.request(session, { dropTools: false, toolChoice: "auto", ...(known.catalog ? {} : { maxTokens: null }) });
    return stream;
  });

  /** One request: its answer, or an error. */
  async function request({ route, sessionId, catalog, messages, tools, signal }) {
    const assembler = new BlockAssembler();
    inFlight.set(String(sessionId), { catalog });
    try {
      for await (const chunk of ctx.llm.stream({ provider: route.provider, model: route.model, ...(route.reasoningEffort ? { reasoningEffort: route.reasoningEffort } : {}), messages, tools, sessionId, purpose: PURPOSE, signal })) assembler.push(chunk);
    } finally {
      inFlight.delete(String(sessionId));
    }
    signal.throwIfAborted();
    const { finish } = assembler;
    if (!finish || finish.kind === "error" || finish.kind === "aborted") throw new Error(finish?.failure?.message || "its answer ended early");
    if (finish.kind === "max-tokens") throw new Error("its answer was cut by the output limit");
    return { blocks: assembler.blocks(), replayState: assembler.replayState };
  }

  /** Run a question once the one before it of the same subagent has its answer. */
  async function inTurn(session, work) {
    const before = asking.get(session);
    const mine = Promise.withResolvers();
    asking.set(session, mine.promise);
    try {
      await before;
      return await work();
    } finally {
      mine.resolve();
      if (asking.get(session) === mine.promise) asking.delete(session);
    }
  }

  /** One question, from its request to what it decided. */
  async function question({ parent, agent, child, brief, tool, args, reason, signal }) {
    const route = parent?.model?.current?.();
    if (!route) return { error: "It is no longer at work.", requests: 0 };
    const timer = AbortSignal.timeout(answerMs);
    const bound = signal ? AbortSignal.any([signal, timer]) : timer;
    const tools = toolsFor(child);
    const messages = [
      { role: "system", content: [{ type: "text", text: systemText(child) }] },
      { role: "user", content: [{ type: "text", text: questionText({ child, brief, tool, args, reason }) }] },
    ];
    let requests = 0;
    try {
      const { catalog } = await modelLimits(ctx.llm, models, { provider: route.provider, model: route.model, signal: bound });
      while (requests < MAX_REQUESTS) {
        requests += 1;
        const { blocks, replayState } = await request({ route, sessionId: agent.session.id, catalog, messages, tools, signal: bound });
        const calls = blocks.filter((block) => block.type === "tool-call");
        const decision = decisionOf(calls);
        if (decision) return { ...decision, requests, error: null };
        messages.push(createAssistantMessage({ content: blocks, source: { provider: route.provider, model: route.model, ...(replayState === undefined ? {} : { replayState }) } }));
        if (calls.length) messages.push(...calls.map((call) => createToolResultMessage({ callId: call.id, content: [{ type: "text", text: ANSWER_AGAIN }], isError: true })));
        else messages.push({ role: "user", content: [{ type: "text", text: ANSWER_AGAIN }] });
      }
      return { error: "It was asked twice and did not decide.", requests };
    } catch (error) {
      signal?.throwIfAborted();
      return { error: timer.aborted ? `It gave no answer in ${Math.round(answerMs / 1000)} seconds.` : `Its model's request failed: ${String(error?.message ?? error).replace(/\s+/g, " ").slice(0, 300)}`, requests };
    }
  }

  /**
   * Ask an agent about a call of a subagent it launched.
   * @param {{ parent: object | null, agent: object, child: string, brief: string, tool: string, args: object | null, reason: string | null, signal?: AbortSignal }} input
   *   `parent`: the live agent asked; `agent`: the subagent, held at its call; `child`: the subagent's name
   * @returns {Promise<{ allowed: boolean, why: string, requests: number, error: null } | { error: string, requests: number }>}
   *   rejects only when `signal` aborts
   */
  return (input) => inTurn(String(input.agent.session.id), () => question(input));
}
