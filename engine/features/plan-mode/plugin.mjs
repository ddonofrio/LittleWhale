// The plan-mode feature's Cordis plugin, at the root of a node. It keeps each session's plan mode as records in the
// session's log (`plugin:littlewhale/plan-mode`), folded by a session projection, so the mode survives a resume.
// It answers the client's `plan-mode` command, adds DeepSeek Harness's switch notice to the next step, puts the
// guidance where `planReminder` says (a system prompt section, or a message at the start of each turn), refuses
// under `restrict` what rules.mjs refuses (a tool alias's call as the call of its target it makes), and provides `littlewhalePlanMode`, through which the planning family's
// exit_plan_mode reads the state, saves the plan, and leaves plan mode.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { makeOwnFolder } from "../../own-folder.mjs";
import { callAsDeclared } from "../../definition/arguments.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { ENTERED_TEXT, everyTurnText, foldPlanMode, INACTIVE_SECTION, LEFT_TEXT, planFileName, RECORD, restrictDecision, systemSection } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-plan-mode";

/** The bridge, the session projections, the live agents, the presets, the tool registry, and the system prompt. */
export const inject = ["littlewhale", "sessionProjections", "agents", "agentPresets", "tools", "systemPrompt"];

/** The source of the messages this feature adds: harness notices. */
export const SOURCE = { kind: "littlewhale-plan-mode", form: "notice" };

/** A command's refusal, with a code the host passes on. */
function refusal(message, code) {
  return Object.assign(new Error(message), { code });
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ folder: string, planFolder: string, enforcement: string, reminder: string, choices: string[], table: { options: object, agents: Record<string, object> },
 *   tools: Record<string, { paths: unknown[], readOnly: boolean }>, agents: Record<string, Record<string, object>> }} config
 */
