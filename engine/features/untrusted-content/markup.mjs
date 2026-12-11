// Neutralizing control markup in the text a model reads: a chat template's special-token-shaped markers (`<|im_start|>`,
// `<|eot_id|>`, `<tool_call>`, `[INST]`, …) pasted into a file, a web page, or a user's message could otherwise end a
// turn, forge a system message, or open a tool call once the template renders the prompt. One space after the
// marker's first character breaks it as a token and keeps it readable. User, system, and tool text lose every
// marker; the assistant's own text loses only turn boundaries, so its thoughts and tool calls replay as written.
// Plain functions over Chat Completions messages.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/inference/chat_template_helpers.py
// (`_CONTROL_MARKUP`, `_TURN_BOUNDARY_MARKUP`, `_spaced_out`, `neutralize_control_markup_in_messages`).

/** Every special-token-shaped marker: the `<` or `[` after which a space is inserted (Unsloth `_CONTROL_MARKUP`). */
export const CONTROL_MARKUP = new RegExp(
  "<(?=" +
    "\\|/?(?:(?:start|end)_(?:header_id|of_role)|tool(?:_call|_response)?" +
    "|tool_calls?(?:_section)?_(?:begin|end)|tool_call_argument_begin" +
    "|tool_call_start" +
    "|end(?:_of_(?:turn|text))?" +
    "|begin_of_text|endoftext" +
    "|header_(?:start|end)|im_(?:start|end|sep|system|middle|user|assistant)" +
    "|User|Assistant|System" +
    "|assistant|constrain|channel|message|eo[tm](?:_id)?|final" +
    "|message_model|content_invoke_tool_json|end_message" +
    "|(?:START|END)_OF_TURN_TOKEN|(?:USER|SYSTEM|CHATBOT)_TOKEN" +
    "|image|audio|video|python_tag" +
    "|fim_prefix|fim_suffix|fim_middle" +
    "|vision_start|vision_end|vision_pad|image_pad|video_pad" +
    '|return|system|start|think|turn|user|call|")\\|?>' +
    "|\\uff5c[A-Za-z][A-Za-z\\u2581_ \\\\]{0,39}\\uff5c>" +
    "|/?(?:(?:start|end)_of_turn|tool_(?:call|response)|tools|think|eos|bos|s|sop" +
    "|start_of_image|image_soft_token|audio_soft_token" +
    "|arg_key|arg_value|function|parameter|param|minimax:tool_call)>" +
    '|(?:function|parameter)=|(?:function|param(?:eter)?)\\s+name="' +
    "|(?:tool(?:_call|_response)?|channel|turn)\\|>" +
    ")" +
    "|\\[(?=/?(?:INST|SYSTEM_PROMPT|AVAILABLE_TOOLS|TOOL_RESULTS|TOOL_CALLS|PREFIX|MIDDLE|SUFFIX|gMASK)\\])" +
    "|(?<=<)<(?=/?SYS>>)",
  "g",
);

/** Only the markers that end or start a turn, for the assistant's own text (Unsloth `_TURN_BOUNDARY_MARKUP`). */
export const TURN_BOUNDARY_MARKUP = new RegExp(
  "<(?=" +
    "\\|/?(?:(?:start|end)_(?:header_id|of_role)" +
    "|im_(?:start|end|sep|system|middle|user|assistant)" +
    "|User|Assistant|System" +
    "|end(?:_of_(?:turn|text))?|eo[tm](?:_id)?|header_(?:start|end)" +
    "|begin_of_text|endoftext" +
    "|(?:START|END)_OF_TURN_TOKEN|(?:USER|SYSTEM|CHATBOT)_TOKEN" +
    "|image|audio|video|python_tag" +
    "|fim_prefix|fim_suffix|fim_middle" +
    "|vision_start|vision_end|vision_pad|image_pad|video_pad" +
    "|tool_response|tool" +
    "|assistant|return|system|start|turn|user|call)\\|?>" +
    "|\\uff5c(?:User|Assistant|(?:begin|end)\\u2581of\\u2581sentence|deepseek_image)\\uff5c>" +
    "|/?(?:(?:start|end)_of_turn|eos|bos|s|sop|tool_response|tools" +
    "|start_of_image|image_soft_token|audio_soft_token)>" +
    "|(?:turn|tool_response)\\|>" +
    ")" +
    "|\\[(?=/?(?:INST|SYSTEM_PROMPT|AVAILABLE_TOOLS|TOOL_RESULTS|PREFIX|MIDDLE|SUFFIX|gMASK)\\])" +
    "|(?<=<)<(?=/?SYS>>)",
  "g",
);

/**
 * A text with one space after the opener of every marker the pattern finds.
 * @param {string} text
 * @param {RegExp} [pattern]  CONTROL_MARKUP by default
 * @returns {string}
 */
export function neutralize(text, pattern = CONTROL_MARKUP) {
  if (typeof text !== "string" || !text || (!text.includes("<") && !text.includes("["))) return text;
  return text.replace(pattern, "$& ");
}

/** Content as a string or a list of parts, each text part rewritten. */
function rewriteContent(content, rewrite) {
  if (typeof content === "string") return rewrite(content);
  if (!Array.isArray(content)) return content;
  return content.map((part) => (part?.type === "text" && typeof part.text === "string" ? { ...part, text: rewrite(part.text) } : part));
}

/**
 * Chat Completions messages with their markup neutralized: user, system, developer, and tool text (and every
 * reasoning field) lose every marker; assistant text and its calls' arguments lose only turn boundaries.
 * @param {object[]} messages
 * @returns {{ messages: object[], changed: boolean }}
 */
export function neutralizeMessages(messages) {
  if (!Array.isArray(messages)) return { messages, changed: false };
  let changed = false;
  const out = messages.map((message) => {
    if (message === null || typeof message !== "object") return message;
    const assistant = message.role === "assistant";
    const rewrite = (text) => neutralize(text, assistant ? TURN_BOUNDARY_MARKUP : CONTROL_MARKUP);
    const next = { ...message };
    if (message.content !== undefined && message.content !== null) next.content = rewriteContent(message.content, rewrite);
    for (const field of ["reasoning", "reasoning_content", "thinking"]) if (typeof message[field] === "string") next[field] = neutralize(message[field]);
    if (typeof message.name === "string") next.name = neutralize(message.name);
    if (assistant && Array.isArray(message.tool_calls)) {
      next.tool_calls = message.tool_calls.map((call) =>
        typeof call?.function?.arguments === "string" ? { ...call, function: { ...call.function, arguments: rewrite(call.function.arguments) } } : call,
      );
    }
    const same = JSON.stringify(next) === JSON.stringify(message);
    if (!same) changed = true;
    return same ? message : next;
  });
  return { messages: out, changed };
}
