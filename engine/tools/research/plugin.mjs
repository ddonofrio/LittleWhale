// The research family's root plugin: it runs research runs. It
// provides `littlewhaleResearch`, whose `start(agent, question)` the tool plugin calls: the run is recorded in the
// agent's session log and starts once the agent is idle, as the agent's maintenance work, so the agent takes no turn
// while it runs and a stop of the agent cancels it. The run (run.mjs) calls the agent's own model directly, one
// request per phase in JSON mode where it asks for JSON, waited for while its provider is away
// (runtime/side-request.mjs); searches through the engine's backend under the agent's
// website policy; reads pages with DeepSeek Harness's HTTP fetcher, as web_fetch does; asks the user to approve its plan through DeepSeek
// Harness's question service; and records each step. When it ends, the report goes to the client as a `research`
// event and to the agent as a message it reads at its next turn. A node that continues a session continues its
// unfinished run. The client may also start a run with the `research` command.
import { importDsh } from "../../runtime/dsh.mjs";
import { agentName, createSideAsker } from "../../runtime/side-request.mjs";
import { presetOf } from "../../features/provider-connections/agent-models.mjs";
import { conversationContext, promptCharBudget } from "../../features/deep-research-mode/budget.mjs";
import { parseEditedPlan } from "../../features/deep-research-mode/parsing.mjs";
import { currentDateLine, deliveredText, PLAN_QUESTION, planQuestionText } from "../../features/deep-research-mode/prompts.mjs";
import { EMPTY, foldRecord, RECORD, unfinishedRun } from "../../features/deep-research-mode/state.mjs";
import { searchWeb } from "../../features/web-search/backend.mjs";
import { MAX_RESULTS } from "../../features/web-search/search.mjs";
import { MAX_PAGE_CHARS, RunCancelled, runResearch } from "./run.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-research";

/** The bridge, the model service, the agents and their presets, session projections, and questions to the user. */
export const inject = ["littlewhale", "llm", "agents", "agentPresets", "sessionProjections", "userQuestions"];

/** The purpose a run's model requests carry. */
export const PURPOSE = "deep-research";

/** Seconds a search or a page read of a run may take (`toolTimeoutSeconds`, 120 in Studio). */
export const TOOL_TIMEOUT_SECONDS = 120;

/** Seconds before a model call's first output, and between two outputs (`_MODEL_FIRST_OUTPUT_TIMEOUT_SECONDS`, `_MODEL_OUTPUT_IDLE_TIMEOUT_SECONDS`). */
export const MODEL_OUTPUT_TIMEOUT_SECONDS = 120;

/** How many times the plan is asked about when the user's own plan has no usable step. */
const PLAN_ASKS = 3;

/** The reasoning efforts that turn a route's thinking off. */
const OFF_EFFORTS = ["off", "none"];

/** The text of a message's text blocks. */
const textOf = (message) => (Array.isArray(message?.content) ? message.content.filter((block) => block?.type === "text").map((block) => block.text).join("") : typeof message?.content === "string" ? message.content : "");

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ agents: Record<string, { maxSteps: number, maxSources: number, reportMaxTokens: number, approval: boolean, policy: object, settings: object, local: boolean, contextWindow: number | null, instructions: string }> }} config
 */