export async function apply(ctx, config) {
  const [{ createUserMessage }, { appendPluginRecord, pluginRecordOf }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const optionsOf = agentOptions(ctx, config.table);
  const states = await ctx.sessionProjections.register({
    key: "littlewhalePlanMode",
    stateVersion: 1,
    stateSchema: { parse: (value) => ({ active: Boolean(value?.active), entered: Boolean(value?.entered), file: typeof value?.file === "string" ? value.file : null }) },
    init: () => ({ active: false, entered: false, file: null }),
    apply: (state, event) => {
      const record = pluginRecordOf(event);
      return record?.type === RECORD ? foldPlanMode(state, record.data) : state;
    },
  });
  const stateOf = (agent) => states.stateOf(agent.session);
  /** Notices waiting for each session's next step, by session id. */
  const notices = new Map();
  /** Sessions whose next step starts a turn, for the every-turn reminder. */
  const turnStarts = new Set();
  const notice = (text) => createUserMessage({ content: [{ type: "text", text }], source: { ...SOURCE, summary: text.split("\n")[0].slice(0, 100) } });

  /**
   * Turn plan mode on or off for an agent's session; returns whether it changed.
   * @param {object} agent
   * @param {boolean} active
   * @param {{ narrate?: boolean }} [options]  narrate: add DeepSeek Harness's switch notice to the next step
   */
  const setMode = (agent, active, { narrate = false } = {}) => {
    if (stateOf(agent).active === active) return false;
    appendPluginRecord(agent.session, RECORD, { kind: "mode", active });
    const id = String(agent.session.id);
    if (narrate) notices.set(id, active ? ENTERED_TEXT : LEFT_TEXT);
    else notices.delete(id);
    return true;
  };

  const stop = ctx.littlewhale.command("plan-mode", ({ session, active, text } = {}) => {
    const agent = ctx.agents.get(String(session ?? ""));
    if (!agent) throw refusal(`No live agent has the session "${session}".`, "UNKNOWN_SESSION");
    if (!optionsOf(agent).planMode) throw refusal("This agent does not have plan mode (planMode is off).", "REFUSED");
    if (typeof active !== "boolean") throw refusal("The plan-mode command takes { session, active: true | false, text? }.", "INVALID_REQUEST");
    const changed = setMode(agent, active, { narrate: true });
    if (active && typeof text === "string" && text.trim()) agent.followup(createUserMessage({ content: [{ type: "text", text: text.trim() }], source: { kind: "user" } }));
    // DeepSeek Harness's command results, packages/plan/plan-mode/src/index.ts.
    const result = active ? "Plan mode on." : changed ? "Plan mode off." : "Plan mode is already inactive.";
    return { session: String(agent.session.id), active: stateOf(agent).active, text: result };
  });
  ctx.effect(() => stop, "littlewhale-plan-mode.command");

  ctx.on("session/event", (session, event) => {
    if (event?.type === "turn/start") turnStarts.add(String(session?.id));
  });
  ctx.on("agent/disposed", ({ agent }) => {
    notices.delete(String(agent?.session?.id));
    turnStarts.delete(String(agent?.session?.id));
  });

  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    const { agent } = payload;
    const id = String(agent.session.id);
    const starting = turnStarts.delete(id);
    if (decision?.kind !== "enter") return decision;
    const added = [];
    const pending = notices.get(id);
    if (pending) {
      notices.delete(id);
      added.push(notice(pending));
    }
    const state = stateOf(agent);
    if (state.active && starting && config.reminder === "every-turn" && optionsOf(agent).planMode) added.push(notice(everyTurnText(config.planFolder, state.file)));
    return added.length ? { ...decision, messages: [...decision.messages, ...added] } : decision;
  });

  if (config.reminder === "system-section") {
    const section = systemSection();
    ctx.systemPrompt.section({
      name: "littlewhale:plan-mode",
      order: ctx.systemPrompt.getSectionOrder("PLAN_POLICY"),
      retirement: INACTIVE_SECTION,
      interpolate: false,
      text: (context) => {
        if (!context?.agent) return "";
        const state = stateOf(context.agent);
        return state.active ? section : state.entered ? INACTIVE_SECTION : "";
      },
    });
  }

  if (config.enforcement === "restrict") {
    ctx.on("tools/pre-execute", (exec, next) => {
      if (!exec.agent || !stateOf(exec.agent).active) return next();
      // A call of a tool declared as another (an alias) is decided as the call of that tool it makes.
      const judged = callAsDeclared(config.agents[presetOf(ctx, exec.agent)] ?? config.tools, exec.name, exec.arguments ?? {});
      const decision = restrictDecision({ tool: judged.name, args: judged.args, declaration: judged.declaration, folder: config.folder, planFolder: config.planFolder });
      return decision.allow ? next() : { kind: "deny", reason: decision.reason };
    });
  }

  ctx.provide("littlewhalePlanMode", {
    /** The review's answers, in order. */
    choices: [...config.choices],
    /** The plan folder, relative to the environment. */
    planFolder: config.planFolder,
    /**
     * Whether an agent's session is in plan mode.
     * @param {object} agent
     * @returns {boolean}
     */
    active: (agent) => stateOf(agent).active,
    /**
     * Save a plan to the session's plan file, named on the first save; returns its path relative to the environment.
     * @param {object} agent
     * @param {string} plan
     * @returns {string}
     */
    save(agent, plan) {
      let file = stateOf(agent).file;
      if (!file) {
        file = `${config.planFolder}/${planFileName(Date.now(), plan)}`;
        appendPluginRecord(agent.session, RECORD, { kind: "file", file });
      }
      makeOwnFolder(config.folder, config.planFolder);
      writeFileSync(join(config.folder, file), plan.endsWith("\n") ? plan : `${plan}\n`);
      return file;
    },
    /**
     * Leave plan mode after an approved review; the tool's result says so, so no notice is added.
     * @param {object} agent
     */
    leave: (agent) => setMode(agent, false),
    /**
     * Start the agent's next turn with a message: a notice of this feature, or the user's own words.
     * @param {object} agent
     * @param {string} text
     * @param {{ user?: boolean }} [options]
     */
    followup: (agent, text, { user = false } = {}) => agent.followup(user ? createUserMessage({ content: [{ type: "text", text }], source: { kind: "user" } }) : notice(text)),
  });
}
