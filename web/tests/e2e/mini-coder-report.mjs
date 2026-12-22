// The tuning report of a run of Mini Coder's acceptance scenario: what a person reads after a run to see how the model
// went about it, which tools it used, and where it went wrong, so as to correct a prompt. It is made from the run's
// trace alone (web/trace-log.mjs), as plain functions; mini-coder-acceptance.mjs gathers what goes in and saves it.
// It is short on purpose: texts are cut, and the trace, whose place it gives, has them whole.
import { join } from "node:path";
import { agentTree, sessionContext, traceStats } from "../../public/trace-stats.js";

/** The characters kept of a thought, an argument, a tool's failure, and a brief or its answer. */
const KEPT = { thought: 200, argument: 120, failure: 300, brief: 400 };
/** Arguments whose length says enough: the text of a file. */
const BULK = new Set(["content", "old_string", "new_string"]);
/** The engine's records of something that went wrong or was stepped in for, and the words for each. */
const RECORDS = {
  "model-request-retry": "model request",
  "abnormal-finish": "answer that ended badly",
  "stream-timeouts": "stalled answer",
  "output-cut-recovery": "answer cut at its limit",
  "offline-wait": "provider out of reach",
  "step-limit": "step limit",
  "repeated-calls": "repeated call",
  "compaction-triggers": "compaction",
  "compaction-limits-and-refusals": "compaction",
  "summary-compaction": "compaction",
};
/** Records of those that say things are as before. */
const CALM = new Set(["give-back"]);

const oneLine = (text) => String(text ?? "").trim().replace(/\s*\n\s*/g, " / ").replace(/[ \t]+/g, " ");
const cut = (text, most) => {
  const line = oneLine(text);
  return line.length > most ? `${line.slice(0, most)}… (${String(text).length} characters)` : line;
};
const textOf = (content) => (Array.isArray(content) ? content : []).filter((block) => block.type === "text").map((block) => block.text ?? "").join("\n");

