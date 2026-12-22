// The conversation-archive feature's Cordis plugin, at the root. It follows every session's log: when a compaction
// replaces a span with a drop's marker or a summary, the span's messages are archived in the knowledge index, one
// document per turn group, in the session's own scope (`conversation:<session>`); after the compaction, the
// transcript is written when the agent keeps one. Before the next step it recalls, once per compaction, the archived
// passages that match the newest message, and puts them before it in a recall block: a message about to enter is
// rewritten before it is logged, one already on the surface is replaced by its copy with the block. It provides
// `littlewhaleArchive` to the compaction features (whether an agent's dropped turns can be searched, where its
// transcript is) and to knowledge_search (its conversation scope). Archiving happens after the log changed, never
// inside the listener; recalls are recorded as `plugin:littlewhale/conversation-archive`.
import { randomBytes } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { makeOwnFolder, OWN_FOLDER } from "../../own-folder.mjs";
import { CONVERSATION_HEADER, NO_ARCHIVE, NO_ROOM, NOTHING_REMOVED, NO_TURNS, renderConversationChunks } from "../../tools/knowledge/texts.mjs";
import { conversationMatchQueries, focusedRanking } from "../../tools/knowledge/retrieval.mjs";
import { groupTurns, isDropMarker, isSummary, isTurnStart, roleOf, textOf } from "../compaction-strategy/surface.mjs";
import { rewriteNodes } from "../compaction-strategy/transaction.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import {
  archivable, chronological, documentName, mergeRecalls, RECALL_RESERVE, recallBlock, recallQueries, recallTopK, renderTurn, searchCost, searchTopK, startsGroup,
  transcriptName, transcriptText, wasCut, withoutRecall,
} from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-conversation-archive";

/** The bridge, the knowledge index, the preset registry, and the agents. */
export const inject = ["littlewhale", "littlewhaleKnowledge", "agentPresets", "agents"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/conversation-archive";

/** The folder of the environment the transcripts are written in. */
export const TRANSCRIPT_FOLDER = OWN_FOLDER;

/** The scope of a session's archive in the knowledge index. */
export const scopeOf = (session) => `conversation:${session}`;

/** Each lexical leg of a recall fetches this many times the passages it wants (Unsloth Studio `_BRANCH_FILTER_OVERFETCH`). */
const OVERFETCH = 4;

/** The event types that carry a message. */
const MESSAGE_EVENTS = new Set(["user/message", "assistant/message", "tool/result", "system/message", "developer/message"]);

/** Whether an event replaced surface nodes. */
const replaces = (event) => event?.surfaceOp && typeof event.surfaceOp === "object" && event.surfaceOp.op === "replace" && Array.isArray(event.sourceEventSeqs);

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> }, folder: string }} config
 */
