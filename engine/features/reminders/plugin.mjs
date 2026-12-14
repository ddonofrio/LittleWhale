// The reminders feature's Cordis plugin, at the root, so it sees every agent. It puts each agent's reminder texts
// before the model at their moments: at the first step of a session (`agent/pre-step`), appended to the person's
// message the step enters, or as a message of its own; and after a call (`tools/post-execute`), where `nudges.noticePlacement` says, for the calls of
// a tool that did or did not fail, for the last call of the step after which the step limit warns that steps are
// few, and for the first call after which the context is over a rule's share of the window. To know when steps are
// few it counts steps as the step limit does, with that feature's own rule (../step-limit/rule.mjs); to measure the
// context it asks the token budget (`littlewhaleTokenBudget`), when it is mounted. State is per session, kept in the
// closure, dropped on `agent/disposed`.
import { importDsh } from "../../runtime/dsh.mjs";
import { isNoticeResult, resultText, withNotice } from "../nudges/notices.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { enterStep, limitsOf, startTurn, stepsLeftDue } from "../step-limit/rule.mjs";
import { isFailed, overShare, reminderText, rulesAt } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-reminders";

/** The preset registry, to know whose reminders apply. */
export const inject = ["agentPresets"];

/** The source of a reminder placed as a message of its own. */
const SOURCE = { kind: "littlewhale-reminder", form: "notice" };

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ rules: import("./rules.mjs").Reminder[], agents: Record<string, import("./rules.mjs").Reminder[]>, placement: "tool-result" | "user-message",
 *   steps: { options: import("../step-limit/rule.mjs").Limits, agents: import("../step-limit/rule.mjs").AgentLimits } | null }} config
 */
export async function apply(ctx, config) {
  const { createUserMessage } = await importDsh("llm/llm/lib/index.js");
  const message = (text) => createUserMessage({ content: [{ type: "text", text }], source: { ...SOURCE, summary: text.split("\n")[0].slice(0, 100) } });

  /**
   * Per session: the agent's rules and preset, whether its start was handled, the context-over rules already sent,
   * and the step limit's count (its limits, turn state, the step's calls, and how many have been committed).
   */
  const sessions = new Map();
  const entryOf = (agent) => {
    const id = String(agent.session.id);
    let entry = sessions.get(id);
    if (!entry) {
      const preset = presetOf(ctx, agent);
      entry = { preset, rules: (preset && config.agents[preset]) || config.rules, started: false, sent: new Set(), steps: null };
      sessions.set(id, entry);
    }
    return entry;
  };
  ctx.on("agent/disposed", ({ agent }) => sessions.delete(String(agent.session.id)));

  ctx.on("agent/pre-step", async (payload, next) => {
    const entry = entryOf(payload.agent);
    if (config.steps && entry.rules.some((rule) => rule.when === "steps-left")) {
      if (!entry.steps || entry.steps.state.turn !== payload.turn) {
        const limits = limitsOf(config.steps.options, config.steps.agents, entry.preset);
        entry.steps = { limits, state: startTurn(limits, payload.turn), calls: 0, committed: 0 };
      }
      entry.steps.state = enterStep(entry.steps.limits, entry.steps.state, payload.step).state;
      entry.steps.calls = 0;
      entry.steps.committed = 0;
    }
    const decision = await next();
    if (entry.started || decision.kind !== "enter") return decision;
    entry.started = true;
    // A session that already has an answer started before: it was resumed.
    if (payload.agent.session.deriveMessages().some((item) => item.role === "assistant")) return decision;
    const text = reminderText(rulesAt(entry.rules, "session-start"));
    if (!text) return decision;
    const messages = [...decision.messages];
    const last = messages.findLastIndex((item) => item.source?.kind === "user");
    if (last >= 0) messages[last] = createUserMessage({ content: [...messages[last].content, { type: "text", text: `\n\n${text}` }], source: messages[last].source });
    else messages.push(message(text));
    return { ...decision, messages };
  });

  // The number of tool calls in each step, from the model's answer, which is logged before its calls run.
  ctx.on("session/event", (session, event) => {
    if (event.type !== "assistant/message") return;
    const entry = sessions.get(String(session.id));
    if (entry?.steps) entry.steps.calls = (event.data?.message?.content ?? []).filter((block) => block?.type === "tool-call").length;
  });

  ctx.on("tools/pre-execute", async (exec, next) => {
    const entry = exec.parent === undefined && exec.agent ? sessions.get(String(exec.agent.session.id)) : undefined;
    if (entry?.steps) entry.steps.state.called = true;
    return next();
  });

  ctx.on("tools/execute", async (exec, next) => {
    const entry = exec.parent === undefined && exec.agent ? sessions.get(String(exec.agent.session.id)) : undefined;
    if (entry?.steps) entry.steps.state.ran = true;
    return next();
  });

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    const agent = exec.agent;
    if (!agent || exec.parent !== undefined) return decision;
    const entry = sessions.get(String(agent.session.id));
    if (!entry || !entry.rules.length) return decision;
    const due = [];
    // A harness notice in place of a result, such as a skipped repeat, is neither a call that ran nor one that failed.
    if (!isNoticeResult(result)) due.push(...rulesAt(entry.rules, isFailed(result) ? "after-tool-error" : "after-tool", { tool: exec.name }));
    if (entry.steps) {
      entry.steps.committed += 1;
      if (entry.steps.committed === entry.steps.calls && stepsLeftDue(entry.steps.limits, entry.steps.state) !== null) {
        entry.steps.state = { ...entry.steps.state, noticed: true };
        due.push(...rulesAt(entry.rules, "steps-left"));
      }
    }
    const waiting = entry.rules.filter((rule) => rule.when === "context-over" && !entry.sent.has(rule));
    const budget = waiting.length ? ctx.get("littlewhaleTokenBudget") : null;
    if (budget) {
      try {
        const { window } = await budget.limits(agent);
        const entering = [{ role: "tool", content: [{ type: "text", text: resultText(decision, result) }] }];
        const { measured } = budget.measure(agent, { entering });
        for (const rule of waiting) {
          if (!overShare({ measured, window, percent: rule.percent })) continue;
          entry.sent.add(rule);
          due.push(rule);
        }
      } catch (error) {
        process.stderr.write(`littlewhale-reminders: could not measure the context: ${error?.message ?? error}\n`);
      }
    }
    const text = reminderText(due);
    if (!text) return decision;
    return withNotice({ decision, result, text: `\n\n${text}`, placement: config.placement, message });
  });
}
