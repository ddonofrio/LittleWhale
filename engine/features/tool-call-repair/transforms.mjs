// The tool-call-repair feature's gateway transform. On the way out it gives a tool result that lacks a call id the
// id of its call. On the way back it holds a Chat Completions answer's tool calls until the answer finishes, then
// sends each one repaired (rules.mjs): its name matched to an offered tool, its arguments healed or marked for a
// report, an id where the server sent none; and in an answer cut off by the output limit, arguments that do not
// parse replaced by a readable error object. Text streams through untouched. Each change is noted for the user.
import { isChatCompletions } from "../../gateway/request-fields.mjs";
import { relaxedJsonObject, strictJson } from "./json.mjs";
import { cutOffArguments, fillToolResultIds, healedNote, ID_NOTE, newCallId, renamedNote, repairArguments, repairName, TRUNCATED_TOOL_TURN_MESSAGE } from "./rules.mjs";

/** The transform's id, and its key on the exchange's context. */
export const TRANSFORM = "tool-call-repair";

/** The offered tools of a Chat Completions body: name → JSON Schema of the parameters. */
function offeredTools(body) {
  const tools = new Map();
  for (const tool of Array.isArray(body?.tools) ? body.tools : []) {
    const name = tool?.function?.name ?? tool?.name;
    if (typeof name === "string") tools.set(name, tool?.function?.parameters ?? tool?.parameters);
  }
  return tools;
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * One call repaired, with the notes its changes give.
 * @param {{ id?: string, name: string, arguments: string }} call
 * @param {{ tools: Map<string, object>, names: string, args: string, cut: boolean }} input
 * @returns {{ call: { id: string, name: string, arguments: string }, notes: string[] }}
 */
export function repairCall(call, { tools, names, args, cut }) {
  const notes = [];
  let { id, name } = call;
  let text = typeof call.arguments === "string" ? call.arguments : "";
  if (typeof id !== "string" || !id) {
    id = newCallId();
    notes.push(ID_NOTE);
  }
  const parsed = strictJson(text);
  const readable = isObject(parsed) ? parsed : relaxedJsonObject(text);
  const repaired = repairName(name, [...tools.keys()], names, readable);
  if (repaired !== name) {
    notes.push(renamedNote(name, repaired));
    name = repaired;
  }
  if (cut) {
    if (args !== "fail-turn" && text.trim() && !isObject(parsed)) text = cutOffArguments(text);
    return { call: { id, name, arguments: text }, notes };
  }
  const result = repairArguments(text, { mode: args, parameters: tools.get(name) });
  if (result.how === "healed") notes.push(healedNote(name, text));
  return { call: { id, name, arguments: result.text }, notes };
}

/**
 * The transform.
 * @param {{ repairToolNames: "off" | "case" | "fuzzy", repairArguments: "fail-turn" | "report" | "heal" }} options
 * @returns {import("../../gateway/types.mjs").Transform}
 */
export function repairTransform(options) {
  const settings = { names: options.repairToolNames, args: options.repairArguments };
  const repairAll = (calls, context, cut) => {
    const tools = context[TRANSFORM]?.tools ?? new Map();
    return calls.map((call) => {
      const out = repairCall(call, { tools, ...settings, cut });
      for (const note of out.notes) context.note(note);
      return out.call;
    });
  };
  return {
    id: TRANSFORM,
    applies: (context) => isChatCompletions(context),
    request(body, context) {
      context[TRANSFORM] = { tools: offeredTools(body) };
      const filled = fillToolResultIds(body.messages);
      if (filled.changed) body.messages = filled.messages;
      return body;
    },
    response(body, context) {
      const choice = body?.choices?.[0];
      const calls = choice?.message?.tool_calls;
      if (!Array.isArray(calls) || !calls.length) return body;
      const cut = choice.finish_reason === "length";
      const repaired = repairAll(calls.map((call) => ({ id: call.id, name: call.function?.name, arguments: call.function?.arguments })), context, cut);
      choice.message.tool_calls = repaired.map((call, index) => ({ ...calls[index], id: call.id, type: "function", function: { name: call.name, arguments: call.arguments } }));
      if (cut) context.note(TRUNCATED_TOOL_TURN_MESSAGE);
      return body;
    },
    stream(context) {
      /** The calls so far, by index: id, name, and the arguments' pieces joined. */
      const calls = new Map();
      let last = null;
      let sent = false;
      const flush = (base, cut) => {
        sent = true;
        const ordered = [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => call);
        const repaired = repairAll(ordered, context, cut);
        if (cut) context.note(TRUNCATED_TOOL_TURN_MESSAGE);
        const toolCalls = repaired.map((call, index) => ({ index, id: call.id, type: "function", function: { name: call.name, arguments: call.arguments } }));
        return { id: base?.id, object: base?.object ?? "chat.completion.chunk", created: base?.created, model: base?.model, choices: [{ index: 0, delta: { tool_calls: toolCalls }, finish_reason: null }] };
      };
      return {
        chunk(payload) {
          const choice = payload?.choices?.[0];
          if (!choice) return payload;
          last = payload;
          const delta = choice.delta ?? {};
          if (Array.isArray(delta.tool_calls) && !sent) {
            for (const piece of delta.tool_calls) {
              const index = Number.isInteger(piece?.index) ? piece.index : calls.size;
              const call = calls.get(index) ?? { id: undefined, name: "", arguments: "" };
              if (typeof piece.id === "string" && piece.id) call.id = piece.id;
              if (typeof piece.function?.name === "string") call.name += piece.function.name;
              if (typeof piece.function?.arguments === "string") call.arguments += piece.function.arguments;
              calls.set(index, call);
            }
            delete delta.tool_calls;
          }
          if (choice.finish_reason && calls.size && !sent) return [flush(payload, choice.finish_reason === "length"), payload];
          const empty = Object.keys(delta).length === 0 && !choice.finish_reason && !payload.usage;
          return empty ? null : payload;
        },
        end() {
          return calls.size && !sent ? [flush(last, false)] : [];
        },
      };
    },
  };
}