export async function apply(ctx, config) {
  const [{ createUserMessage }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const knowledge = ctx.littlewhaleKnowledge;
  const optionsOf = agentOptions(ctx, config.table);
  /**
   * Per session id: its session, its message events by seq, the seqs that open a turn group (for turn numbers),
   * the highest turn number an earlier process of the node archived,
   * whether anything was archived (by an earlier process of the node too), whether a compaction ever removed turns,
   * the indexing in flight, whether a recall is due, and its transcript's path.
   */
  const sessions = new Map();
  const stateOf = (session) => {
    const id = String(session.id);
    let state = sessions.get(id);
    if (!state) {
      const before = knowledge.documents(scopeOf(id));
      sessions.set(id, (state = { session, events: new Map(), groupStarts: [], turnsBefore: before.reduce((most, document) => Math.max(most, document.ordinal ?? 0), 0), archived: before.length > 0, compacted: false, indexing: Promise.resolve(), recallDue: false, transcript: null, documents: 0 }));
    }
    state.session = session;
    return state;
  };
  const warn = (message) => process.stderr.write(`littlewhale-conversation-archive: ${message}\n`);
  const messageOf = (state, event) => {
    try {
      return event ? state.session.deriveEventMessage(event) : null;
    } catch {
      return null;
    }
  };
  const searchableFor = (agent) => Boolean(agent) && optionsOf(agent).conversationArchive === "searchable";

  /** Whether a compaction has ever removed turns from an agent's conversation; once true, it stays so. */
  function compactedFor(agent) {
    const state = stateOf(agent.session);
    state.compacted ||= state.archived || wasCut(agent.session.deriveMessages());
    return state.compacted;
  }

  /** The agent's name in the definition, from its preset, for its transcript's file. */
  function agentName(agent) {
    const preset = presetOf(ctx, agent);
    return preset?.startsWith("lw-") ? preset.slice(3) : String(agent.id);
  }

  /** The transcript path of an agent's session, chosen once and never shared by two sessions. */
  function transcriptOf(agent) {
    const state = stateOf(agent.session);
    if (state.transcript) return state.transcript;
    const taken = new Set([...sessions.values()].map((item) => item.transcript).filter(Boolean));
    const base = agentName(agent);
    let path = join(config.folder, TRANSCRIPT_FOLDER, transcriptName(base));
    for (let n = 2; taken.has(path); n += 1) path = join(config.folder, TRANSCRIPT_FOLDER, transcriptName(`${base}-${n}`));
    state.transcript = path;
    return path;
  }

  /** The turn number of a seq: how many turn groups opened up to it, after those archived before a restart. */
  const turnOf = (state, seq) => {
    let count = 0;
    for (const start of state.groupStarts) if (start <= seq) count += 1;
    return state.turnsBefore + Math.max(1, count);
  };

  /** Archive the messages a replacement shadowed, one document per turn group. */
  function archiveSpan(state, event) {
    const items = event.sourceEventSeqs
      .map((seq) => ({ seq, message: messageOf(state, state.events.get(seq)) }))
      .filter((item) => item.message && archivable(item.message));
    if (!items.length) return;
    const documents = [];
    for (const group of groupTurns(items)) {
      const messages = group.map((index) => items[index].message);
      const text = renderTurn(messages);
      if (!text) continue;
      const first = items[group[0]].seq;
      documents.push({ key: `seq-${first}`, name: documentName(messages), text, ordinal: turnOf(state, first) });
    }
    if (!documents.length) return;
    state.archived = true;
    state.documents += documents.length;
    const scope = scopeOf(state.session.id);
    state.indexing = state.indexing.then(() => knowledge.index(scope, documents)).catch((error) => warn(`could not archive ${documents.length} turns: ${error?.message ?? error}`));
  }

  /** Write the agent's transcript: every message of its log but prompts, the dropped ones included, atomically. */
  async function writeTranscript(state, agent) {
    const path = transcriptOf(agent);
    const messages = [...state.events.values()].sort((a, b) => a.seq - b.seq).filter((event) => !replaces(event)).map((event) => messageOf(state, event)).filter(Boolean);
    const folder = join(config.folder, TRANSCRIPT_FOLDER);
    const temp = join(folder, `.${randomBytes(6).toString("hex")}.tmp`);
    try {
      makeOwnFolder(config.folder, TRANSCRIPT_FOLDER);
      await writeFile(temp, transcriptText(agentName(agent), messages));
      // A rename replaces a link planted at the path instead of following it.
      await rename(temp, path);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => {});
      warn(`could not write the transcript ${path}: ${error?.message ?? error}`);
    }
  }

  ctx.on("session/event", (session, event) => {
    if (!session || !event) return;
    const state = stateOf(session);
    if (MESSAGE_EVENTS.has(event.type)) {
      state.events.set(event.seq, event);
      const message = messageOf(state, event);
      if (replaces(event)) {
        const agent = ctx.agents.get(session.id);
        if (agent && searchableFor(agent) && (isDropMarker(message) || isSummary(message))) archiveSpan(state, event);
      } else if (message && startsGroup(message) && !isDropMarker(message)) state.groupStarts.push(event.seq);
      return;
    }
    if (event.type === "plugin:littlewhale/compaction-strategy" && event.data?.changed) {
      const agent = ctx.agents.get(session.id);
      if (!agent || !searchableFor(agent)) return;
      state.recallDue = true;
      if (optionsOf(agent).transcriptFile) state.indexing = state.indexing.then(() => writeTranscript(state, agent));
    }
  });
  ctx.on("session/disposed", (session) => sessions.delete(String(session?.id)));

  /** The room left in an agent's context in tokens, or null when the token budget is not mounted. */
  async function roomOf(agent, entering = []) {
    const budget = ctx.get("littlewhaleTokenBudget");
    if (!budget) return null;
    try {
      const limits = await budget.limits(agent);
      const total = limits.budget ?? limits.window;
      if (!total) return null;
      return total - budget.measure(agent, { entering }).measured;
    } catch {
      return null;
    }
  }

  /** The tokens of a text, as the token budget prices a user message, or four characters a token. */
  const tokensOf = (agent, text) => ctx.get("littlewhaleTokenBudget")?.price(agent, [createUserMessage({ content: [{ type: "text", text }], source: { kind: "user" } })]) ?? Math.ceil(text.length / 4);

  /**
   * The archived passages of a session that best match one query, best first: the identifiers' word hits, then
   * the content words', topped up by words and meaning together (`_candidates`).
   */
  async function recallOne(scope, query, k, signal) {
    const fetch = Math.max(k, k * OVERFETCH);
    const [focused, permissive] = conversationMatchQueries(query).length > 1 ? conversationMatchQueries(query) : [null, conversationMatchQueries(query)[0]];
    const strict = focused ? knowledge.lexical(scope, focused, fetch) : [];
    const loose = permissive ? knowledge.lexical(scope, permissive, fetch) : [];
    let ranked = focusedRanking(strict, loose);
    if (ranked.length < k) {
      const known = new Set(ranked.map((hit) => hit.id));
      ranked = [...ranked, ...(await knowledge.search(scope, query, { topK: k, signal })).filter((hit) => !known.has(hit.id))];
    }
    const top = ranked.slice(0, k);
    const rows = knowledge.chunks(top.map((hit) => hit.id));
    return top.filter((hit) => rows.has(hit.id)).map((hit, rank) => ({ ...rows.get(hit.id), ...hit, rank }));
  }

  /** The passages of a recall or a search, oldest first, for one query and an anchor. */
  async function recall(session, queries, limit, signal) {
    const scope = scopeOf(session);
    if (queries.length === 1) return chronological(await recallOne(scope, queries[0], limit, signal));
    const found = [];
    let held = 0;
    for (const query of queries) {
      const hits = await recallOne(scope, query, Math.ceil(limit / queries.length) + held, signal);
      held += hits.length;
      found.push(hits);
    }
    return mergeRecalls(found, limit);
  }

  const render = (hits) => renderConversationChunks(hits.map((hit) => ({ text: hit.text, source: hit.name, turn: hit.ordinal })));

  /**
   * knowledge_search's conversation scope for an agent: at most what the room left affords, fewer passages until
   * the result fits (`_search_conversation`).
   */
  async function searchText(agent, query, requested, signal) {
    const state = stateOf(agent.session);
    await state.indexing;
    if (!state.archived) return compactedFor(agent) ? NO_ARCHIVE : NOTHING_REMOVED;
    const room = await roomOf(agent);
    let k = searchTopK(requested, room);
    if (k <= 0) return NO_ROOM;
    for (;;) {
      const hits = await recall(agent.session.id, [query], k, signal);
      if (!hits.length) return NO_TURNS;
      const text = render(hits);
      if (room === null || searchCost(text) <= room) return text;
      if (k <= 1) return NO_ROOM;
      k -= 1;
    }
  }

  /** The user's messages of a session's log, oldest first, and the newest turn's position among the step's. */
  function userMessages(state) {
    return [...state.events.values()].sort((a, b) => a.seq - b.seq).filter((event) => !replaces(event)).map((event) => messageOf(state, event)).filter((message) => message && isTurnStart(message));
  }

  ctx.on("agent/pre-step", async (payload, next) => {
    const decision = await next();
    const agent = payload.agent;
    const state = stateOf(agent.session);
    if (!state.recallDue || decision?.kind !== "enter") return decision;
    state.recallDue = false;
    // The compaction's archiving and transcript land before the step that follows it.
    await state.indexing;
    const own = optionsOf(agent);
    if (own.conversationArchive !== "searchable" || !own.autoRecall || !state.archived) return decision;
    // The newest user message: about to enter, or already on the surface (a compaction between tool steps).
    const entering = decision.messages.findLastIndex((message) => isTurnStart(message));
    const earlier = userMessages(state);
    let target = null;
    if (entering >= 0) target = { message: decision.messages[entering] };
    else {
      const nodes = agent.session.surface.nodes;
      for (let index = nodes.length - 1; index >= 0 && !target; index -= 1) {
        const event = state.events.get(nodes[index]);
        const message = messageOf(state, event);
        if (message && isTurnStart(message)) target = { message, event, seq: nodes[index] };
      }
      if (target) earlier.splice(earlier.findLastIndex((message) => message.id === target.message.id), 1);
    }
    const record = (data) => {
      try {
        appendPluginRecord(agent.session, RECORD, data);
      } catch (error) {
        warn(`could not record a recall: ${error?.message ?? error}`);
      }
    };
    if (!target) return decision;
    const queries = recallQueries(textOf(target.message), earlier);
    if (!queries) {
      record({ kind: "recall", passages: 0, skipped: "thin" });
      return decision;
    }
    const room = await roomOf(agent, entering >= 0 ? decision.messages : []);
    const budget = room === null ? RECALL_RESERVE : Math.min(RECALL_RESERVE, room);
    let block = null;
    let count = 0;
    for (let k = recallTopK(budget); k >= 1; k = Math.floor(k / 2)) {
      const hits = await recall(agent.session.id, queries.anchor ? [queries.query, queries.anchor] : [queries.query], k, payload.signal);
      if (!hits.length) break;
      const candidate = recallBlock(render(hits));
      if (tokensOf(agent, candidate) <= budget) {
        block = candidate;
        count = hits.length;
        break;
      }
    }
    if (!block) {
      record({ kind: "recall", passages: 0, skipped: "no-room-or-match", query: queries.query, ...(queries.anchor ? { anchor: queries.anchor } : {}) });
      return decision;
    }
    const content = [...(target.message.content ?? [])];
    const first = content.findIndex((part) => part?.type === "text");
    if (first >= 0) content[first] = { ...content[first], text: block + withoutRecall(content[first].text) };
    else content.unshift({ type: "text", text: block.trimEnd() });
    record({ kind: "recall", passages: count, query: queries.query, ...(queries.anchor ? { anchor: queries.anchor } : {}) });
    if (entering >= 0) {
      const messages = [...decision.messages];
      messages[entering] = createUserMessage({ content, source: target.message.source ?? { kind: "user" } });
      return { ...decision, messages };
    }
    rewriteNodes({ createUserMessage }, agent.session, [{ item: { seq: target.seq, event: target.event, message: target.message }, content }]);
    return decision;
  });

  ctx.provide("littlewhaleArchive", {
    /** Whether an agent's dropped turns are archived and can be searched. */
    searchable: (agent) => searchableFor(agent),
    /** Whether an agent's dropped turns can be searched and there are any: a compaction has removed some. */
    compacted: (agent) => searchableFor(agent) && compactedFor(agent),
    /** The path of an agent's transcript, or null when it keeps none. */
    transcriptPath: (agent) => (agent && searchableFor(agent) && optionsOf(agent).transcriptFile ? transcriptOf(agent) : null),
    /** How the dropped turns are searched, for a compaction's notes. */
    searchHint: 'knowledge_search with scope "conversation"',
    searchText,
    /** The header of two or more recalled passages. */
    header: CONVERSATION_HEADER,
  });
}
