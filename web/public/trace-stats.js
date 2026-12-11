// What a harness node's trace says about its agents, with no DOM: the tree of its agents (the harness's own agent
// and the subagents each one launched) and the statistics of their model calls: tokens, split by what they were
// spent on, and times. Shared by the server (runs-api.mjs) and the browser (runs.js). The events are DeepSeek
// Harness's session events `{sessionId, type, seq, time, data}`, as a run's trace keeps them (trace-log.mjs), with
// a `littlewhale/agent` line naming the LittleWhale agent behind each session and how it compacts. Traces logged
// before the engine name them by preset instead, in one `littlewhale/presets` line.

/**
 * The agents of a harness node: its own agent first, then each subagent, with the agent that launched it.
 * @param {object[]} events  the node's trace
 * @param {string | null} rootId  the harness's own session; the first session seen when null
 * @returns {{id: string, parent: string | null, name: string, label: string, model: string | null, active: boolean,
 *   root: boolean, agentName: string | null}[]}  `agentName` is the LittleWhale agent the session runs, when the
 *   trace's `littlewhale/agent` (or older `littlewhale/presets`) line says
 */
export function agentTree(events, rootId = null) {
  const agents = new Map();
  let presets = null;
  const named = new Map(); // session -> its littlewhale/agent line's data
  const add = (id, fields = {}) => {
    if (!agents.has(id)) agents.set(id, { id, parent: null, name: "", label: "", model: null, active: false, root: false, turns: 0, open: false, preset: null });
    return Object.assign(agents.get(id), fields);
  };
  for (const event of events) {
    const agent = add(event.sessionId);
    const data = event.data ?? {};
    if (event.type === "littlewhale/presets") presets = data;
    else if (event.type === "littlewhale/agent") {
      named.set(event.sessionId, data);
      if (data.parent && !agent.parent) agent.parent = data.parent;
    }
    else if (event.type === "agent-preset/selected" && data.agentPreset) agent.preset = data.agentPreset;
    else if (event.type === "subagent/catalog" && data.childId) add(data.childId, { parent: event.sessionId, name: data.name ?? "", label: data.label ?? data.name ?? "" });
    else if (event.type === "subagent/descriptor") {
      if (data.agentModel) agent.model = data.agentModel;
      if (data.label && !agent.label) agent.label = data.label;
    } else if (event.type === "turn/start") {
      agent.turns += 1;
      agent.open = true;
    } else if (event.type === "turn/end") agent.open = false;
    else if (event.type === "assistant/message" && data.message?.source?.model) agent.model = data.message.source.model;
  }
  const list = [...agents.values()];
  const root = list.find((agent) => agent.id === rootId) ?? list.find((agent) => !agent.parent) ?? null;
  for (const agent of list) {
    agent.root = agent === root;
    agent.active = agent.open;
    // The LittleWhale agent behind the session, by the preset it runs: the lead's for the harness's own session.
    const preset = named.get(agent.id) ?? presets?.presets?.[agent.preset ?? (agent.root ? presets.lead : agent.name)] ?? null;
    agent.agentName = preset?.name ?? null;
    agent.agentId = preset?.agentId ?? null;
    delete agent.preset;
    if (agent.root) agent.name = agent.name || preset?.name || "lead";
    // A subagent whose launch was not seen hangs from the harness's own agent.
    else if (!agent.parent && root) agent.parent = root.id;
    agent.label = agent.label || agent.name || agent.id.slice(0, 8);
    delete agent.open;
    delete agent.turns;
  }
  return root ? [root, ...list.filter((agent) => agent !== root)] : list;
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const sum = (values) => values.reduce((total, value) => total + value, 0);

/** An empty set of statistics, the shape `traceStats` returns. */
export function emptyStats() {
  return {
    agents: 0,
    turns: 0,
    steps: 0,
    calls: 0,
    toolCalls: 0,
    toolErrors: 0,
    tokens: { prompt: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, reasoning: 0, text: 0, tools: 0, total: 0, estimated: false },
    times: { firstToken: null, call: null, generation: 0, model: 0, tools: 0, tool: null, tokensPerSecond: null, wall: 0 },
    models: {},
    tools: {},
  };
}

/**
 * The statistics of the model calls in a trace, or of the sessions `sessions` names.
 *
 * Tokens: `prompt` is everything the model was sent: `input` new to the provider, `cacheRead` read from its cache,
 * and `cacheWrite` written to it; `output` is what the model wrote, split into `reasoning` (the provider's count when it
 * gives one), `text`, and `tools` (the arguments of its tool calls). Where the provider does not split the output,
 * it is split by the characters of each part, and `estimated` says so.
 * Times, in milliseconds: `firstToken` and `call` are medians, from the start of a step to the model's first and last
 * chunk; `generation` sums the time between first and last chunk, from which `tokensPerSecond` comes; `model` sums
 * whole calls, `tools` the time tools ran (`tool` their median); `wall` spans the first event to the last.
 */
export function traceStats(events, { sessions = null } = {}) {
  const stats = emptyStats();
  const keep = sessions ? new Set(sessions) : null;
  const stepStart = new Map();
  const toolStart = new Map();
  const firstTokens = [];
  const callTimes = [];
  const toolTimes = [];
  const seen = new Set();
  let first = Infinity;
  let last = -Infinity;
  for (const event of events) {
    if (keep && !keep.has(event.sessionId)) continue;
    seen.add(event.sessionId);
    if (Number.isFinite(event.time)) {
      first = Math.min(first, event.time);
      last = Math.max(last, event.time);
    }
    const data = event.data ?? {};
    switch (event.type) {
      case "turn/start":
        stats.turns += 1;
        break;
      case "step/start":
        stats.steps += 1;
        stepStart.set(event.sessionId, event.time);
        break;
      case "tool/call":
        stats.toolCalls += 1;
        toolStart.set(data.callId, { time: event.time, name: data.name ?? "tool" });
        stats.tools[data.name ?? "tool"] = (stats.tools[data.name ?? "tool"] ?? 0) + 1;
        break;
      case "tool/result": {
        const id = data.message?.toolCallId ?? data.message?.source?.callId;
        const started = toolStart.get(id);
        if (data.message?.isError) stats.toolErrors += 1;
        if (started && Number.isFinite(event.time)) {
          toolTimes.push(Math.max(0, event.time - started.time));
          toolStart.delete(id);
        }
        break;
      }
      case "assistant/message":
        addCall(stats, event, data, stepStart.get(event.sessionId), firstTokens, callTimes);
        break;
      default:
        break;
    }
  }
  stats.agents = seen.size;
  stats.tokens.prompt = stats.tokens.input + stats.tokens.cacheRead + stats.tokens.cacheWrite;
  stats.tokens.total = stats.tokens.prompt + stats.tokens.output;
  stats.times.firstToken = median(firstTokens);
  stats.times.call = median(callTimes);
  stats.times.model = sum(callTimes);
  stats.times.tools = sum(toolTimes);
  stats.times.tool = median(toolTimes);
  stats.times.tokensPerSecond = stats.times.generation > 0 ? (stats.tokens.output / stats.times.generation) * 1000 : null;
  stats.times.wall = Number.isFinite(first) && last > first ? last - first : 0;
  return stats;
}

/** Count one model call: its tokens, split by what they were spent on, and its times. */
function addCall(stats, event, data, started, firstTokens, callTimes) {
  stats.calls += 1;
  const usage = data.usage ?? {};
  const content = data.message?.content ?? [];
  const chars = { reasoning: 0, text: 0, tools: 0 };
  for (const block of content) {
    if (block.type === "reasoning") chars.reasoning += (block.text ?? "").length;
    else if (block.type === "text") chars.text += (block.text ?? "").length;
    else if (block.type === "tool-call") chars.tools += (block.name ?? "").length + (typeof block.arguments === "string" ? block.arguments.length : JSON.stringify(block.arguments ?? "").length);
  }
  const output = usage.outputTokens ?? 0;
  const input = usage.inputTokens ?? 0;
  stats.tokens.input += input;
  stats.tokens.output += output;
  stats.tokens.cacheRead += usage.cacheReadTokens ?? 0;
  stats.tokens.cacheWrite += usage.cacheWriteTokens ?? 0;
  // The provider's reasoning count when it gives one; the rest of the output split by characters.
  let reasoning = Number.isFinite(usage.reasoningTokens) ? Math.min(usage.reasoningTokens, output) : null;
  const known = reasoning !== null;
  const shares = known ? chars.text + chars.tools : chars.reasoning + chars.text + chars.tools;
  const rest = known ? output - reasoning : output;
  if (!known) reasoning = shares ? Math.round((rest * chars.reasoning) / shares) : 0;
  const tools = shares ? Math.round((rest * chars.tools) / shares) : 0;
  stats.tokens.reasoning += reasoning;
  stats.tokens.tools += tools;
  stats.tokens.text += Math.max(0, output - reasoning - tools);
  if (output && (!known || chars.tools)) stats.tokens.estimated = true;
  const model = data.message?.source?.model ?? "unknown";
  const perModel = (stats.models[model] ??= { calls: 0, prompt: 0, output: 0 });
  perModel.calls += 1;
  perModel.prompt += input + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
  perModel.output += output;
  // Times come from the chunks the model streamed: the first and the last, against the start of the step.
  const times = (data.stream ?? []).flatMap((chunk) => [chunk.time, chunk.time0]).filter(Number.isFinite);
  if (!times.length) return;
  const firstChunk = Math.min(...times);
  const lastChunk = Math.max(...times);
  stats.times.generation += lastChunk - firstChunk;
  if (Number.isFinite(started) && firstChunk >= started) {
    firstTokens.push(firstChunk - started);
    callTimes.push(lastChunk - started);
  }
}

// ---- What fills an agent's context window ----
//
// The provider counts each request's prompt as a whole; what the prompt holds is priced here as DeepSeek Harness's
// token meter prices it (packages/llm/token-meter/src/estimate.ts): four characters a token, with a little framing
// for each block and message. The parts are then scaled so that, at the agent's last model call, they add up to the
// prompt the provider counted. The trace prices each message before it shortens it (`event.tokens`), and keeps each
// request's tools as their names and prices.

const CHARS_PER_TOKEN = 4;
const BLOCK_OVERHEAD = 4;
const ROLE_OVERHEAD = 4;
const priceText = (length) => Math.ceil(length / CHARS_PER_TOKEN);
const SURFACE = new Set(["system/message", "developer/message", "user/message", "assistant/message", "tool/result"]);
/** Message sources that a person or another agent wrote, as trace.js counts them. */
const SAID_SOURCES = new Set(["user", "agent-message", "littlewhale-user"]);
const MEMORY_TOOLS = new Set(["memory_read", "memory_write", "memory_delete"]);

/** What a context holds, in the order the properties show it. */
export const CONTEXT_PARTS = [
  { id: "system", label: "System prompt" },
  { id: "tools", label: "Tools" },
  { id: "memory", label: "Memory" },
  { id: "context", label: "Added context" },
  { id: "messages", label: "Messages" },
  { id: "thinking", label: "Thinking" },
  { id: "toolCalls", label: "Tool calls" },
  { id: "toolResults", label: "Tool results" },
];
const emptyParts = () => Object.fromEntries(CONTEXT_PARTS.map((part) => [part.id, 0]));

/**
 * The price of one message of a session event, by what it holds: `text` (and every block that is not reasoning or a
 * tool call), `reasoning`, and `tools` (tool calls), with the message's framing in `text`. Null for other events.
 */
export function messageTokens(event) {
  if (!SURFACE.has(event?.type)) return null;
  const data = event.data ?? {};
  const message = event.type === "user/message" ? data : data.message ?? {};
  const content = Array.isArray(message.content) ? message.content : [];
  const price = { text: 0, reasoning: 0, tools: 0 };
  if (event.type === "system/message") {
    let characters = 0;
    for (const block of content) {
      const text = block.type === "text" ? String(block.text ?? "").trim() : JSON.stringify(block);
      if (!text.length) continue;
      if (characters) characters += 2;
      characters += text.length;
    }
    price.text = characters ? priceText(characters) + ROLE_OVERHEAD : 0;
    return price;
  }
  for (const block of content) {
    if (block.type === "text") price.text += priceText(String(block.text ?? "").length) + BLOCK_OVERHEAD;
    else if (block.type === "reasoning") price.reasoning += priceText(String(block.text ?? "").length) + BLOCK_OVERHEAD;
    else if (block.type === "tool-call") {
      const args = typeof block.arguments === "string" ? block.arguments : JSON.stringify(block.arguments ?? "");
      price.tools += priceText(String(block.name ?? "").length) + priceText(args.length) + BLOCK_OVERHEAD;
    } else price.text += BLOCK_OVERHEAD + priceText(JSON.stringify(block).length);
  }
  price.text += ROLE_OVERHEAD;
  return price;
}

/** The price of one tool's schema. */
export const toolTokens = (schema) => priceText(JSON.stringify(schema ?? {}).length);

/** A `request/header` event's tools, as the trace keeps them: each tool's name and price. */
export function headerTools(data) {
  return (Array.isArray(data?.tools) ? data.tools : []).map((tool) => ({ name: String(tool?.name ?? "tool"), tokens: Number.isFinite(tool?.tokens) ? tool.tokens : toolTokens(tool) }));
}

/** A context source's kind as people read it: "littlewhale-harness-rules" is "Harness rules". */
const kindLabel = (kind) => {
  const words = String(kind ?? "context").replace(/^littlewhale-/, "").replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
/** What a piece of added context is: the names of its sections, or its summary, or its first line. */
const contextText = (source, content) =>
  (Array.isArray(source?.sections) && source.sections.length ? source.sections.map((section) => section.name).join(", ") : null) ?? source?.summary ?? firstLine(content);

const firstLine = (content) => {
  const text = (Array.isArray(content) ? content : []).filter((block) => block.type === "text").map((block) => block.text ?? "").join(" ").trim();
  return text.split("\n")[0].slice(0, 80);
};

/**
 * What fills one session's context window now, from its trace.
 * @param {object[]} events  the trace (other sessions' events are skipped)
 * @param {string} sessionId
 * @returns {{sessions: 1, model: string | null, window: number | null, measured: number | null, used: number,
 *   parts: Record<string, number>, items: {tools: object[], memory: object[], context: object[]}, compactions: number,
 *   compaction: object | null, preset: string | null, estimated: boolean}}
 *   `measured` is the prompt the provider counted at the last model call; `used` the parts' sum, scaled to it;
 *   `compaction` is how the agent compacts, from the trace's line about the agent, with `at`, the tokens it compacts at.
 */
export function sessionContext(events, sessionId) {
  const nodes = []; // the surface, in order: {seq, part prices, item}
  const toolNames = new Map(); // callId -> tool name
  let tools = [];
  let window = null;
  let model = null;
  let measured = null;
  let scale = 1;
  let compactions = 0;
  let preset = null;
  let presets = null;
  let own = null; // this session's littlewhale/agent line's data
  let root = false;
  const totalOf = () => tools.reduce((sum, tool) => sum + tool.tokens, tools.length ? BLOCK_OVERHEAD : 0) + nodes.reduce((sum, node) => sum + node.total, 0);
  for (const event of events) {
    if (event.type === "littlewhale/presets") {
      presets = event.data ?? null;
      if (event.sessionId === sessionId) root = true;
      continue;
    }
    if (event.type === "littlewhale/agent") {
      if (event.sessionId === sessionId) own = event.data ?? null;
      continue;
    }
    if (event.sessionId !== sessionId) continue;
    const data = event.data ?? {};
    if (event.type === "request/header") tools = headerTools(data);
    else if (event.type === "request/context") {
      if (Number.isFinite(data.contextWindow)) window = data.contextWindow;
      if (data.model) model = data.model;
    } else if (event.type === "agent-preset/selected" && data.agentPreset) preset = data.agentPreset;
    else if (event.type === "tool/call" && data.callId) toolNames.set(data.callId, data.name ?? "tool");
    if (!SURFACE.has(event.type)) continue;
    if (event.type === "assistant/message" && data.usage) {
      const usage = data.usage;
      const prompt = (usage.inputTokens ?? 0) + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
      const estimate = totalOf();
      if (prompt > 0) {
        measured = prompt;
        if (estimate > 0) scale = prompt / estimate;
      }
      if (data.message?.source?.model) model = data.message.source.model;
    }
    const price = event.tokens ?? messageTokens(event);
    const parts = emptyParts();
    let item = null;
    if (event.type === "system/message") parts.system = price.text;
    else if (event.type === "developer/message") {
      parts.context = price.text;
      item = { kind: "context", label: kindLabel(data.message?.source?.kind ?? "developer"), text: contextText(data.message?.source, data.message?.content) };
    } else if (event.type === "user/message") {
      const source = data.source ?? {};
      const kind = source.kind ?? "user";
      if (SAID_SOURCES.has(kind)) parts.messages = price.text;
      else if (kind === "littlewhale-swarm" && source.form === "notice") {
        parts.memory = price.text;
        item = { kind: "memory", label: "Notice", text: source.summary ?? firstLine(data.content) };
      } else {
        parts.context = price.text;
        item = { kind: "context", label: kindLabel(kind), text: contextText(source, data.content) };
      }
    } else if (event.type === "assistant/message") {
      parts.messages = price.text;
      parts.thinking = price.reasoning;
      parts.toolCalls = price.tools;
    } else {
      const callId = data.message?.toolCallId ?? data.message?.source?.callId;
      const name = toolNames.get(callId) ?? "tool";
      if (MEMORY_TOOLS.has(name)) {
        parts.memory = price.text;
        item = { kind: "memory", label: name, text: firstLine(data.message?.content) };
      } else parts.toolResults = price.text;
    }
    const node = { seq: event.seq, parts, total: Object.values(parts).reduce((a, b) => a + b, 0), item };
    const op = event.surfaceOp;
    if (op && typeof op === "object" && op.op === "replace") {
      // Every compaction, a summary, a pruning, or dropped turns, replaces part of the context.
      compactions += 1;
      const start = nodes.findIndex((entry) => entry.seq === op.startSeq);
      const end = nodes.findIndex((entry) => entry.seq === op.endSeq);
      if (start >= 0 && end >= start) nodes.splice(start, end - start + 1, node);
      else nodes.push(node);
    } else nodes.push(node);
  }
  const parts = emptyParts();
  for (const node of nodes) for (const id of Object.keys(parts)) parts[id] += node.parts[id];
  parts.tools = tools.length ? tools.reduce((sum, tool) => sum + tool.tokens, BLOCK_OVERHEAD) : 0;
  for (const id of Object.keys(parts)) parts[id] = Math.round(parts[id] * scale);
  const used = Object.values(parts).reduce((a, b) => a + b, 0);
  const items = { tools: tools.map((tool) => ({ name: tool.name, tokens: Math.round(tool.tokens * scale) })), memory: [], context: [] };
  for (const node of nodes) if (node.item) items[node.item.kind].push({ ...node.item, tokens: Math.round(node.total * scale) });
  // How the agent compacts: its preset's, or the lead's for the harness's own session.
  const named = preset ?? (root ? presets?.lead ?? null : null);
  const setting = own?.compaction ?? (named ? presets?.presets?.[named]?.compaction ?? null : null);
  const compaction = setting ? { ...setting, at: setting.auto && window && Number.isFinite(setting.thresholdPercent) ? Math.round((window * setting.thresholdPercent) / 100) : null } : null;
  return { sessions: 1, model, window, measured, used, parts, items, compactions, compaction, preset: named, estimated: true };
}

/** What fills the context windows of several sessions, added up: the same parts, with no window. */
export function contextTotals(events, sessionIds) {
  return sumContexts([...new Set(sessionIds)].map((id) => sessionContext(events, id)));
}

/** Several contexts added up, those of sessions with nothing in context left out: the same parts, with no window. */
export function sumContexts(contexts) {
  const total = { sessions: 0, model: null, window: null, measured: null, used: 0, parts: emptyParts(), items: { tools: [], memory: [], context: [] }, compactions: 0, compaction: null, preset: null, estimated: true };
  for (const one of contexts) {
    if (!one?.used) continue;
    total.sessions += one.sessions ?? 1;
    total.used += one.used;
    total.compactions += one.compactions;
    for (const part of Object.keys(total.parts)) total.parts[part] += one.parts[part] ?? 0;
  }
  return total;
}
