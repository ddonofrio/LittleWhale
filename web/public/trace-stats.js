// What a harness node's trace says about its agents, with no DOM: the tree of its agents (the harness's own agent
// and the subagents each one launched) and the statistics of their model calls: tokens, split by what they were
// spent on, and times. Shared by the server (runs-api.mjs) and the browser (runs.js). The events are DeepSeek
// Harness's session events `{sessionId, type, seq, time, data}`, as the runtime keeps them (runtime/runner.mjs).

/**
 * The agents of a harness node: its own agent first, then each subagent, with the agent that launched it.
 * @param {object[]} events  the node's trace
 * @param {string | null} rootId  the harness's own session; the first session seen when null
 * @returns {{id: string, parent: string | null, name: string, label: string, model: string | null, active: boolean,
 *   root: boolean}[]}
 */
export function agentTree(events, rootId = null) {
  const agents = new Map();
  const add = (id, fields = {}) => {
    if (!agents.has(id)) agents.set(id, { id, parent: null, name: "", label: "", model: null, active: false, root: false, turns: 0, open: false });
    return Object.assign(agents.get(id), fields);
  };
  for (const event of events) {
    const agent = add(event.sessionId);
    const data = event.data ?? {};
    if (event.type === "subagent/catalog" && data.childId) add(data.childId, { parent: event.sessionId, name: data.name ?? "", label: data.label ?? data.name ?? "" });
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
    if (agent.root) agent.name = agent.name || "lead";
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
