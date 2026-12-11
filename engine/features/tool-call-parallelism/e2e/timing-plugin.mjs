// A test plugin that slows each tool call down and records when it ran: around every call (`tools/execute`) it
// waits the delay its config gives the call's `file_path` (or `defaultMs`), then runs it. The command
// `tool-timing` answers `[{ session, callId, name, start, end }]`, so a test can see which calls overlapped.

export const name = "littlewhale-tool-timing-fixture";
export const inject = ["littlewhale", "tools"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ delays?: Record<string, number>, defaultMs?: number }} config
 */
export function apply(ctx, config) {
  const records = [];
  ctx.on("tools/execute", async (exec, next) => {
    const path = typeof exec.arguments?.file_path === "string" ? exec.arguments.file_path : "";
    const delay = config.delays?.[path] ?? config.defaultMs ?? 0;
    const record = { session: exec.agent ? String(exec.agent.session.id) : null, callId: String(exec.callId), name: exec.name, start: Date.now(), end: null };
    records.push(record);
    await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      return await next();
    } finally {
      record.end = Date.now();
    }
  });
  ctx.littlewhale.command("tool-timing", () => records);
}
