// Another tool's transcript turned into a session of DeepSeek Harness: Claude Code's and Codex's JSONL transcripts
// are read into steps of user and assistant parts (`parseTranscript`), and the steps into the events of a session log
// (`transcriptEvents`): one turn per user message, one step per assistant message, each tool call with its result.
// Plain functions; plugin.mjs writes the events. The parser is ported from Kilo Code
// (`src/kilocode/session-resume/index.ts`, `SessionResume.parseLines` and the Claude and Codex parsers; commit
// 7c44bcc, MIT).

/** The Claude Code transcript major version read. Kilo Code's `SUPPORTED_CLAUDE_MAJOR`. */
export const SUPPORTED_CLAUDE_MAJOR = 2;

/** The Codex transcript major version read. Kilo Code's `SUPPORTED_CODEX_MAJOR`. */
export const SUPPORTED_CODEX_MAJOR = 0;

/** Claude Code records that carry no message. Kilo Code's `CLAUDE_META_TYPES`. */
const CLAUDE_META_TYPES = new Set(["ai-title", "last-prompt", "snapshot", "mode", "attachment"]);

/** The result a tool call the transcript left without one gets, so the session's calls are all answered. */
export const UNPAIRED_RESULT = "The imported transcript has no result for this call.";

/** A transcript that cannot be read; its message says why, for the person importing it. */
export class TranscriptError extends Error {
  constructor(message) {
    super(message);
    this.name = "TranscriptError";
  }
}

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const safeParse = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
};

/**
 * The format a parsed JSON line belongs to. Kilo Code's `detect`.
 * @param {unknown} line
 * @returns {"claude" | "codex" | undefined}
 */
export function detect(line) {
  if (!isRecord(line)) return undefined;
  const type = line.type;
  if ((type === "user" || type === "assistant") && isRecord(line.message)) {
    const message = line.message;
    if (typeof message.role === "string" && (Array.isArray(message.content) || typeof message.content === "string")) return "claude";
  }
  if (type === "session_meta" || type === "response_item") return "codex";
  return undefined;
}

/**
 * Read a JSONL transcript into steps. Kilo Code's `parseLines`.
 * @param {string} text
 * @returns {{ format: "claude" | "codex", version: number, steps: { role: "user" | "assistant", parts: object[] }[], unsupported: number, sourceModel?: { providerID: string, modelID: string } }}
 * @throws {TranscriptError}
 */
export function parseTranscript(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) throw new TranscriptError("Empty input");
  const objects = [];
  for (const [index, raw] of trimmed.split("\n").entries()) {
    const line = raw.trim();
    if (!line) continue;
    const parsed = safeParse(line);
    if (parsed === undefined) throw new TranscriptError(`Line ${index + 1}: invalid JSON`);
    objects.push(parsed);
  }
  if (!objects.length) throw new TranscriptError("No valid JSON Lines found");
  const format = objects.map(detect).find(Boolean);
  if (!format) throw new TranscriptError("Unrecognized session format");
  if (format === "claude") {
    const version = readClaudeVersion(objects);
    if (version !== SUPPORTED_CLAUDE_MAJOR) throw new TranscriptError(`Unsupported Claude major version: ${version}`);
    const { steps, unsupported } = parseClaudeSteps(objects);
    return { format, version, steps, unsupported, sourceModel: extractClaudeModel(objects) };
  }
  const version = readCodexVersion(objects);
  if (version === undefined) throw new TranscriptError("Missing session_meta record in Codex transcript");
  if (version !== SUPPORTED_CODEX_MAJOR) throw new TranscriptError(`Unsupported Codex major version: ${version}`);
  const { steps, unsupported } = parseCodexSteps(objects);
  return { format, version, steps, unsupported, sourceModel: extractCodexModel(objects) };
}

function readClaudeVersion(objects) {
  for (const object of objects) {
    if (!isRecord(object) || (object.type !== "user" && object.type !== "assistant")) continue;
    if (typeof object.version === "string") {
      const major = parseInt(object.version.split(".")[0], 10);
      if (!Number.isNaN(major)) return major;
    }
    throw new TranscriptError("Claude record missing version field");
  }
  throw new TranscriptError("No Claude user or assistant records found");
}

