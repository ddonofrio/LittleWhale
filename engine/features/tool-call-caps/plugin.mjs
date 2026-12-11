// The tool-call-caps feature's Cordis plugin, at the root, so it sees every agent. Per agent and turn it counts the
// calls each cap lets through (`tools/pre-execute`), refuses a call past its cap with the cap's text and, for a cap
// that ends in a final answer, asks step-limit for the final pass. It also follows each step: the number of calls
// in the model's answer (`session/event`), whether one ran (`tools/execute`); after the last call of a step that ran
// none (`tools/post-execute`), a run of `maxFruitlessSteps` such steps appends Unsloth Studio's budget notice to
// that result and forces the final pass. The final pass is step-limit's, reached through `littlewhaleFinalPass`.
import { BUDGET_EXHAUSTED_NUDGE } from "../step-limit/rule.mjs";
import { decide, fruitlessForcesFinal, nextFruitless } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-call-caps";

/** step-limit's final pass. */
export const inject = ["littlewhaleFinalPass"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ toolCaps: { tools: string[], max: number, then: string }[], maxFruitlessSteps: number | null }} config
 */
export function apply(ctx, config) {
  const caps = config.toolCaps ?? [];
  /** Per session: the turn, the calls each cap let through, the fruitless run, and the current step's calls. */
  const agents = new Map();
  const of = (exec) => (exec.parent === undefined && exec.agent ? agents.get(String(exec.agent.session.id)) : undefined);

  ctx.on("agent/pre-step", (payload, next) => {
    const id = String(payload.agent.session.id);
    let entry = agents.get(id);
    if (!entry || entry.turn !== payload.turn) {
      entry = { turn: payload.turn, counts: caps.map(() => 0), fruitless: 0 };
      agents.set(id, entry);
    }
    Object.assign(entry, { calls: 0, committed: 0, ran: false });
    return next();
  });

  ctx.on("session/event", (session, event) => {
    if (event.type !== "assistant/message") return;
    const entry = agents.get(String(session.id));
    if (entry) entry.calls = (event.data?.message?.content ?? []).filter((block) => block?.type === "tool-call").length;
  });

  ctx.on("tools/pre-execute", async (exec, next) => {
    const entry = of(exec);
    if (!entry) return next();
    const decision = decide(caps, entry.counts, exec.name);
    if (decision.kind === "deny") {
      if (decision.finalAnswer) ctx.littlewhaleFinalPass.force(exec.agent);
      return { kind: "deny", reason: decision.reason };
    }
    const gate = await next();
    if (decision.cap >= 0 && gate.kind === "allow") entry.counts[decision.cap] += 1;
    return gate;
  });

  ctx.on("tools/execute", (exec, next) => {
    const entry = of(exec);
    if (entry) entry.ran = true;
    return next();
  });

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    const entry = of(exec);
    if (!entry) return decision;
    entry.committed += 1;
    if (entry.committed !== entry.calls) return decision;
    entry.fruitless = nextFruitless(entry.fruitless, { calls: entry.calls, ran: entry.ran });
    if (!fruitlessForcesFinal(entry.fruitless, config.maxFruitlessSteps)) return decision;
    entry.fruitless = 0;
    ctx.littlewhaleFinalPass.force(exec.agent);
    if (decision.kind !== "accept") return decision;
    const content = decision.content ?? result.content ?? [];
    return { ...decision, content: [...content, { type: "text", text: `\n\n${BUDGET_EXHAUSTED_NUDGE}` }] };
  });

  ctx.on("agent/disposed", ({ agent }) => agents.delete(String(agent.session.id)));
}
