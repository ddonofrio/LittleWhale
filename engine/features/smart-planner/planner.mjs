// One review of a planner: a side model request that offers the review's tools, runs the calls it gets against the
// caller's `act`, sends their answers back, and asks again until a call ends the review. It is no agent and has no
// session: nothing compacts it, nothing draws it, and nothing plans for it. The caller holds the agent meanwhile, so
// the request never runs beside one of the agent's own, whose request fields are kept under the same session id.
// Its requests are made as every side request is (runtime/side-request.mjs): while the provider is away the review
// waits where it is, and only a failure that waiting does not cure ends it.
// It decides nothing about the plan; plugin.mjs does.
import { importDsh } from "../../runtime/dsh.mjs";
import { createSideAsker, timeLimit } from "../../runtime/side-request.mjs";
import { isOverflow } from "../compaction-triggers/rules.mjs";
import { modelLimits } from "../output-token-cap/models.mjs";
import { textTokens, toolsTokens } from "../token-budget/estimate.mjs";
import { argsOf, notTaken } from "./decisions.mjs";
import { CALL_A_TOOL, chatText, ENDS, READ_FIRST } from "./planner-texts.mjs";
import { FACTOR, factorOf, newestThatFit, promptRoom, withThought } from "./rules.mjs";

/** The purpose a planner's requests are labelled with: the features that act on an agent's own requests skip them. */
export const PURPOSE = "smart-planner";

/** The most answers with tool calls one review takes. A review needs one to three; past this the model only goes round. */
const MAX_ROUNDS = 12;

/** The reasoning efforts that turn a route's thinking off. */
const OFF_EFFORTS = ["off", "none"];

/** The estimator a prompt is measured with: the conservative one (token-budget). */
const ESTIMATOR = "dense";

/** Tokens of a text, before the factor learned from the provider's counts. */
export const tokensOf = (text) => textTokens(text, ESTIMATOR);

/** What a model thought before an answer, from the answer's blocks. */
const thoughtIn = (blocks) => blocks.filter((block) => block.type === "reasoning").map((block) => block.text ?? "").join("\n");

/**
 * The function that runs reviews.
 * @param {import("@deepseek-ai/cordis").Context} ctx  injecting `llm` and `littlewhale`
 * @param {{ models: object, options: object, minuteMs?: number }} config  `models`: output-token-cap's
 *   `declaredModels`; `options`: the feature's; `minuteMs`: what a minute of the time limit is, for a test
 */
