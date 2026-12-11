// The cost-accounting feature's Cordis plugin, at the root. Around every model request (`llm/stream`) it gives the
// request an id the gateway's report carries (the `usageId` request field, set as the request's headers are built:
// the adapter hands that hook a new object naming the session, purpose, route, and model, so a request's id is
// found by those, the oldest first),
// holds the answer's end until it has asked the host what the provider reported for that id, and records the
// request in the session's log (`plugin:littlewhale/cost-accounting`, `kind: "request"`) before the answer is
// logged: its tokens and cost as rules.mjs reckons them. A session's records fold into a session projection, so a
// continued session keeps its totals. When a subagent's turn ends, what it used since it last ended is carried to its
// parent's log (`kind: "child"`), under `childCostToParent`. The command `cost` gives the totals of the live sessions
// and the node.
import { randomUUID } from "node:crypto";
import { catalogModelPrices, importDsh } from "../../runtime/dsh.mjs";
import { addTotals, applyCost, emptyFold, isEmpty, isNothing, noTotals, priceOf, RECORD, requestRecord, runtimeTokens, subtractTotals } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-cost-accounting";

/** The bridge (request fields, the host's reports, the command), the live agents, and session projections. */
export const inject = ["littlewhale", "agents", "sessionProjections"];

/** The text of an answer's text and reasoning parts, for the token budget's estimate of a request nobody counted. */
const ANSWER_CHUNKS = new Set(["text-delta", "reasoning-delta"]);

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ mode: "tokens" | "tokens-and-price", childToParent: boolean, prices: Record<string, Record<string, object>>, kinds: Record<string, string>, field: string }} config
 */
export async function apply(ctx, config) {
  const { appendPluginRecord } = await importDsh("core/session/lib/index.js");
  const priced = config.mode === "tokens-and-price";
  const folds = await ctx.sessionProjections.register({
    key: "littlewhaleCostAccounting",
    stateVersion: 1,
    stateSchema: { parse: (value) => (value && typeof value === "object" && value.own && value.total ? value : emptyFold(priced)) },
    init: () => emptyFold(priced),
    apply: applyCost,
  });
  const foldOf = (session) => {
    try {
      return folds.stateOf(session);
    } catch {
      return emptyFold(priced);
    }
  };
  const catalog = (route, model) => {
    const kind = config.kinds?.[route];
    return kind ? (catalogModelPrices(kind)?.get(model) ?? null) : null;
  };

  /** The turn and step each session is in, by session id, as the gateway's labels say. */
  const positions = new Map();
  /** The ids of requests whose headers are not built yet, oldest first, by what the header hook is told of them. */
  const pending = new Map();
  const keyOf = (request) => `${String(request.sessionId)}\n${request.purpose ?? ""}\n${request.provider ?? ""}\n${request.model ?? ""}`;
  const forget = (key, id) => {
    const ids = pending.get(key);
    const index = ids?.indexOf(id) ?? -1;
    if (index >= 0) ids.splice(index, 1);
    if (ids && !ids.length) pending.delete(key);
  };

  const record = (session, data) => {
    try {
      appendPluginRecord(session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-cost-accounting: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };

  /** The token budget's estimate of a request and its answer, when that feature is mounted. */
  const estimateOf = (agent, request, answer) => {
    const budget = ctx.get("littlewhaleTokenBudget");
    if (!budget || !agent) return null;
    try {
      const output = answer ? budget.price(agent, [{ role: "assistant", content: [{ type: "text", text: answer }] }]) : 0;
      return { input: budget.price(agent, request.messages ?? []), output };
    } catch {
      return null;
    }
  };

  /** Record one request once its answer has been read. */
  async function account(request, id, counted, answer, wait) {
    let reported = null;
    try {
      reported = await ctx.littlewhale.hostRequest("usage", { id, wait });
    } catch {
      reported = null;
    }
    const sessionId = String(request.sessionId);
    const agent = ctx.agents.get(request.sessionId);
    if (!agent?.session) return;
    const route = { provider: String(request.provider ?? reported?.route ?? ""), model: String(request.model ?? reported?.model ?? "") };
    const position = positions.get(sessionId);
    const data = requestRecord({
      mode: config.mode,
      route,
      reported: reported?.usage ?? null,
      counted,
      estimate: reported?.usage || !isEmpty(runtimeTokens(counted)) ? null : estimateOf(agent, request, answer),
      price: priced ? priceOf(route, { prices: config.prices, catalog }) : null,
      at: { turn: position?.turn ?? null, step: position?.step ?? null, purpose: request.purpose ?? null },
    });
    record(agent.session, data);
  }

  ctx.on("llm/stream", (request, next) => {
    if (request?.sessionId === undefined) return next();
    const id = randomUUID();
    const key = keyOf(request);
    if (!pending.has(key)) pending.set(key, []);
    pending.get(key).push(id);
    const stream = next();
    return (async function* measured() {
      let counted = null;
      let finish = null;
      let answer = "";
      let failure = null;
      try {
        for await (const chunk of stream) {
          if (chunk?.type === "usage") counted = chunk.usage;
          else if (ANSWER_CHUNKS.has(chunk?.type)) answer += chunk.text ?? "";
          if (chunk?.type === "finish") {
            // The answer's end waits until the request is recorded, so the record comes before the answer's.
            finish = chunk;
            continue;
          }
          yield chunk;
        }
      } catch (error) {
        failure = error;
      }
      forget(key, id);
      await account(request, id, counted, answer, true).catch(() => {});
      if (failure) throw failure;
      if (finish) yield finish;
    })();
  });

  // The id reaches the gateway as a request field, set just before this request's headers take the fields.
  ctx.on(
    "llm-pi-ai/request-headers",
    (request, headers, next) => {
      if (request.sessionId !== undefined) {
        const id = pending.get(keyOf(request))?.[0];
        if (id) {
          forget(keyOf(request), id);
          ctx.littlewhale.request(String(request.sessionId), { [config.field]: id });
        }
      }
      return next();
    },
    { prepend: true },
  );

  ctx.on("session/event", (session, event) => {
    const id = String(session.id);
    if (event?.type === "step/start") positions.set(id, { turn: event.data.turn, step: event.data.step });
    if (event?.type !== "turn/end") return;
    const parentId = session.header?.parentSession;
    if (!parentId) return;
    const parent = ctx.agents.get(parentId)?.session;
    if (!parent) return;
    // What the child and its own children used since it last ended; counted in the parent's total only under
    // childCostToParent, and in the node's always.
    const mine = foldOf(session).all;
    const carried = foldOf(parent).children[id] ?? noTotals(priced);
    const added = subtractTotals(mine, carried);
    if (!isNothing(added)) record(parent, { kind: "child", child: id, added, inParent: config.childToParent });
  });
  ctx.on("session/disposed", (session) => positions.delete(String(session?.id)));

  ctx.littlewhale.command("cost", () => {
    const sessions = ctx.agents.list().map((agent) => {
      const fold = foldOf(agent.session);
      return { session: String(agent.session.id), parent: agent.session.header?.parentSession ?? null, own: fold.own, children: fold.children, total: fold.total, all: fold.all };
    });
    // The node used what its top sessions and everything below them used: a child still live and not yet carried
    // to its parent is counted on its own.
    let node = noTotals(priced);
    for (const entry of sessions) {
      const parent = sessions.find((other) => other.session === entry.parent);
      if (!parent) node = addTotals(node, entry.all);
      else node = addTotals(node, subtractTotals(entry.all, parent.children[entry.session] ?? noTotals(priced)));
    }
    return { node, sessions };
  });
}
