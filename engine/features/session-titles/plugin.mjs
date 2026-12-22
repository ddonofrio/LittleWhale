// The session-titles feature's Cordis plugin, at the root, beside DeepSeek Harness's title service. It titles a
// subagent's session after what it was launched to do (rules.mjs `childTitle`), from the agents registry, when the
// subagent's first turn starts. Under `deferred`, at the end of each turn of a root session still on its fallback
// title, it asks Kilo Code's rule whether a title is worth a request (`shouldTitle`) and, if so, sends one to the
// auxiliary model (or the agent's own) without holding the turn up, and writes the cleaned answer as the session's
// title. A session's title input is folded from its log by a session projection; the attempts are counted in memory.
import { importDsh } from "../../runtime/dsh.mjs";
import { agentName, createSideAsker, timeLimit } from "../../runtime/side-request.mjs";
import { childTitle, cleanTitle, emptyInput, foldInput, MAX_ATTEMPTS, shouldTitle, titleRequest } from "./rules.mjs";
import { TITLE_SYSTEM } from "./texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-session-titles";

/** The model runtime, the live agents, session projections, and DeepSeek Harness's title service. */
export const inject = ["llm", "agents", "sessionProjections", "sessionTitle"];

/** The provider id this plugin's titles are recorded under. */
export const PROVIDER_ID = "littlewhale-session-titles";

/** The purpose a title request is labelled with, as DeepSeek Harness's own title requests are. */
export const PURPOSE = "session-title";

/** A ceiling on a deferred title's answer, against a model that thinks at length; DeepSeek Harness's for its titles. */
export const TITLE_MAX_TOKENS = 4096;

/**
 * The longest a deferred title's answer may take, in milliseconds; DeepSeek Harness's for its titles. The time its
 * provider is away does not count.
 */
export const TITLE_TIMEOUT_MS = 60_000;

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ mode: "first-prompt" | "deferred", route: { provider: string, model: string } | null }} config
 */
export async function apply(ctx, config) {
  const askModel = await createSideAsker(ctx);
  const { normalizeSessionTitle } = await importDsh("session/session-title/lib/index.js");
  const inputs = await ctx.sessionProjections.register({
    key: "littlewhaleTitleInput",
    stateVersion: 1,
    stateSchema: { parse: (value) => (value && typeof value === "object" && Array.isArray(value.recent) ? value : emptyInput()) },
    init: () => emptyInput(),
    apply: foldInput,
  });
  /** Title requests made, by session. */
  const attempts = new Map();
  /** Sessions with a title request under way, each with what ends it: one whose provider is away may wait for long. */
  const running = new Map();
  ctx.effect(() => () => {
    for (const stop of running.values()) stop.abort();
  }, "littlewhale-session-titles.requests");

  const append = (session, title, messageSeqs, model) => {
    session.append("session/title", { title, messageSeqs, source: { kind: "provider", provider: PROVIDER_ID, ...(model ? { model } : {}) } });
  };

  /** A subagent's session is titled once, when its first turn starts. */
  const titleChild = (session) => {
    if (ctx.sessionTitle.get(session) !== undefined) return;
    const registry = ctx.get("littlewhaleAgents");
    const instance = registry?.instanceOf(String(session.id));
    if (!instance?.label) return;
    const agentName = registry.agents?.[instance.agentId]?.name ?? instance.agentId;
    const title = normalizeSessionTitle(childTitle(instance.label, agentName), Number.MAX_SAFE_INTEGER);
    if (title) append(session, title, [], null);
  };

  /** Write a deferred title for a root session, if Kilo Code's rule says it is time. */
  async function titleLater(session) {
    const id = String(session.id);
    if (running.has(id)) return;
    const current = ctx.sessionTitle.get(session);
    if (current && current.source.kind !== "fallback") return;
    let input;
    try {
      input = inputs.stateOf(session);
    } catch {
      return;
    }
    const used = attempts.get(id) ?? 0;
    if (!shouldTitle(input, used)) return;
    attempts.set(id, used + 1);
    const agent = ctx.agents.get(session.id);
    const route = config.route ?? agent?.model?.current?.() ?? null;
    if (!route) return;
    const stop = new AbortController();
    const { signal } = stop;
    running.set(id, stop);
    try {
      const messages = [
        { role: "system", content: [{ type: "text", text: TITLE_SYSTEM }] },
        { role: "user", content: [{ type: "text", text: titleRequest(input) }] },
      ];
      const { finish, blocks } = await askModel({
        session,
        who: `the title of ${agentName(ctx, agent)}'s conversation`,
        request: { provider: route.provider, model: route.model, messages, maxTokens: TITLE_MAX_TOKENS, purpose: PURPOSE },
        signal,
        limit: timeLimit(TITLE_TIMEOUT_MS),
      });
      if (finish.kind !== "stop") return;
      const text = blocks.filter((block) => block.type === "text").map((block) => block.text).join("");
      const cleaned = cleanTitle(text);
      const title = cleaned ? normalizeSessionTitle(cleaned, Number.MAX_SAFE_INTEGER) : "";
      if (!title || signal.aborted) return;
      // A title the user or another source gave meanwhile stands.
      const now = ctx.sessionTitle.get(session);
      if (now && now.source.kind !== "fallback") return;
      if (ctx.agents.get(session.id)?.session !== session) return;
      append(session, title, input.recent.map((message) => message.seq), { provider: route.provider, model: route.model });
    } catch (error) {
      if (!signal.aborted) process.stderr.write(`littlewhale-session-titles: a title request failed (${attempts.get(id)} of ${MAX_ATTEMPTS}): ${error?.message ?? error}\n`);
    } finally {
      running.delete(id);
    }
  }

  ctx.on("session/event", (session, event) => {
    if (event?.type === "turn/start" && session.header?.origin === "subagent") {
      // A session takes no append while it tells its observers of one.
      setImmediate(() => {
        try {
          titleChild(session);
        } catch (error) {
          process.stderr.write(`littlewhale-session-titles: could not title a subagent's session: ${error?.message ?? error}\n`);
        }
      });
      return;
    }
    if (config.mode !== "deferred" || event?.type !== "turn/end" || session.header?.parentSession || session.header?.origin === "subagent") return;
    // After the turn's end is logged, so the title request never holds the turn up.
    setImmediate(() => void titleLater(session));
  });
  ctx.on("session/disposed", (session) => {
    attempts.delete(String(session?.id));
    running.get(String(session?.id))?.abort();
  });
}
