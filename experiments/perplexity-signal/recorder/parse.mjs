// Reads a recorded reply and derives from it the lines of `generated.jsonl` and `prompt.jsonl` and the checks of the
// recording. Pure functions over the bytes on disk: they know nothing of HTTP, the proxy or the folders.

import { EventSplitter, dataOf, parsed } from "./sse.mjs";

/** The columns of a prompt's records, as LWIE names them, and the name each has in a line of `prompt.jsonl`. */
const COLUMNS = { ids: "id", text: "text", bytes: "bytes", logprob: "logprob", rank: "rank", entropy: "entropy", margin: "margin" };
const END_OF_THOUGHT = "</think>";

/**
 * What a recorded reply says.
 * - `complete`: it reached its finish reason; `error`: the message it ended with instead, or null.
 * - `content`, `reasoning`: its text; `text`: both in the order they arrived.
 * - `records`: the items of `logprobs.content`, or null; `ids`: the token IDs of `lwie_details`, or null.
 * - `prompt`, `sampling`: LWIE's columns and settings, or null; `unparsed`: how many events or bodies were not JSON.
 * @param {Buffer} bytes @param {{stream: boolean}} kind
 */
export function readReply(bytes, { stream }) {
  const reply = { complete: false, error: null, finish_reason: null, usage: null, content: "", reasoning: "", text: "", records: null, ids: null, prompt: null, sampling: null, unparsed: 0 };
  for (const data of stream ? payloads(bytes) : [bytes.toString("utf8")]) {
    if (data === "[DONE]") continue;
    const value = parsed(data);
    if (!value || typeof value !== "object") reply.unparsed += 1;
    else read(reply, value);
  }
  reply.complete = reply.finish_reason !== null && reply.error === null;
  return reply;
}

function payloads(bytes) {
  const splitter = new EventSplitter();
  return [...splitter.push(bytes), splitter.rest()].map(dataOf).filter((data) => data !== null);
}

/** Adds one chunk, or the whole reply, to what is known. */
function read(reply, value) {
  if (value.error) reply.error = String(value.error.message ?? JSON.stringify(value.error));
  if (value.usage) reply.usage = value.usage;
  if (value.lwie_prompt_logprobs) reply.prompt = value.lwie_prompt_logprobs;
  if (value.lwie_sampling) reply.sampling = value.lwie_sampling;
  if (value.lwie_token_id !== undefined) (reply.ids ??= []).push(value.lwie_token_id);
  if (value.lwie_token_ids) reply.ids = value.lwie_token_ids;
  const choice = value.choices?.[0];
  if (!choice) return;
  if (choice.finish_reason) reply.finish_reason = choice.finish_reason;
  if (choice.logprobs?.content) reply.records = [...(reply.records ?? []), ...choice.logprobs.content];
  const { reasoning_content: reasoning = null, content = null } = choice.delta ?? choice.message ?? {};
  reply.reasoning += reasoning ?? "";
  reply.content += content ?? "";
  reply.text += (reasoning ?? "") + (content ?? "");
}

/** One line per generated token, in emission order. */
export function generatedLines(reply) {
  return (reply.records ?? []).map((item, i) => ({
    i, id: item.lwie_id, position: item.lwie_position, token: item.token, bytes: item.bytes, logprob: item.logprob, rank: item.lwie_rank,
    entropy: item.lwie_entropy, margin: item.lwie_margin, phase: item.lwie_phase,
    top: (item.top_logprobs ?? []).map(({ lwie_id, token, bytes, logprob }) => ({ id: lwie_id, token, bytes, logprob })),
  }));
}

/** One line per token the model read, from position 1: each token given those before it. */
export function promptLines(reply) {
  const columns = reply.prompt;
  if (!columns) return [];
  return columns.ids.map((_, i) => ({
    position: columns.first_position + i,
    ...Object.fromEntries(Object.entries(COLUMNS).map(([column, name]) => [name, columns[column]?.[i]])),
  }));
}

const unknown = (why) => ({ ok: null, why });

/**
 * The checks of the generated side. Each is `{ok, ...}` with what it compared; `ok` is null, with `why`, when there is
 * nothing to compare. `asked` says whether the request asked for the records.
 */