export async function createPlanner(ctx, { models, options, minuteMs = 60_000 }) {
  const { createAssistantMessage, createToolResultMessage } = await importDsh("llm/llm/lib/index.js");
  const askModel = await createSideAsker(ctx);
  let factor = FACTOR.start;

  // A side request is still shaped by the features that act on every request of a session. Set once they have, so that
  // these win: its tools are offered and free to be called whatever the agent's step limit says; a server no catalog
  // describes gets no limit on the reply, as for the agent; and thinking is off when the option says so.
  const inFlight = new Map();
  ctx.on("llm/stream", (request, next) => {
    const stream = next();
    const session = String(request?.sessionId);
    const known = request?.purpose === PURPOSE ? inFlight.get(session) : null;
    if (known) ctx.littlewhale.request(session, { dropTools: false, toolChoice: "auto", ...(known.catalog ? {} : { maxTokens: null, ...(options.plannerThinking ? {} : { templateArguments: { enable_thinking: false } }) }) });
    return stream;
  });

  const routeOf = (agent) => {
    const own = agent.model?.current?.() ?? null;
    const chosen = ctx.get("littlewhaleAuxiliary")?.route(agent) ?? own;
    return chosen && { provider: chosen.provider, model: chosen.model, effort: own?.provider === chosen.provider && own?.model === chosen.model ? own.reasoningEffort : undefined };
  };

  /** The effort a request names: the agent's own, or the route's that turns thinking off. */
  async function effortOf(route, signal) {
    if (options.plannerThinking) return route.effort;
    try {
      return (await ctx.llm.resolveModelInfo(route.provider, route.model, signal)).reasoning?.efforts?.find((effort) => OFF_EFFORTS.includes(effort.id))?.id;
    } catch {
      return undefined;
    }
  }

  /** One request: its answer, `cut` when the output limit cut it, or an error, `overflow` when the prompt was too long. */
  async function request(agent, { name, route, effort, catalog, messages, tools, signal, limit }) {
    const session = String(agent.session.id);
    inFlight.set(session, { catalog });
    let answer;
    try {
      answer = await askModel({ session: agent.session, who: `the planner of ${name}`, request: { provider: route.provider, model: route.model, ...(effort ? { reasoningEffort: effort } : {}), messages, tools, purpose: PURPOSE }, signal, limit });
    } finally {
      inFlight.delete(session);
    }
    const { finish, expired, ...rest } = answer;
    if (expired) throw new Error(`it took more than ${options.plannerTimeoutMinutes} minutes`);
    if (finish.kind === "error" || finish.kind === "aborted") {
      throw Object.assign(new Error(finish.failure?.message || "the model's answer ended early"), { overflow: isOverflow(finish.failure) });
    }
    return { ...rest, cut: finish.kind === "max-tokens" };
  }

  /**
   * Run one review.
   * @param {object} input
   * @param {object} input.agent  the live agent, held by the caller
   * @param {string} input.name  its name
   * @param {string} input.system
   * @param {{ before: string, after: string }} input.text  what goes around the chat (planner-texts.mjs `reviewText`)
   * @param {{ text: string, tokens: number }[]} input.chat  the agent's messages, in order
   * @param {number} input.forgotten  how many older ones are not in `chat` any more
   * @param {{ name: string, description: string, parameters: object }[]} input.tools
   * @param {(tool: string, args: unknown) => { ok: boolean, whole: boolean, args: object, answer: string, end: object | null }} input.act
   * @param {boolean} input.mustEnd  whether the review needs a call that ends it: every kind but a step's
   * @param {AbortSignal} input.signal
   * @returns {Promise<{ end: object | null, decided: { tool: string, args: object, ok: boolean, answer: string }[], said: string, thought: string[],
   *   shown: { messages: number, dropped: number, tokens: number, window: number }, usage: { input: number, output: number }, requests: number, error: string | null }>}
   *   `thought`: what the planner thought, a text for each request that did, bounded (rules.mjs `withThought`);
   *   never rejects but when `signal` aborts: a review that failed says why in `error`
   */
  return async function review({ agent, name, system, text, chat, forgotten, tools, act, mustEnd, signal }) {
    const outcome = { end: null, decided: [], said: "", thought: [], shown: { messages: 0, dropped: 0, tokens: 0, window: options.plannerWindowTokens }, usage: { input: 0, output: 0 }, requests: 0, error: null };
    const route = routeOf(agent);
    if (!route) return { ...outcome, error: "the agent has no model yet" };
    const limit = timeLimit(options.plannerTimeoutMinutes === null ? null : options.plannerTimeoutMinutes * minuteMs);
    const system_ = { role: "system", content: [{ type: "text", text: system }] };
    const names = tools.map((tool) => tool.name);
    try {
      const { catalog, window: modelWindow } = await modelLimits(ctx.llm, models, { ...route, signal });
      const effort = await effortOf(route, signal);
      const { window, prompt } = promptRoom({ windowTokens: options.plannerWindowTokens, replyTokens: options.plannerReplyTokens, modelWindow });
      const fixed = tokensOf(system) + tokensOf(text.before) + tokensOf(text.after) + toolsTokens(tools, ESTIMATOR);
      /** How much of the room the chat may take: halved when the provider says the prompt was too long. */
      let share = 1;
      const opening = () => {
        const { kept, dropped } = newestThatFit(chat, Math.floor(((prompt / factor) - fixed) * share));
        const body = `${text.before}\n\n${chatText(kept.map((entry) => entry.text), dropped + forgotten)}\n\n${text.after}`;
        outcome.shown = { messages: kept.length, dropped: dropped + forgotten, tokens: Math.round((tokensOf(system) + tokensOf(body) + toolsTokens(tools, ESTIMATOR)) * factor), window };
        return [system_, { role: "user", content: [{ type: "text", text: body }] }];
      };
      const later = [];
      /** Answers in a row that were of no use: cut by the output limit, or with no tool called when one was owed. */
      let useless = 0;
      const again = () => (useless += 1) <= (options.plannerRetries ?? Infinity);
      let rounds = 0;
      /** Whether the review was already kept open for its planner to read what had no effect. Once is enough. */
      let kept = false;
      while (!outcome.end && rounds < MAX_ROUNDS) {
        const messages = [...opening(), ...later];
        const estimated = messages.reduce((sum, message) => sum + tokensOf(message.content.map((block) => block.text ?? block.arguments ?? "").join("")), toolsTokens(tools, ESTIMATOR));
        outcome.requests += 1;
        let answer;
        try {
          answer = await request(agent, { name, route, effort, catalog, messages, tools, signal, limit });
        } catch (error) {
          // Too long with nothing of the chat left to leave out: no other try is shorter.
          if (!error.overflow || !outcome.shown.messages) throw error;
          share /= 2;
          continue;
        }
        const counted = answer.usage ? answer.usage.inputTokens + (answer.usage.cacheReadTokens ?? 0) + (answer.usage.cacheWriteTokens ?? 0) : null;
        outcome.usage.input += counted ?? 0;
        outcome.usage.output += answer.usage?.outputTokens ?? 0;
        factor = factorOf({ estimated, counted }, factor);
        if (answer.cut) {
          // One that thought until its answer was cut shows what it was at.
          outcome.thought = withThought(outcome.thought, thoughtIn(answer.blocks));
          if (again()) continue;
          throw new Error("the planner's answer was cut by the output limit");
        }
        outcome.thought = withThought(outcome.thought, thoughtIn(answer.blocks));
        const calls = answer.blocks.filter((block) => block.type === "tool-call");
        const said = answer.blocks.filter((block) => block.type === "text").map((block) => block.text).join("").trim();
        if (said) outcome.said = outcome.said ? `${outcome.said}\n${said}` : said;
        later.push(createAssistantMessage({ content: answer.blocks, source: { provider: route.provider, model: route.model, ...(answer.replayState === undefined ? {} : { replayState: answer.replayState }) } }));
        if (!calls.length) {
          // Having acted and said no more, a step's review is done; one that still owes a call is told so.
          if ((!mustEnd && outcome.decided.some((item) => item.ok)) || !again()) break;
          later.push({ role: "user", content: [{ type: "text", text: CALL_A_TOOL(names) }] });
          continue;
        }
        useless = 0;
        rounds += 1;
        // A call that ends the review ends it once the others of the same answer have run, in whatever order they came.
        // When something of them had no effect, the planner has to read that first, so the review stays open.
        const keep = !kept;
        let missed = false;
        for (const call of [...calls].sort((a, b) => Number(ENDS.has(a.name)) - Number(ENDS.has(b.name)))) {
          const args = argsOf(call.arguments) ?? {};
          const ends = ENDS.has(call.name) && names.includes(call.name);
          const extra = ends ? notTaken(call.name, args) : "";
          let result;
          if (outcome.end) result = { ok: false, args, answer: "Not run: the review had ended." };
          else if (ends && keep && (missed || extra)) {
            kept = true;
            result = { ok: false, args, answer: READ_FIRST(call.name, missed ? "Something you called before had no effect, or not all of it: read its answer." : extra) };
          } else {
            result = act(call.name, call.arguments);
            missed ||= !result.whole;
            outcome.end = result.end ?? null;
          }
          outcome.decided.push({ tool: call.name, args: result.args, ok: result.ok, answer: result.answer });
          later.push(createToolResultMessage({ callId: call.id, content: [{ type: "text", text: result.answer }], isError: !result.ok }));
        }
      }
      if (!outcome.end && (mustEnd || !outcome.decided.some((item) => item.ok))) outcome.error = mustEnd ? "it did not decide" : "it called none of its tools";
    } catch (error) {
      signal.throwIfAborted();
      outcome.error = String(error?.message ?? error).replace(/\s+/g, " ").slice(0, 300);
    }
    return outcome;
  };
}