function readCodexVersion(objects) {
  for (const object of objects) {
    if (!isRecord(object) || object.type !== "session_meta" || !isRecord(object.payload)) continue;
    const cli = object.payload.cli_version;
    const text = typeof cli === "string" ? cli : isRecord(cli) ? String(cli.major ?? "") : "";
    if (!text) continue;
    const major = parseInt(text.split(".")[0], 10);
    if (!Number.isNaN(major)) return major;
  }
  return undefined;
}

function extractClaudeModel(objects) {
  for (const object of objects) {
    if (!isRecord(object) || (object.type !== "user" && object.type !== "assistant") || !isRecord(object.message)) continue;
    if (typeof object.message.model === "string" && object.message.model) return { providerID: "anthropic", modelID: object.message.model };
  }
  return undefined;
}

function extractCodexModel(objects) {
  let provider;
  let model;
  for (const object of objects) {
    if (!isRecord(object) || !isRecord(object.payload)) continue;
    if (object.type === "session_meta" && typeof object.payload.model_provider === "string" && object.payload.model_provider) provider = object.payload.model_provider;
    if (object.type === "turn_context" && typeof object.payload.model === "string" && object.payload.model) model = object.payload.model;
  }
  return provider && model ? { providerID: provider, modelID: model } : undefined;
}

const callsOf = (step) => step.parts.filter((part) => part.type === "tool_call");
const resultIds = (step) => new Set(step.parts.filter((part) => part.type === "tool_result").map((part) => part.callID));

function markUnpaired(step) {
  const answered = resultIds(step);
  for (const call of callsOf(step)) if (!answered.has(call.id)) step.parts.push({ type: "error", message: `Unpaired tool call: ${call.name} (${call.id})` });
  return step;
}

function allCallsPaired(step) {
  const calls = callsOf(step);
  if (!calls.length) return false;
  const answered = resultIds(step);
  return calls.every((call) => answered.has(call.id));
}

function closeIfPaired(steps, step) {
  if (step && step.role === "assistant" && allCallsPaired(step)) {
    steps.push(step);
    return undefined;
  }
  return step;
}

function parseClaudeSteps(objects) {
  const steps = [];
  let pending;
  let unsupported = 0;
  for (const object of objects) {
    if (!isRecord(object)) throw new TranscriptError("Expected JSON object");
    const type = object.type;
    if (typeof type === "string" && CLAUDE_META_TYPES.has(type)) continue;
    if (type !== "user" && type !== "assistant") continue;
    if (object.isSidechain === true) continue;
    const message = object.message;
    if (!isRecord(message)) throw new TranscriptError("Expected message object");
    const role = message.role;
    if (role !== "user" && role !== "assistant") throw new TranscriptError(`Unexpected message role: ${String(role)}`);
    const content = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
    if (!Array.isArray(content)) throw new TranscriptError(`Expected string or content array for ${role}`);
    if (role === "assistant") {
      const parsed = parseClaudeBlocks(content);
      unsupported += parsed.unsupported;
      if (pending && pending.role === "assistant") pending.parts.push(...parsed.parts);
      else {
        if (pending) steps.push(markUnpaired(pending));
        pending = { role: "assistant", parts: parsed.parts };
      }
      continue;
    }
    const hasResults = content.some((block) => isRecord(block) && block.type === "tool_result");
    if (hasResults && pending && pending.role === "assistant") {
      const { results, unsupported: count } = parseClaudeToolResults(content);
      unsupported += count;
      pending.parts.push(...results);
      const answered = resultIds(pending);
      if (callsOf(pending).every((call) => answered.has(call.id))) {
        steps.push(pending);
        pending = undefined;
      }
      const userBlocks = content.filter((block) => !isRecord(block) || (block.type !== "tool_result" && block.type !== "server_tool_result"));
      if (userBlocks.length) {
        if (pending) {
          steps.push(markUnpaired(pending));
          pending = undefined;
        }
        const parsed = parseClaudeBlocks(userBlocks);
        unsupported += parsed.unsupported;
        steps.push({ role: "user", parts: parsed.parts });
      }
    } else {
      if (pending) {
        steps.push(markUnpaired(pending));
        pending = undefined;
      }
      const parsed = parseClaudeBlocks(content);
      unsupported += parsed.unsupported;
      steps.push({ role: "user", parts: parsed.parts });
    }
  }
  if (pending) steps.push(markUnpaired(pending));
  return { steps, unsupported };
}

