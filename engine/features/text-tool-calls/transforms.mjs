// The text-tool-calls feature's gateway transform: in a Chat Completions answer that has no tool call of its own,
// tool calls the model wrote as text become tool calls before the runtime reads the answer, so the session log
// holds native calls and they run through the normal pipeline. The text streams to the client as it comes, except
// what could still be a call (stream.mjs); the markup of a call is removed from the answer, and the notice quotes
// it. Requests that offer no tools, that turn tools off (`tool_choice: "none"`, unless the plugin asks for the
// text to be read after a parse rejection), or that constrain the answer's format are left alone.
import { isChatCompletions } from "../../gateway/request-fields.mjs";
import { argumentsText, constrainingFormat, markerlessNames, promotedNote, textCallId } from "./rules.mjs";
import { createHolder } from "./stream.mjs";

/** The transform's id, and its key on the exchange's context. */
export const TRANSFORM = "text-tool-calls";

/** The request field the plugin sets on a step asked again after the server refused to parse its answer. */
export const RETRY_FIELD = "textToolCallsRetry";

/** The offered tools of a Chat Completions body: name → JSON Schema of the parameters. */
function offeredTools(body) {
  const tools = new Map();
  for (const tool of Array.isArray(body?.tools) ? body.tools : []) {
    const name = tool?.function?.name ?? tool?.name;
    if (typeof name === "string") tools.set(name, tool?.function?.parameters ?? tool?.parameters);
  }
  return tools;
}

/** The tool_calls entries of calls found in text. */
function toolCalls(calls, tools) {
  return calls.map((found, index) => ({ index, id: textCallId(), type: "function", function: { name: found.name, arguments: argumentsText(found.args, tools.get(found.name)) } }));
}

/**
 * The transform.
 * @returns {import("../../gateway/types.mjs").Transform}
 */
export function textCallsTransform() {
  return {
    id: TRANSFORM,
    applies: (context) => isChatCompletions(context),
    request(body, context) {
      const tools = offeredTools(body);
      const off = (body.tool_choice === "none" && context.fields?.[RETRY_FIELD] !== true) || constrainingFormat(body.response_format);
      context[TRANSFORM] = { tools, on: tools.size > 0 && !off };
      return body;
    },
    response(body, context) {
      const state = context[TRANSFORM];
      const message = body?.choices?.[0]?.message;
      if (!state?.on || !message || typeof message.content !== "string" || message.tool_calls?.length || body.choices[0].finish_reason === "length") return body;
      const holder = createHolder({ offered: new Set(state.tools.keys()), markerless: markerlessNames(state.tools.keys()) });
      holder.feed(message.content);
      const { calls, rest, text } = holder.finish();
      if (!calls.length) return body;
      message.content = rest || null;
      message.tool_calls = toolCalls(calls, state.tools).map(({ index: _index, ...item }) => item);
      body.choices[0].finish_reason = "tool_calls";
      context.note(promotedNote(calls.map((found) => found.name), calls.map((found) => text.slice(found.start, found.end)).join("\n")));
      return body;
    },
    stream(context) {
      const state = context[TRANSFORM];
      if (!state?.on) return null;
      const holder = createHolder({ offered: new Set(state.tools.keys()), markerless: markerlessNames(state.tools.keys()) });
      let native = false;
      let done = false;
      let last = null;
      const piece = (base, delta, finish = null) => ({ id: base?.id, object: base?.object ?? "chat.completion.chunk", created: base?.created, model: base?.model, choices: [{ index: 0, delta, finish_reason: finish }] });

      /** What the held text becomes at the end: the text, and the calls it held, before `finishing` (or a finish of their own). */
      function settle(finishing, reason) {
        done = true;
        const out = [];
        if (native || reason === "length") {
          const rest = holder.flush();
          if (rest) out.push(piece(last, { content: rest }));
          if (finishing) out.push(finishing);
          return out;
        }
        const { calls, rest, text } = holder.finish();
        if (rest) out.push(piece(last, { content: rest }));
        if (calls.length) {
          out.push(piece(last, { tool_calls: toolCalls(calls, state.tools) }));
          context.note(promotedNote(calls.map((found) => found.name), calls.map((found) => text.slice(found.start, found.end)).join("\n")));
          if (finishing) finishing.choices[0].finish_reason = "tool_calls";
          else out.push(piece(last, {}, "tool_calls"));
        }
        if (finishing) out.push(finishing);
        return out;
      }

      return {
        chunk(payload) {
          const choice = payload?.choices?.[0];
          if (!choice || done) return payload;
          last = payload;
          const delta = choice.delta ?? {};
          if (Array.isArray(delta.tool_calls) && delta.tool_calls.length && !native) {
            native = true;
            const held = holder.flush();
            if (held) delta.content = held + (typeof delta.content === "string" ? delta.content : "");
          } else if (typeof delta.content === "string" && delta.content) {
            const out = native ? delta.content : holder.feed(delta.content);
            if (out) delta.content = out;
            else delete delta.content;
          }
          if (choice.finish_reason) return settle(payload, choice.finish_reason);
          const empty = Object.keys(delta).length === 0 && !payload.usage;
          return empty ? null : payload;
        },
        end() {
          return done ? [] : settle(null, null);
        },
      };
    },
  };
}
