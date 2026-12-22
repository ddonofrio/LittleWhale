// The tools of a request that follows a compaction. DeepSeek Harness decides a step's tools before the step's
// compaction runs (agent-loop/src/agent.ts `preStep`: `tools.resolve`, then `agent/pre-step`), and asks again for a
// step after a failed request with the same tools. A tool offered on a condition that a compaction makes true would so
// reach the model one request late, and change the prompt a second time. Here the conditions are asked again right
// before a request whose conversation was rewritten since the one before, which is a request the provider reads anew
// anyway. It changes no condition and sends nothing.
//
// The loop hands the prepared step to `systemPrompt.refreshContext` right before it logs and builds each request, and
// reads the tools from it after. No hook of the loop gives that object, so this plugin wraps that one method of the
// service, at the root, and gives it back when it is unloaded. Each preset's tool executor (tool-surface.mjs) finds
// the tools with `withLateTools`.
import { declarationsOf } from "./surface.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-late-tools";

/** The prompt registry, whose `refreshContext` the loop calls before each request. */
export const inject = ["systemPrompt"];

/** Where Cordis keeps the service itself behind the view of it a context gets. */
const ORIGINAL = Symbol.for("cordis.original");

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export function apply(ctx) {
  /** Per session id, until its step ends: the tools decided again, and the set its calls are looked up in. */
  const decided = new Map();
  const drop = (session) => {
    const id = String(session?.id);
    decided.get(id)?.toolSet.dispose();
    decided.delete(id);
  };

  ctx.effect(() => {
    const service = ctx.systemPrompt[ORIGINAL] ?? ctx.systemPrompt;
    const refresh = service.refreshContext;
    service.refreshContext = function (assembly, context) {
      const late = decided.get(String(context?.session?.id));
      if (late) assembly.tools = late.tools;
      return refresh.call(this, assembly, context);
    };
    return () => {
      service.refreshContext = refresh;
    };
  }, "littlewhale-late-tools.refresh");
  ctx.on("session/event", (session, event) => {
    if (event?.type === "step/end") drop(session);
  });
  ctx.on("session/disposed", drop);

  ctx.provide("littlewhaleLateTools", {
    /** Give the request an agent is about to send these tools, and its calls of this step this set. */
    set(agent, { tools, toolSet }) {
      drop(agent.session);
      decided.set(String(agent.session.id), { tools, toolSet });
    },
    /** The set an agent's calls of this step are looked up in, or undefined while the step's own holds. */
    toolSetOf: (agent) => decided.get(String(agent?.session?.id))?.toolSet,
  });
}

/**
 * A preset's tool executor that decides its agents' tools again before a request whose conversation was rewritten
 * since the agent's last one, and runs that step's calls with them.
 * @param {import("@deepseek-ai/cordis").Context} ctx  the preset's context, with `tools` and `littlewhaleLateTools`
 * @param {object} executor  a DeepSeek Harness ToolExecutor
 * @returns {object}
 */
export function withLateTools(ctx, executor) {
  const late = ctx.littlewhaleLateTools;
  /** Per agent, the generation of its conversation at its last request: DeepSeek Harness counts each rewrite. */
  const generations = new WeakMap();
  // Outermost, so that it sees what a compaction for a model switch, which runs in this hook, removed.
  ctx.on(
    "agent/request",
    async ({ agent, signal }, next) => {
      const config = await next();
      const generation = agent.session.surface.contentGeneration;
      if (generations.get(agent) === generation) return config;
      const toolSet = await ctx.tools.resolve({ agent, modelSelection: agent.model.current(), signal });
      late.set(agent, { tools: declarationsOf(executor.describe(ctx.tools.definitions(agent, toolSet)).schemas), toolSet });
      generations.set(agent, generation);
      return config;
    },
    { prepend: true },
  );
  return {
    ...executor,
    execute: (input) => executor.execute(input.toolSet ? { ...input, toolSet: late.toolSetOf(input.agent) ?? input.toolSet } : input),
  };
}