function parseClaudeBlocks(blocks) {
  const parts = [];
  let unsupported = 0;
  for (const block of blocks) {
    if (!isRecord(block)) {
      unsupported += 1;
      continue;
    }
    if (block.type === "text") parts.push({ type: "text", text: String(block.text ?? "") });
    else if (block.type === "thinking") parts.push({ type: "reasoning", text: String(block.thinking ?? "") });
    else if (block.type === "tool_use") parts.push({ type: "tool_call", id: String(block.id ?? ""), name: String(block.name ?? ""), input: block.input });
    else if (block.type === "tool_result") parts.push({ type: "tool_result", callID: String(block.tool_use_id ?? ""), content: toolContent(block.content).content, error: block.is_error === true });
    else if (block.type === "redacted_thinking") {
      unsupported += 1;
      parts.push({ type: "unsupported", reason: "encrypted reasoning block" });
    } else {
      unsupported += 1;
      parts.push({ type: "unsupported", reason: `unknown content type: ${String(block.type)}` });
    }
  }
  return { parts, unsupported };
}

function parseClaudeToolResults(blocks) {
  const results = [];
  let unsupported = 0;
  for (const block of blocks) {
    if (!isRecord(block)) {
      unsupported += 1;
      continue;
    }
    if (block.type === "tool_result") {
      const parsed = toolContent(block.content);
      unsupported += parsed.unsupported;
      results.push({ type: "tool_result", callID: String(block.tool_use_id ?? ""), content: parsed.content, error: block.is_error === true });
    } else if (block.type === "server_tool_result") {
      unsupported += 1;
      results.push({ type: "unsupported", reason: "server_tool_result block" });
    } else if (block.type !== "text") unsupported += 1;
  }
  return { results, unsupported };
}

function toolContent(content) {
  if (typeof content === "string") return { content, unsupported: 0 };
  if (Array.isArray(content)) {
    const text = content.filter((item) => isRecord(item) && item.type === "text").map((item) => String(item.text ?? ""));
    return { content: text.join("\n"), unsupported: content.filter((item) => !isRecord(item) || item.type !== "text").length };
  }
  if (isRecord(content)) return { content: JSON.stringify(content), unsupported: 0 };
  return { content: String(content ?? ""), unsupported: 0 };
}

const CODEX_TEXT_TYPES = new Set(["input_text", "output_text", "text"]);

function codexText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((item) => isRecord(item) && CODEX_TEXT_TYPES.has(item.type)).map((item) => String(item.text ?? "")).join("");
}

function codexToolOutput(output) {
  if (typeof output === "string") return { content: output, unsupported: 0 };
  if (Array.isArray(output)) {
    const text = output.filter((item) => isRecord(item) && CODEX_TEXT_TYPES.has(item.type)).map((item) => String(item.text ?? ""));
    return { content: text.join("\n"), unsupported: output.filter((item) => !isRecord(item) || !CODEX_TEXT_TYPES.has(item.type)).length };
  }
  if (isRecord(output)) return { content: JSON.stringify(output), unsupported: 0 };
  return { content: String(output ?? ""), unsupported: 0 };
}

function codexToolInput(type, payload) {
  if (type === "function_call") {
    const args = payload.arguments;
    const text = typeof args === "string" ? args : JSON.stringify(args ?? {});
    const parsed = safeParse(text);
    return isRecord(parsed) ? parsed : { raw: text };
  }
  return isRecord(payload.input) ? payload.input : { raw: JSON.stringify(payload.input ?? {}) };
}

