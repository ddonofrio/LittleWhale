// The client-tools feature's Cordis plugin, in the preset of each agent offered a client's tool. It registers each
// tool with the client's description and parameters, and hands each call to the host over the bridge (`client-tool`),
// which shows it to the client as an `interaction` of kind `tool` (host/node.mjs). Under round-trip the call waits
// for the answer, which becomes its result, up to the time-out the host keeps, and an answer marked `finalAnswer` makes
// the agent's next request the step-limit feature's final pass; under end-turn the call ends the turn
// at once, and the answer, whenever it comes, is given to the agent with its next step. A call stopped while it waits
// withdraws its interaction. State is per agent session, dropped with the session.
import { importDsh } from "../../runtime/dsh.mjs";
import { CANCELLED_TEXT, handedText, resultMessage, timeoutText, UNAVAILABLE_TEXT } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-client-tools";

/** The tool registry, and the bridge to the host, which reaches the client. */
export const inject = ["tools", "littlewhale"];

/** The source kind of the message that gives an agent an end-turn call's result. */
export const SOURCE_KIND = "littlewhale:client-tool-result";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ mode: "end-turn" | "round-trip", timeoutSeconds: number, tools: { name: string, description: string, parameters: object }[] }} config
 */
export async function apply(ctx, config) {
  const { HarnessError, createUserMessage } = await importDsh("llm/llm/lib/index.js");
  const bridge = ctx.littlewhale;
  /** End-turn answers waiting for their agent's next step, by session id. */
  const waiting = new Map();
  /** Tools the runtime refused to register, told to the user at the first model request. */
  const untold = [];

  /** Ask the host to hand a call to the client; resolves with the client's outcome. */
  const handOver = (tool, args, exec) =>
    bridge.hostRequest("client-tool", {
      key: String(exec.callId),
      session: exec.agent ? String(exec.agent.session.id) : null,
      tool,
      call: String(exec.callId),
      arguments: args,
      expiresAfter: config.mode === "round-trip" ? config.timeoutSeconds : null,
    });

  for (const tool of config.tools) {
    const definition = {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
      async execute(args, exec) {
        if (config.mode === "end-turn") {
          const session = exec.agent ? String(exec.agent.session.id) : null;
          handOver(tool.name, args, exec).then(
            (outcome) => {
              if (outcome?.outcome !== "answered" || !session) return;
              waiting.set(session, [...(waiting.get(session) ?? []), { tool: tool.name, call: String(exec.callId), text: outcome.text, error: outcome.error }]);
            },
            () => {},
          );
          exec.concludeTurn();
          return handedText(tool.name);
        }
        const onAbort = () => bridge.emit("client-tool-close", { key: String(exec.callId) });
        exec.signal?.addEventListener("abort", onAbort, { once: true });
        try {
          const outcome = await handOver(tool.name, args, exec);
          // The client says tool use is over for this turn: the agent's next request is the final pass (step-limit's
          // service, looked up when needed, so that nothing waits for it). The step's other calls still run.
          if (outcome?.outcome === "answered" && outcome.finalAnswer && exec.agent) ctx.get("littlewhaleFinalPass")?.force(exec.agent);
          if (outcome?.outcome === "answered") {
            if (outcome.error) throw new HarnessError(outcome.text || "The client's tool failed.", "CLIENT_TOOL_FAILED");
            return outcome.text;
          }
          if (outcome?.outcome === "expired") return timeoutText(tool.name, config.timeoutSeconds);
          if (outcome?.outcome === "unavailable") throw new HarnessError(UNAVAILABLE_TEXT, "NO_CLIENT");
          throw new HarnessError(CANCELLED_TEXT, "CANCELLED");
        } finally {
          exec.signal?.removeEventListener("abort", onAbort);
        }
      },
    };
    try {
      ctx.tools.register(definition);
    } catch (error) {
      untold.push(`The client tool ${tool.name} is not offered: the runtime refused its declaration: ${error?.message ?? error}`);
    }
  }

  ctx.on("agent/request", (payload, next) => {
    for (const text of untold.splice(0)) bridge.emit("notice", { level: "warn", feature: "client-tools", text });
    return next();
  });

  // An end-turn call's answer is given to its agent at the agent's next step, after what started that step.
  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    if (decision.kind === "reject" || payload.signal?.aborted) return decision;
    const session = String(payload.agent.session.id);
    const results = waiting.get(session);
    if (!results?.length) return decision;
    waiting.delete(session);
    const messages = results.map((result) => {
      const text = resultMessage(result);
      return createUserMessage({ content: [{ type: "text", text }], source: { kind: SOURCE_KIND, form: "snapshot", sections: [{ name: SOURCE_KIND, text }] } });
    });
    return { ...decision, messages: [...decision.messages, ...messages] };
  });
  ctx.on("session/disposed", (session) => waiting.delete(String(session?.id)));
}