export function generationChecks(reply, { asked = true } = {}) {
  const none = !asked ? "the request did not ask for logprobs" : !reply.complete ? "the reply is not complete" : null;
  if (none) return { token_count: unknown(none), token_ids: unknown(none), text_bytes: unknown(none) };
  return { token_count: countCheck(reply), token_ids: idCheck(reply), text_bytes: textCheck(reply) };
}

function countCheck({ records, usage }) {
  const counts = { records: records?.length ?? 0, completion_tokens: usage?.completion_tokens ?? null };
  if (records && counts.completion_tokens === null) return { ...unknown("the reply carries no usage"), ...counts };
  return { ok: records !== null && counts.records === counts.completion_tokens, ...counts };
}

function idCheck({ records, ids }) {
  if (!ids) return unknown("the reply carries no lwie_details token IDs");
  const own = (records ?? []).map((item) => item.lwie_id);
  const length = Math.max(own.length, ids.length);
  let at = 0;
  while (at < length && own[at] === ids[at]) at += 1;
  return { ok: at === length, records: own.length, details: ids.length, first_difference: at === length ? null : at };
}

/**
 * The daemon hands on a marked thought without its marks and without the line breaks before the answer, so the text is
 * also compared without them. A call the reply broke off in comes back as text at its end, while its tokens keep the
 * phase of a call. `compared` says which form was equal.
 */
function textCheck(reply) {
  if (!reply.records) return unknown("the reply carries no records");
  const textOf = (...phases) => Buffer.from(reply.records.filter((item) => phases.includes(item.lwie_phase)).flatMap((item) => item.bytes)).toString("utf8");
  const text = textOf("thinking", "text");
  if (text === reply.text) return { ok: true, compared: "as it is" };
  const thought = text.replace(/^<think>/, "");
  const end = thought.indexOf(END_OF_THOUGHT);
  const [reasoning, answer] = end < 0 ? [thought, ""] : [thought.slice(0, end), thought.slice(end + END_OF_THOUGHT.length).replace(/^\n+/, "")];
  if (reasoning === reply.reasoning && answer === reply.content) return { ok: true, compared: "without the marks of the thought" };
  const visible = [text, reasoning + answer].find((form) => reply.text.length > form.length && reply.text.startsWith(form));
  if (visible !== undefined && textOf("tool_call").endsWith(reply.text.slice(visible.length))) return { ok: true, compared: "with the text of an unfinished call" };
  let at = 0;
  while (at < text.length && text[at] === reply.text[at]) at += 1;
  return { ok: false, first_difference: at, tokens: text.slice(at, at + 40), streamed: reply.text.slice(at, at + 40) };
}

/**
 * The checks of the read side, from a replay's reply and the usage of the original one: the records run from position 1
 * to the prompt's last token, and the replayed prompt is as long as the recorded one.
 */
export function readChecks(reply, original) {
  const count = reply.usage?.prompt_tokens ?? original?.prompt_tokens ?? null;
  return { read_positions: positionCheck(reply.prompt, count), replay_prompt_tokens: lengthCheck(reply.usage?.prompt_tokens, original?.prompt_tokens) };
}

function positionCheck(columns, prompt_tokens) {
  if (!columns) return { ok: false, records: 0, prompt_tokens, why: "the reply carries no lwie_prompt_logprobs" };
  const records = columns.ids.length;
  const found = { records, first: columns.first_position, last: columns.first_position + records - 1, prompt_tokens };
  const uneven = Object.keys(COLUMNS).filter((column) => columns[column]?.length !== records);
  if (uneven.length) return { ok: false, ...found, why: `columns of another length: ${uneven.join(", ")}` };
  if (prompt_tokens === null) return { ...unknown("neither reply carries usage"), ...found };
  return { ok: found.first === 1 && found.last === prompt_tokens - 1, ...found };
}

function lengthCheck(replay = null, original = null) {
  if (replay === null || original === null) return { ...unknown("a reply carries no usage"), original, replay };
  return { ok: replay === original, original, replay };
}