function codexReasoning(summary) {
  if (!Array.isArray(summary)) return "";
  return summary.filter((item) => isRecord(item) && item.type === "summary_text").map((item) => String(item.text ?? "")).join("");
}

function parseCodexSteps(objects) {
  const steps = [];
  let pending;
  let unsupported = 0;
  let seenMeta = false;
  for (const object of objects) {
    if (!isRecord(object)) throw new TranscriptError("Expected JSON object");
    const type = object.type;
    if (type === "session_meta") {
      seenMeta = true;
      continue;
    }
    if (type === "turn_context" || type === "event_msg" || type === "world_state") continue;
    if (type !== "response_item" || !isRecord(object.payload)) {
      unsupported += 1;
      continue;
    }
    const payload = object.payload;
    const itemType = payload.type;
    if (itemType === "message") {
      const text = codexText(payload.content);
      if (payload.role === "user") {
        if (pending) {
          steps.push(markUnpaired(pending));
          pending = undefined;
        }
        steps.push({ role: "user", parts: [{ type: "text", text }] });
      } else if (payload.role === "assistant") {
        if (pending && pending.role === "assistant") {
          if (allCallsPaired(pending)) {
            steps.push(pending);
            pending = text ? { role: "assistant", parts: [{ type: "text", text }] } : undefined;
          } else if (text) pending.parts.push({ type: "text", text });
        } else if (text) pending = { role: "assistant", parts: [{ type: "text", text }] };
        else unsupported += 1;
      }
    } else if (itemType === "function_call" || itemType === "custom_tool_call") {
      pending = closeIfPaired(steps, pending);
      const call = { type: "tool_call", id: String(payload.call_id ?? ""), name: String(payload.name ?? ""), input: codexToolInput(itemType, payload) };
      if (pending && pending.role === "assistant") pending.parts.push(call);
      else {
        if (pending) steps.push(markUnpaired(pending));
        pending = { role: "assistant", parts: [call] };
      }
    } else if (itemType === "function_call_output" || itemType === "custom_tool_call_output") {
      const callID = String(payload.call_id ?? "");
      const parsed = codexToolOutput(payload.output);
      unsupported += parsed.unsupported;
      if (pending && pending.role === "assistant" && callsOf(pending).some((call) => call.id === callID)) pending.parts.push({ type: "tool_result", callID, content: parsed.content });
      else unsupported += 1;
    } else if (itemType === "reasoning") {
      pending = closeIfPaired(steps, pending);
      const text = codexReasoning(payload.summary);
      if (!text) {
        unsupported += 1;
        if (pending && pending.role === "assistant") pending.parts.push({ type: "unsupported", reason: "encrypted reasoning block" });
      } else if (pending && pending.role === "assistant") pending.parts.push({ type: "reasoning", text });
      else {
        if (pending) steps.push(markUnpaired(pending));
        pending = { role: "assistant", parts: [{ type: "reasoning", text }] };
      }
    } else unsupported += 1;
  }
  if (!seenMeta) throw new TranscriptError("Missing session_meta record in Codex transcript");
  if (pending) steps.push(markUnpaired(pending));
  return { steps, unsupported };
}

/**
 * The events of a session log holding a transcript's conversation, in order, each `[type, data, options]` as
 * DeepSeek Harness's `session.append` takes a batch. The first step opens with an empty system message without
 * sections, which the runtime rebuilds from the agent's own prompt at the next step. Consecutive user messages join
 * into one; each assistant message is a step of the turn its user message opened, with its tool calls and their
 * results (a call the transcript left unanswered gets `UNPAIRED_RESULT` as an error). Reasoning, which the runtime
 * cannot replay for another model, and parts it cannot hold are dropped, each with a reason.
 * @param {ReturnType<typeof parseTranscript>} transcript
 * @param {{ preset?: string | null, id?: () => string }} [options]  `preset`: the agent preset the session continues on
 * @returns {{ events: [string, object, object?][], messages: number, dropped: string[] }}
 * @throws {TranscriptError}  when the transcript holds no user message, or starts with an assistant's
 */
