// The scheduling feature's Cordis plugin, at the root of a node. The engine's host keeps the schedules and, when
// one is due for a session of this node, sends the `scheduling-fire` command: the plugin puts the firing's message
// in that agent's queue, as a turn of its own after any turn running now, and follows the turn that takes it up.
// That turn is unattended: ask_user_question is refused, and under `read-only-web-mcp` only web search and MCP
// tools are offered (the gateway transform, transforms.mjs) or run. When the turn ends the plugin tells the host
// (`schedule-done`), which delivers the next occurrence only then, so two runs of one schedule never overlap.
import { importDsh } from "../../runtime/dsh.mjs";
import { keptUnattended, NO_USER_TEXT, unattendedToolText } from "./rules.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-scheduling";

/** The bridge and the live agents. */
export const inject = ["littlewhale", "agents"];

/** The source of a firing's message. */
export const SOURCE_KIND = "littlewhale-scheduling";

/** How a turn's end reads in a run's history. */
function runStatus(reason) {
  if (reason?.kind === "completed") return "completed";
  if (reason?.kind === "aborted") return "stopped";
  return String(reason?.kind ?? "error");
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ unattendedTools: string }} config
 */
export async function apply(ctx, config) {
  const { createUserMessage } = await importDsh("llm/llm/lib/index.js");
  /** Firings queued and not yet taken up, by message id. */
  const queued = new Map();
  /** The firing of each session's running turn, by session id. */
  const running = new Map();
  const narrowed = config.unattendedTools === "read-only-web-mcp";

  const stop = ctx.littlewhale.command("scheduling-fire", ({ session, id, scheduledAt, text } = {}) => {
    const agent = ctx.agents.get(String(session ?? ""));
    if (!agent) throw Object.assign(new Error(`No live agent has the session "${session}".`), { code: "UNKNOWN_SESSION" });
    const message = createUserMessage({ content: [{ type: "text", text: String(text) }], source: { kind: SOURCE_KIND, summary: `Scheduled task ${id}` } });
    queued.set(String(message.id), { id, scheduledAt });
    agent.followup(message);
    return { queued: true };
  });
  ctx.effect(() => stop, "littlewhale-scheduling.command");

  ctx.on("session/event", (session, event) => {
    if (!session || !event) return;
    const sessionId = String(session.id);
    if (event.type === "user/message") {
      const firing = queued.get(String(event.data?.id));
      if (firing) {
        queued.delete(String(event.data.id));
        running.set(sessionId, firing);
      }
    } else if (event.type === "turn/end") {
      const firing = running.get(sessionId);
      if (!firing) return;
      running.delete(sessionId);
      ctx.littlewhale.emit("schedule-done", { id: firing.id, scheduledAt: firing.scheduledAt, status: runStatus(event.data?.reason) });
    }
  });
  ctx.on("agent/disposed", ({ agent }) => running.delete(String(agent?.session?.id)));

  ctx.on("tools/pre-execute", (exec, next) => {
    if (!exec.agent || !running.has(String(exec.agent.session.id))) return next();
    if (exec.name === "ask_user_question") return { kind: "deny", reason: NO_USER_TEXT };
    if (narrowed && !keptUnattended(exec.name)) return { kind: "deny", reason: unattendedToolText(exec.name) };
    return next();
  });

  if (narrowed) {
    ctx.on("llm/stream", (options, next) => {
      if (options?.purpose === undefined && options?.sessionId !== undefined && running.has(String(options.sessionId))) ctx.littlewhale.request(String(options.sessionId), { [FIELD]: true });
      return next();
    });
  }
}
