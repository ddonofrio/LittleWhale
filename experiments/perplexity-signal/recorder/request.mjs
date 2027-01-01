// The request side: the fields the recorder adds, the body of a replay, and what the index says of a request.

import { createHash } from "node:crypto";

/** What can be switched off by name: a field of the chat request, or the input kinds added to the model list. */
export const ADDITIONS = ["logprobs", "top_logprobs", "seed", "max_tokens", "lwie_details", "stream_options", "input_modalities"];
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
/** What `added` and `replaced` say of the tools declared as strict. It is no field of the body. */
export const STRICT_TOOLS = "tools.strict";

/** The seed of request `n`: LWIE draws alike for one seed, so each request of a run has its own. */
export const seedOf = (runSeed, n) => runSeed * 100_000 + n;

/**
 * The body with the experiment's fields. `added` holds each field and its value, `replaced` what the client had sent
 * under the same name. A reply limit is added only when the client sent none under either of its names, and
 * `stream_options` only to a stream that does not ask for its usage: LWIE counts the tokens of a stream only then.
 * `strict` declares every function of `tools` as strict, so that a server with a grammar holds each call to the
 * declared functions; `added` says so under `STRICT_TOOLS`, and `replaced` names the functions that said otherwise.
 */
export function addFields(body, { seed, maxTokens, without = [], strict = false }) {
  if (!isObject(body)) return { body, added: {}, replaced: {} };
  const options = isObject(body.stream_options) ? body.stream_options : {};
  const wanted = { logprobs: true, top_logprobs: 20, seed, max_tokens: maxTokens, lwie_details: true, stream_options: { ...options, include_usage: true } };
  const limited = (body.max_tokens ?? body.max_completion_tokens ?? null) !== null;
  const counted = body.stream !== true || options.include_usage === true;
  const off = new Set([...without, ...(without.includes("logprobs") ? ["top_logprobs"] : []), ...(limited ? ["max_tokens"] : []), ...(counted ? ["stream_options"] : [])]);
  const added = Object.fromEntries(Object.entries(wanted).filter(([field]) => !off.has(field)));
  const replaced = Object.fromEntries(Object.keys(added).filter((field) => field in body).map((field) => [field, body[field]]));
  const declared = strict && Array.isArray(body.tools) ? body.tools.filter((tool) => isObject(tool?.function)) : [];
  if (!declared.length) return { body: { ...body, ...added }, added, replaced };
  const tools = body.tools.map((tool) => (declared.includes(tool) ? { ...tool, function: { ...tool.function, strict: true } } : tool));
  const said = declared.filter((tool) => "strict" in tool.function && tool.function.strict !== true).map((tool) => [tool.function.name, tool.function.strict]);
  return { body: { ...body, ...added, tools }, added: { ...added, [STRICT_TOOLS]: true }, replaced: { ...replaced, ...(said.length ? { [STRICT_TOOLS]: Object.fromEntries(said) } : {}) } };
}

/** The recorded request, asked again for the read side. The fields LWIE would refuse or prefer beside these go. */
export function replayBody(body) {
  const { top_logprobs, max_completion_tokens, ...rest } = body;
  return { ...rest, lwie_prompt_logprobs: true, logprobs: false, max_tokens: 1 };
}

/** What the index says of a request, without its number and its reply. `chain` identifies its messages up to each one. */
export function describe(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const first = ["system", "developer"].includes(messages[0]?.role) ? messages[0].content : null;
  let last = "";
  return {
    system_sha256: first === null ? null : sha256(typeof first === "string" ? first : JSON.stringify(first)),
    tools: (Array.isArray(body?.tools) ? body.tools : []).map((tool) => tool?.function?.name ?? null),
    messages: messages.length,
    seed: body?.seed ?? null,
    chain: messages.map((message) => (last = sha256(last + JSON.stringify(message)))),
  };
}
