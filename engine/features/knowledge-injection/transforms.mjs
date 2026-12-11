// The knowledge-injection feature's gateway transform: a request whose `knowledgeInjection` field names injected
// exchanges gains each one after the user message it answers, when that message is still in the request. The
// exchanges are read from the node's folder, where the feature's plugin keeps each by its call id, since a request's
// fields travel in a header too small for passages. Applies to Chat Completions requests only.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CALL_PREFIX, EXCHANGES_FOLDER, FIELD, insertExchanges } from "./rules.mjs";

const CALL_ID = new RegExp(`^${CALL_PREFIX}[0-9a-f]{12}$`);

/**
 * The transform of one node.
 * @param {string} nodeFolder
 * @returns {object}
 */
export function injectionTransform(nodeFolder) {
  return {
    id: "knowledge-injection",
    applies: (context) => Array.isArray(context.fields?.[FIELD]?.calls) && context.fields[FIELD].calls.length > 0 && /\/chat\/completions$/.test(context.path ?? ""),
    request(body, context) {
      if (!Array.isArray(body?.messages)) return body;
      const exchanges = [];
      for (const callId of context.fields[FIELD].calls) {
        if (typeof callId !== "string" || !CALL_ID.test(callId)) continue;
        try {
          const saved = JSON.parse(readFileSync(join(nodeFolder, EXCHANGES_FOLDER, `${callId}.json`), "utf8"));
          if (typeof saved?.anchor === "string" && typeof saved.content === "string") exchanges.push({ callId, anchor: saved.anchor, query: String(saved.query ?? ""), content: saved.content });
        } catch {
          // An exchange the node no longer keeps is left out.
        }
      }
      return { ...body, messages: insertExchanges(body.messages, exchanges).messages };
    },
  };
}
