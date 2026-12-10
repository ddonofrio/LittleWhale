// A test feature's plugin: the first step of a turn that claimed no message (a turn woken by a message that was
// taken out again, such as a job notice turn-lifecycle holds) waits until a prompt of the user reaches the agent, or
// a second has passed. It makes the window in which a send lands in such a turn wide enough to hit every time.
export const name = "littlewhale-hold-empty-turn";

/** How long the hold lasts at most, in milliseconds. */
export const HOLD_MS = 1000;

/** @param {import("@deepseek-ai/cordis").Context} ctx */
export function apply(ctx) {
  const waiting = new Map();
  ctx.on("agent/inbox/inserted", ({ agent, message }) => {
    if (message?.source?.kind !== "user") return;
    waiting.get(String(agent.session.id))?.();
  });
  ctx.on("agent/pre-step", async (payload, next) => {
    if (payload.step !== 1 || payload.messages.length > 0) return next();
    const session = String(payload.agent.session.id);
    if (payload.agent.inbox.nextTurn.some((message) => message.source?.kind === "user")) return next();
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, HOLD_MS);
      waiting.set(session, () => {
        clearTimeout(timer);
        resolve();
      });
    });
    waiting.delete(session);
    return next();
  });
}