export async function apply(ctx, config) {
  const [{ createUserMessage }, { appendPluginRecord }, { formatFetchOutput }, { HttpFetchProvider, DEFAULT_USER_AGENT }] = await Promise.all([
    importDsh("llm/llm/lib/index.js"),
    importDsh("core/session/lib/index.js"),
    importDsh("web/tool-web/lib/index.js"),
    importDsh("web/web-fetch-http/lib/index.js"),
  ]);
  const askModel = await createSideAsker(ctx);
  // DeepSeek Harness's fetcher with the limits its web-fetch-http plugin defaults to, which web_fetch uses.
  const fetcher = new HttpFetchProvider({ maxResponseBytes: 5_000_000, maxBodyChars: 100_000, timeoutMs: 30_000, maxRedirects: 5, userAgent: DEFAULT_USER_AGENT });
  const runs = await ctx.sessionProjections.register({
    key: "littlewhaleResearch",
    stateVersion: 1,
    stateSchema: { parse: (value) => (value && Array.isArray(value.runs) ? value : EMPTY) },
    init: () => EMPTY,
    apply: (state, event) => (event?.type === RECORD ? foldRecord(state, event.data) : state),
  });
  /** Sessions whose run is scheduled or under way. */
  const active = new Set();
  /** Sessions whose request of a run is being sent now: the fields the gateway applies to it. */
  const pendingFields = new Map();

  const entryOf = (agent) => config.agents[presetOf(ctx, agent)] ?? null;
  const stateOf = (agent) => {
    try {
      return runs.stateOf(agent.session) ?? EMPTY;
    } catch {
      return EMPTY;
    }
  };
  const record = (agent, data) => {
    try {
      appendPluginRecord(agent.session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-research: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };
  const emit = (data) => {
    try {
      ctx.littlewhale.emit("research", { feature: "deep-research-mode", ...data });
    } catch {
      // The client is told what it can be told; the session log holds the rest.
    }
  };

  // A run's request carries its own fields, set after the rest of the `llm/stream` waterfall so a feature that sets
  // the same fields for every request does not override them.
  ctx.on("llm/stream", (request, next) => {
    const stream = next();
    const session = request?.sessionId === undefined ? null : String(request.sessionId);
    if (request?.purpose === PURPOSE && pendingFields.has(session)) ctx.littlewhale.request(session, pendingFields.get(session));
    return stream;
  });

  /** The route's own effort that turns thinking off, when the adapter lists one. */
  async function offEffort(route, signal) {
    try {
      const efforts = (await ctx.llm.resolveModelInfo(route.provider, route.model, signal)).reasoning?.efforts ?? [];
      return efforts.find((effort) => OFF_EFFORTS.includes(effort.id))?.id ?? null;
    } catch {
      return null;
    }
  }

  /** The model's window, from the definition or the adapter's catalog, or null. */
  async function windowOf(entry, route, signal) {
    if (entry.contextWindow) return entry.contextWindow;
    try {
      const info = await ctx.llm.resolveModelInfo(route.provider, route.model, signal);
      return info?.context?.contextWindow ?? info?.contextWindow ?? null;
    } catch {
      return null;
    }
  }

  /** The effects of one run of one agent (run.mjs `RunEffects`). */
  function effectsOf(agent, entry, run, signal, route) {
    const session = String(agent.session.id);
    const check = () => {
      if (signal.aborted) throw new RunCancelled();
    };
    return {
      check,
      record: (data) => record(agent, { run: run.id, ...data }),
      progress: (data) => emit({ session, run: run.id, ...data }),
      async complete({ phase, messages, json, maxTokens, thinking }) {
        check();
        const off = thinking ? null : await offEffort(route, signal);
        const fields = { maxTokens, ...(json ? { responseFormat: { type: "json_object" } } : {}), ...(!thinking && entry.local ? { templateArguments: { enable_thinking: false } } : {}) };
        // Studio's waits, for each attempt: the first output within two minutes, and no two minutes without output after it.
        const limit = {
          start() {
            const watchdog = new AbortController();
            const arm = () => setTimeout(() => watchdog.abort(), MODEL_OUTPUT_TIMEOUT_SECONDS * 1000);
            let timer = arm();
            const stop = () => clearTimeout(timer);
            return {
              signal: watchdog.signal,
              chunk() {
                stop();
                timer = arm();
              },
              stop,
            };
          },
        };
        pendingFields.set(session, fields);
        let answer;
        try {
          answer = await askModel({
            session: agent.session,
            who: `the research of ${agentName(ctx, agent)}`,
            request: {
              provider: route.provider, model: route.model, ...(off ? { reasoningEffort: off } : {}),
              messages: messages.map((message) => (message.role === "system" ? { role: "system", content: [{ type: "text", text: message.text }] } : createUserMessage({ content: [{ type: "text", text: message.text }] }))),
              maxTokens, purpose: PURPOSE,
            },
            signal,
            limit,
          });
        } catch (error) {
          check();
          throw error;
        } finally {
          pendingFields.delete(session);
        }
        const { finish, blocks, expired } = answer;
        if (expired) throw new Error(`The model gave no output for ${MODEL_OUTPUT_TIMEOUT_SECONDS} seconds during ${phase}`);
        if (finish?.kind === "error") throw new Error(finish.failure?.message ?? `The model request failed during ${phase}`);
        if (finish?.kind === "aborted") throw new RunCancelled();
        return {
          text: blocks.filter((block) => block.type === "text").map((block) => block.text).join(""),
          reasoning: blocks.filter((block) => block.type === "reasoning").map((block) => block.text).join(""),
          finish: finish?.kind === "max-tokens" ? "length" : finish?.kind === "stop" ? "stop" : (finish?.kind ?? null),
        };
      },
      async search(query) {
        check();
        return searchWeb({ query, settings: entry.settings, policy: entry.policy, maxResults: MAX_RESULTS, signal: AbortSignal.any([signal, AbortSignal.timeout(TOOL_TIMEOUT_SECONDS * 1000)]) });
      },
      async fetch(url) {
        check();
        try {
          const result = await fetcher.fetch({ url }, AbortSignal.any([signal, AbortSignal.timeout(TOOL_TIMEOUT_SECONDS * 1000)]));
          return { text: formatFetchOutput(result, MAX_PAGE_CHARS), failed: result.statusCode >= 400 };
        } catch (error) {
          check();
          return { text: `Error: ${error?.message ?? error}`, failed: true };
        }
      },
      async approve(plan) {
        for (let ask = 0; ask < PLAN_ASKS; ask += 1) {
          check();
          let result;
          try {
            result = await ctx.userQuestions.ask({
              questions: [{ id: PLAN_QUESTION.id, header: PLAN_QUESTION.header, question: planQuestionText(plan), options: [{ label: PLAN_QUESTION.approve }, { label: PLAN_QUESTION.cancel }] }],
              agent,
              signal,
            });
          } catch (error) {
            check();
            if (error?.code === "ASK_CANCELLED") return { decision: "cancel" };
            if (error?.code === "NO_PROVIDER" || error?.code === "DELEGATED_CALLER") return { decision: "unanswerable" };
            throw error;
          }
          const answer = result?.answers?.find((item) => item.id === PLAN_QUESTION.id) ?? result?.answers?.[0];
          const custom = String(answer?.custom ?? "").trim();
          if (custom) {
            try {
              return { decision: "edit", plan: parseEditedPlan(custom, plan.title, entry.maxSteps) };
            } catch {
              continue;
            }
          }
          if (answer?.selected?.includes(PLAN_QUESTION.approve)) return { decision: "approve" };
          return { decision: "cancel" };
        }
        return { decision: "cancel" };
      },
    };
  }

  /** Run an agent's unfinished run to its end, as the agent's maintenance work. */
  async function work(agent, signal) {
    const entry = entryOf(agent);
    const run = unfinishedRun(stateOf(agent));
    if (!entry || !run) return;
    const session = String(agent.session.id);
    const route = agent.model?.current?.() ?? agent.session.requestHeader()?.config ?? null;
    let outcome;
    if (!route?.provider || !route?.model) {
      outcome = { status: "failed", text: "Research failed: the agent has no model to research with.", sources: [] };
    } else {
      const window = await windowOf(entry, route, signal);
      const settings = { ...entry, promptBudget: promptCharBudget(window) };
      emit({ session, run: run.id, phase: "started", question: run.question });
      outcome = await runResearch(run, settings, effectsOf(agent, entry, run, signal, route));
    }
    // A node that closes disposes its agents: the run stays unfinished in the log, for a node that continues it.
    if (signal.aborted && signal.reason?.kind === "disposed") return;
    record(agent, { run: run.id, kind: "finished", status: outcome.status, text: outcome.text, sources: outcome.sources });
    emit({ session, run: run.id, phase: "finished", status: outcome.status, text: outcome.text, sources: outcome.sources });
    agent.inject(createUserMessage({ content: [{ type: "text", text: deliveredText(run.question, outcome.text) }], source: { kind: "littlewhale-research", summary: "Deep Research report" } }));
  }

  /** Start an agent's unfinished run once the agent is idle. */
  function schedule(agent) {
    const session = String(agent.session.id);
    if (active.has(session)) return;
    active.add(session);
    (async () => {
      try {
        for (;;) {
          await agent.whenIdle();
          let task;
          try {
            task = agent.runMaintenance((signal) => work(agent, signal));
          } catch {
            continue;
          }
          await task;
          return;
        }
      } catch (error) {
        process.stderr.write(`littlewhale-research: a run of ${session} stopped: ${error?.message ?? error}\n`);
      } finally {
        active.delete(session);
      }
    })();
  }

  /**
   * Record a new run of an agent and schedule it.
   * @param {object} agent
   * @param {string} question
   * @returns {"started" | "busy" | "unavailable"}
   */
  function start(agent, question) {
    if (!entryOf(agent)) return "unavailable";
    const session = String(agent.session.id);
    if (active.has(session) || unfinishedRun(stateOf(agent))) return "busy";
    const messages = (() => {
      try {
        return agent.session.deriveMessages().map((message) => ({ role: message.role, text: textOf(message) }));
      } catch {
        return [];
      }
    })();
    const id = `research-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    record(agent, {
      run: id, kind: "started", question, context: conversationContext(messages),
      currentDate: currentDateLine(new Date().toLocaleDateString("en-CA")), instructions: entryOf(agent).instructions,
    });
    schedule(agent);
    return "started";
  }

  ctx.provide("littlewhaleResearch", { start });

  // A node that continues a session continues its unfinished run.
  const resume = (agent) => {
    if (entryOf(agent) && agent.session?.header?.origin !== "subagent" && unfinishedRun(stateOf(agent))) schedule(agent);
  };
  ctx.on("agent/created", ({ agent }) => resume(agent));
  for (const agent of ctx.agents.list?.() ?? []) resume(agent);

  const off = ctx.littlewhale.command("research", ({ session, question } = {}) => {
    const agent = ctx.agents.get(String(session ?? ""));
    if (!agent) throw Object.assign(new Error(`No agent of this node runs the session ${session}; pass { session, question }.`), { code: "UNKNOWN_SESSION" });
    const text = String(question ?? "").trim();
    if (!text) throw Object.assign(new Error("A research run needs a question."), { code: "INVALID_REQUEST" });
    const outcome = start(agent, text.slice(0, 2000));
    if (outcome === "unavailable") throw Object.assign(new Error("This agent is not offered deep_research, so it runs no research."), { code: "UNAVAILABLE" });
    return { started: outcome === "started", busy: outcome === "busy" };
  });
  ctx.effect(() => off, "littlewhale-research.command");
}