export function transcriptEvents(transcript, { preset = null, id = () => crypto.randomUUID() } = {}) {
  const hasUser = transcript.steps.some((step) => step.role === "user" && step.parts.some((part) => part.type === "text" && part.text.trim()));
  if (!hasUser) throw new TranscriptError("The transcript contains no user messages. Nothing was imported.");
  const first = transcript.steps.find((step) => step.role === "user" || step.parts.some((part) => part.type === "text" || part.type === "tool_call"));
  if (first?.role === "assistant") throw new TranscriptError("Transcript starts with an assistant message. The first message must be from a user.");
  const source = transcript.sourceModel ? { provider: transcript.sourceModel.providerID, model: transcript.sourceModel.modelID } : { provider: transcript.format, model: "imported" };
  const events = [];
  const dropped = [];
  const append = { surfaceOp: "append" };
  if (preset) events.push(["agent-preset/selected", { agentPreset: preset }]);
  let turn = 0;
  let step = 0;
  let open = false;
  let answered = false;
  let messages = 0;
  /** User text waiting for its turn, so consecutive user messages make one. */
  let waiting = [];
  const close = () => {
    if (!open) return;
    events.push(["step/end", { turn, step }]);
    events.push(["turn/end", { turn, reason: { kind: "completed" } }]);
    open = false;
  };
  const startTurn = () => {
    close();
    turn += 1;
    step = 1;
    open = true;
    answered = false;
    events.push(["turn/start", { turn }]);
    events.push(["step/start", { turn, step }]);
    if (turn === 1) events.push(["system/message", { turn, step, message: { role: "system", content: [], source: { kind: "system-prompt" }, id: id() } }, append]);
    events.push(["user/message", { content: [{ type: "text", text: waiting.join("\n\n") }], source: { kind: "user" }, role: "user", id: id() }, append]);
    messages += 1;
    waiting = [];
  };
  for (const item of transcript.steps) {
    if (item.role === "user") {
      for (const part of item.parts) {
        if (part.type === "text" && part.text.trim()) waiting.push(part.text);
        else if (part.type === "unsupported") dropped.push(part.reason);
        else if (part.type !== "text") dropped.push(`a ${part.type} part of a user message`);
      }
      continue;
    }
    const content = [];
    const calls = [];
    const results = new Map();
    for (const part of item.parts) {
      if (part.type === "text" && part.text) content.push({ type: "text", text: part.text });
      else if (part.type === "tool_call") {
        const call = { type: "tool-call", id: part.id || id(), name: part.name, arguments: JSON.stringify(part.input ?? {}) };
        content.push(call);
        calls.push(call);
      } else if (part.type === "tool_result") results.set(part.callID, part);
      else if (part.type === "reasoning") dropped.push("reasoning, which cannot be replayed to another model");
      else if (part.type === "unsupported") dropped.push(part.reason);
      else if (part.type === "error" && !/^Unpaired tool call/.test(part.message)) dropped.push(part.message);
    }
    if (!content.length) continue;
    if (waiting.length) startTurn();
    if (!open) throw new TranscriptError("Transcript starts with an assistant message. The first message must be from a user.");
    if (answered) {
      events.push(["step/end", { turn, step }]);
      step += 1;
      events.push(["step/start", { turn, step }]);
    }
    events.push(["assistant/message", { turn, step, message: { role: "assistant", content, source: { kind: "model", ...source }, id: id() }, stream: [] }, append]);
    messages += 1;
    for (const call of calls) events.push(["tool/call", { turn, step, callId: call.id, name: call.name, arguments: call.arguments }]);
    for (const call of calls) {
      const result = results.get(call.id);
      const text = result ? result.content : UNPAIRED_RESULT;
      events.push(["tool/result", { turn, step, message: { role: "tool", source: { kind: "tool", callId: call.id }, toolCallId: call.id, content: [{ type: "text", text }], isError: result ? result.error === true : true, id: id() } }, append]);
    }
    answered = true;
  }
  if (waiting.length) startTurn();
  close();
  return { events, messages, dropped };
}
