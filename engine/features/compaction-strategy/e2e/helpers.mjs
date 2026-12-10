// Helpers the context features' end-to-end tests share: an agent with a small window, the options that make the
// numbers of a test easy to follow, and readers of the requests the scripted model received and of the records.
import { SCRIPTED } from "../../../testing/harness.mjs";

/** The context features a compaction needs, without a strategy. */
export const CORE = ["token-budget", "compaction-triggers", "compaction-strategy"];

/**
 * An agent whose model has a small window.
 * @param {{ id?: string, contextWindow?: number, maxOutput?: number, tools?: string[] }} [input]
 */
export function smallAgent({ id, contextWindow = 2000, maxOutput = 400, ...rest } = {}) {
  return { ...(id ? { id } : {}), ...rest, models: [{ providerId: SCRIPTED.provider, modelId: id ?? "lead", contextWindow, maxOutput }] };
}

/**
 * Options under which a 2000-token window compacts at 1600 tokens, measured four characters a token, merged with
 * the test's own by feature, for the features the test mounts (a test sets options only for those).
 * @param {Record<string, object>} [own]
 * @param {string[]} [features]  the mounted features; all when left out
 */
export function contextOptions(own = {}, features = null) {
  const base = {
    "token-budget": { tokenEstimator: "plain", reserveMaxPercent: 25, reserveMaxTokens: null, assumedContextWindow: null },
    "compaction-triggers": { autoCompact: true, thresholdPercent: 80, overflowRetries: 2, maxRequestBytes: null, recoverCutThought: false },
    "compaction-limits-and-refusals": { compactionAttempts: 3, whenContextCannotFit: "sendAnyway", refuseToolCallsWithoutRoom: false },
    "rolling-drop": { headroomPercent: 25, dropNotice: false },
    "summary-compaction": { summaryStyle: "unsloth", summaryModel: "", summaryMaxTokens: 512, summaryScaleToBudget: false, summaryChunking: "none", summaryFailure: "error" },
    "verbatim-tail": { retainPercent: 25, retainMinTokens: 0, retainMaxTokens: null, tailTurns: null, tailCut: "turnStart" },
    "continue-after-compaction": { continueAfterCompaction: false },
  };
  const out = { ...base };
  for (const [id, values] of Object.entries(own)) out[id] = { ...(out[id] ?? {}), ...values };
  return features ? Object.fromEntries(Object.entries(out).filter(([id]) => features.includes(id))) : out;
}

/** The messages of a request the scripted model received. */
export const messagesOf = (request) => request.body.messages;

/** The text of a wire message. */
export const wireText = (message) => (typeof message?.content === "string" ? message.content : (message?.content ?? []).map((part) => part?.text ?? "").join(""));

/** The texts of a request's user messages. */
export const userTexts = (request) => messagesOf(request).filter((message) => message.role === "user").map(wireText);

/** Whether a request is a summary call of any style. */
export const isSummaryCall = (request) => /handover summary|context summarization agent|compaction engine|Summarize conversation chunk/.test(messagesOf(request).map(wireText).join("\n"));

/** The agent's own requests, summary calls left out. */
export const agentRequests = (h, agentId) => h.requests(agentId).filter((request) => !isSummaryCall(request));

/** The summary calls an agent's model received. */
export const summaryRequests = (h, agentId) => h.requests(agentId).filter(isSummaryCall);

/** The records of a feature in a session. */
export const recordsOf = (h, feature, session = h.node.session) => h.sessionEvents(session).filter((event) => event.type === `plugin:littlewhale/${feature}`).map((event) => event.data);

/** The types of a session's events, in order. */
export const typesOf = (h, session = h.node.session) => h.sessionEvents(session).map((event) => event.type);

/** A user message of `chars` characters after a word that names it. */
export const long = (word, chars = 1600) => `${word} ${"x".repeat(chars)}`;
