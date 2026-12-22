// The trace of a harness node of a run: `<node>.trace.jsonl` in the run's log folder, one line per session event of
// the node's agents, as DeepSeek Harness writes them, cut for size, plus a `littlewhale/agent` line naming the
// LittleWhale agent behind each session and how it compacts. Runs logged by the runtime LittleWhale used before
// its engine also hold a `littlewhale/presets` line; web/public/trace-stats.js reads both. The trace holds the node's
// current conversation: when the node starts a new one, the trace it had is set aside in the log folder's
// `conversations/<node>/<n>.trace.jsonl`, numbered from 1. This module reads, shapes, and sets aside trace lines; it
// does not decide when they are written.
import { mkdir, readFile, readdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { headerTools, messageTokens } from "./public/trace-stats.js";

/** Session events left out of a trace: the inbox's bookkeeping. */
export const UNTRACED = new Set(["agent/inbox/spliced"]);
/** Characters of one string kept in a trace. */
const TRACE_TEXT = 20000;

/** The trace file of a harness node, in a run's log folder. */
export const traceFile = (folder, nodeId) => join(folder, `${nodeId}.trace.jsonl`);

/** The folder of a run's log folder that holds the traces of its nodes' earlier conversations. */
export const CONVERSATIONS = "conversations";

/**
 * Set a harness node's trace aside when the node starts a new conversation: it moves to
 * `conversations/<node>/<n>.trace.jsonl`, n one more than the conversations set aside before. Resolves with the path
 * it moved to, or null when the node had no trace.
 * @param {string} folder  the run's log folder
 * @param {string} nodeId
 * @returns {Promise<string | null>}
 */
export async function setTraceAside(folder, nodeId) {
  const kept = join(folder, CONVERSATIONS, nodeId);
  await mkdir(kept, { recursive: true });
  const numbers = (await readdir(kept).catch(() => [])).map((name) => Number(/^(\d+)\.trace\.jsonl$/.exec(name)?.[1] ?? 0));
  const to = join(kept, `${Math.max(0, ...numbers) + 1}.trace.jsonl`);
  try {
    await rename(traceFile(folder, nodeId), to);
    return to;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/** Long strings of an event cut to `TRACE_TEXT` characters. */
function shorten(value) {
  if (typeof value === "string") return value.length > TRACE_TEXT ? `${value.slice(0, TRACE_TEXT)}… [${value.length - TRACE_TEXT} more characters]` : value;
  if (Array.isArray(value)) return value.map(shorten);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shorten(item)]));
  return value;
}

/**
 * What a harness node's agents did, as DeepSeek Harness's session events `{sessionId, type, seq, time, data}`, in
 * the order they came: the root session's and its subagents'. `folder` is the run's log folder.
 * @param {string} folder
 * @param {string} nodeId
 * @returns {Promise<object[]>}
 */
export async function readTrace(folder, nodeId) {
  if (!folder || !/^[\w-]+$/.test(nodeId)) return [];
  try {
    const text = await readFile(traceFile(folder, nodeId), "utf8");
    return text.split("\n").filter(Boolean).flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

/**
 * One trace line for a session event. A request's tools are kept as their names and prices; a message keeps its
 * place in the model's context (`surfaceOp`) and its price (`tokens`), both taken before long strings are cut.
 * @param {string} sessionId
 * @param {{ type: string, seq: number, time: number, data?: object, surfaceOp?: object }} event
 * @returns {object}
 */
export function traceLine(sessionId, event) {
  const line = { sessionId, type: event.type, seq: event.seq, time: event.time };
  if (event.type === "request/header") {
    line.data = { reason: event.data?.reason ?? null, tools: headerTools(event.data?.header ?? event.data) };
    return line;
  }
  const tokens = messageTokens(event);
  if (tokens) line.tokens = tokens;
  if (event.surfaceOp !== undefined) line.surfaceOp = event.surfaceOp;
  line.data = shorten(event.data);
  return line;
}

/**
 * The line naming the LittleWhale agent a session runs, who launched it, and how it compacts.
 * @param {string} sessionId
 * @param {{ agentId: string | null, name: string | null, parent: string | null, compaction: object | null }} agent
 * @param {number} [time]
 * @returns {object}
 */
export function agentLine(sessionId, { agentId, name, parent, compaction }, time = Date.now()) {
  return { sessionId, type: "littlewhale/agent", seq: null, time, data: { agentId, name, parent, compaction } };
}

/**
 * A few words on what a session event says an agent is doing, or null.
 * @param {{ type?: string, data?: object }} event
 * @returns {string | null}
 */
export function activityOfEvent(event) {
  const type = event?.type;
  if (typeof type !== "string") return null;
  const name = event.data?.name ?? event.data?.toolName ?? event.data?.call?.name;
  if (type.includes("tool") && typeof name === "string") return `Using ${name}`;
  if (type.startsWith("subagent")) return "Working with subagents";
  if (type.includes("compact")) return "Compacting its context";
  if (type === "step/start") return "Thinking";
  if (type === "plugin:littlewhale/smart-planner") return event.data?.activity ?? null;
  return null;
}