/** A length of time as a person says it: 340 ms, 7.2 s, 3 min 05 s. */
export function duration(ms) {
  if (!Number.isFinite(ms)) return "?";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)} s`;
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, "0")} s`;
}
const at = (ms) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `+${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};
const count = (tokens) => (tokens < 1000 ? String(tokens) : `${(tokens / 1000).toFixed(1)}k`);

/** A tool call's arguments in a line. A subagent's brief is kept longer: it is what the lead is judged by. */
function callText(name, given) {
  let args;
  try {
    args = typeof given === "string" ? JSON.parse(given) : given;
  } catch {
    // The trace keeps the first characters of a long call, such as a whole page written at once, and says how many more it had.
    const more = /… \[(\d+) more characters\]$/.exec(given);
    if (!more) return `arguments that are not JSON: ${cut(given, KEPT.argument)}`;
    const path = /"(?:file_path|path)"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(given);
    return `${path ? `file_path: ${JSON.parse(path[1])}, ` : ""}${given.length - more[0].length + Number(more[1])} characters in all`;
  }
  if (!args || typeof args !== "object") return "";
  if (name === "subagent") return `${args.agent ?? "no agent named"}: ${cut(args.prompt, KEPT.brief)}`;
  return Object.entries(args)
    .map(([key, value]) => {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return BULK.has(key) ? `${key} of ${text.length} characters` : `${key}: ${cut(text, KEPT.argument)}`;
    })
    .join(", ");
}

/** What one agent did, in order, a line for each thought, answer, and tool call; and its trouble, `[time, line]` each. */
function story(events, agent, start) {
  const lines = [];
  const trouble = [];
  const results = new Map(events.filter((event) => event.type === "tool/result").map((event) => [event.data.message?.toolCallId ?? event.data.message?.source?.callId, event]));
  let step = null;
  let calls = 0;
  for (const event of events) {
    const data = event.data ?? {};
    const when = at(event.time - start);
    const wrong = (text) => trouble.push([event.time, `${when} ${agent}: ${text}`]);
    if (event.type === "step/start") step = event.time;
    else if (event.type === "assistant/message") {
      const content = data.message?.content ?? [];
      const thought = content.filter((block) => block.type === "reasoning").map((block) => block.text ?? "").join("\n");
      const said = textOf(content);
      const parts = [];
      if (thought.trim()) parts.push(`thought: ${cut(thought, KEPT.thought)}`);
      if (said.trim()) parts.push(`said: ${cut(said, KEPT.brief)}`);
      lines.push(`${when} after ${duration(event.time - step)}, ${parts.join("; ") || "no words"}`);
    } else if (event.type === "tool/call") {
      const result = results.get(data.callId);
      const text = textOf(result?.data.message?.content);
      const failed = result?.data.message?.isError === true;
      const outcome = !result ? "NO RESULT" : failed ? `FAILED after ${duration(result.time - event.time)}: ${cut(text, KEPT.failure)}` : duration(result.time - event.time);
      lines.push(`${when}   ${++calls}. ${data.name} (${callText(data.name, data.arguments)}): ${outcome}`);
      if (failed || !result) wrong(`${data.name} ${failed ? `failed: ${cut(text, KEPT.failure)}` : "never gave a result"}`);
      else if (data.name === "subagent") lines.push(`${at(result.time - start)}      got back: ${cut(text.replace(/<\/?task[^>]*>/g, ""), KEPT.brief)}`);
    } else if (event.type === "turn/end" && data.reason?.kind !== "completed") wrong(`its turn ended with ${data.reason?.kind ?? "no reason"}${data.reason?.error?.message ? `: ${cut(data.reason.error.message, KEPT.failure)}` : ""}`);
    else if (event.type === "user/message" && data.source?.form === "notice") wrong(`was told: ${cut(textOf(data.content), KEPT.failure)}`);
    else if (event.type.startsWith("plugin:littlewhale/")) {
      const feature = RECORDS[event.type.slice("plugin:littlewhale/".length)];
      if (!feature || CALM.has(data.kind)) continue;
      const why = [data.tool, data.failure?.message ?? data.message ?? data.reason ?? data.why].filter((part) => typeof part === "string").join(", ");
      // Null when the harness sets no limit on the retries, as Mini Coder's does.
      const limit = data.maxRetries ?? data.stallRetries ?? null;
      wrong(`${feature}, ${data.kind ?? "noted"}${data.retry ? ` ${data.retry}${limit === null ? "" : ` of ${limit}`}` : ""}${why ? `: ${cut(why, KEPT.failure)}` : ""}`);
    }
  }
  return { lines, trouble };
}

/** Rows of cells as lines of aligned columns. */
function columns(rows) {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((row) => row[i].length)));
  return rows.map((row) => row.map((cell, i) => cell.padEnd(widths[i])).join("  ").trimEnd());
}

/**
 * The report, as text.
 * @param {{ checks: { name: string, ok: boolean, detail: string }[], modelId: string, run: object | null, events: object[],
 *   sentAt?: number, waited: number | null, folder: string | null, logs: string | null, screenshot: string | null }} seen
 *   `events` is the trace of the harness's node; `sentAt` when the request was sent, and `waited` the milliseconds until
 *   its answer, or until the time limit; `folder` the environment's, its real path, and `logs` the run's; `screenshot` the picture of the game in the chat
 * @returns {string}
 */
export function tuningReport({ checks, modelId, run, events, sentAt, waited, folder, logs, screenshot }) {
  const wrong = checks.filter((check) => !check.ok).length;
  const report = [
    `# Mini Coder on ${modelId}: ${wrong ? `${wrong} of ${checks.length} checks FAILED` : `all ${checks.length} checks passed`}`,
    "",
    ...checks.map((check) => `- ${check.ok ? "ok" : "FAILED"}: ${check.name}${check.detail ? ` (${check.detail})` : ""}`),
  ];
  const start = sentAt ?? events[0]?.time ?? 0;
  const here = (text) => (folder ? text.replaceAll(`${folder}/`, "") : text);
  const agents = agentTree(events, run?.sessions?.coder ?? null);
  const trouble = (run?.messages ?? []).filter((message) => message.error).map((message) => [Date.parse(message.at), `${at(Date.parse(message.at) - start)} the run: ${cut(message.text, KEPT.failure)}`]);
  if (agents.length) {
    const named = new Map();
    const rows = [["Agent", "Started", "Took", "Turns", "Model calls", "Tool calls", "Failed", "Tokens in", "Out", "Thinking", "Context at the end"]];
    const stories = [];
    let cost = 0;
    for (const agent of agents) {
      const own = events.filter((event) => event.sessionId === agent.id);
      const kind = agent.agentName ?? agent.label;
      named.set(kind, (named.get(kind) ?? 0) + 1);
      const name = agent.root ? `${kind}, the lead` : `${kind} ${named.get(kind)}`;
      const stats = traceStats(own);
      const context = sessionContext(own, agent.id);
      const window = context.window ? ` of ${count(context.window)}` : "";
      const first = own.find((event) => event.type === "turn/start")?.time ?? own[0]?.time;
      for (const { type, data } of own) if (type === "plugin:littlewhale/cost-accounting" && data.kind === "request" && Number.isFinite(data.cost)) cost += data.cost;
      rows.push([name, at(first - start), duration((own.at(-1)?.time ?? first) - first), String(stats.turns), String(stats.calls), String(stats.toolCalls), String(stats.toolErrors), count(stats.tokens.prompt), count(stats.tokens.output), count(stats.tokens.reasoning), `${count(context.used)}${window}${context.compactions ? `, compacted ${context.compactions} times` : ""}`]);
      const told = story(own, name, start);
      trouble.push(...told.trouble);
      stories.push("", `### ${name}`, "", "```", ...told.lines.map(here), "```");
    }
    report.push("", `Time waited for the answer: ${duration(waited)}. Cost: about $${cost.toFixed(4)}.`, "", "```", ...columns(rows), "```");
    report.push("", "## Trouble", "", ...(trouble.length ? trouble.sort((a, b) => a[0] - b[0]).map(([, line]) => `- ${here(line)}`) : ["None."]));
    report.push("", "## What each agent did", ...stories);
  }
  report.push("", "## Where it is", "");
  if (logs) report.push(`- Everything the agents wrote and read: ${join(logs, "coder.trace.jsonl")}`);
  if (folder) report.push(`- The files they made: ${folder}`);
  if (screenshot) report.push(`- The game in the chat: ${screenshot}`);
  if (!logs) report.push("No run was launched.");
  return `${report.join("\n")}\n`;
}
