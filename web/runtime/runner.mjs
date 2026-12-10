// Runs the harness nodes of LittleWhale runs on DeepSeek Harness. Each harness node of a run is one DeepSeek
// Harness runtime (`dsh --profile sdk`, driven through its SDK client), started on the node's first message with
// the patch dsh-patch.mjs builds, in the run's environment folder, and kept while the run is in progress. Each node
// keeps one session, so it remembers the conversation; its id is saved in the run, and a restarted server resumes
// it. A node at work can be steered, with a message its agent reads at its next step, or interrupted: its runtime
// closes, and the next message resumes the session. See web/README.md, "Runs".
import { appendFile, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPatch } from "./dsh-patch.mjs";
import { headerTools, messageTokens } from "../public/trace-stats.js";

const VENDOR = fileURLToPath(new URL("../../vendor/deepseek/", import.meta.url));
const SDK_CLIENT = join(VENDOR, "packages/sdk/client/lib/index.js");
const DSH_BIN = join(VENDOR, "apps/cli/lib/bin.js");

/** Session events left out of a trace: the inbox's bookkeeping. */
const UNTRACED = new Set(["agent/inbox/spliced"]);
/** Characters of one string kept in a trace. */
const TRACE_TEXT = 20000;

const traceFile = (folder, nodeId) => join(folder, `${nodeId}.trace.jsonl`);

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

/** Why DeepSeek Harness cannot start here, or null when it can. */
async function loadSdk() {
  try {
    return { sdk: await import(SDK_CLIENT) };
  } catch {
    return {
      error:
        "DeepSeek Harness is not built. Build it once with `cd vendor/deepseek && pnpm install && pnpm run build:artifacts` (Node 24 or later), then restart the LittleWhale server.",
    };
  }
}

/**
 * @param {object} options
 * @param {string} options.home  the LittleWhale home folder
 * @param {() => Promise<object>} options.context  the saved harnesses, swarms, agents, providers (with keys),
 *   environments, prompts (path -> text), and toolIds (path -> id)
 * @param {(runId: string, nodeId: string, answer: {text: string, error: boolean, sessionId: string | null}) => Promise<void>} options.onAnswer
 * @param {(run: object) => Promise<string>} options.logFolder  the folder a run's logs go in: its log group's
 */
export function createRunner({ home, context, onAnswer, logFolder }) {
  const nodes = new Map(); // `${runId}:${nodeId}` -> {dsh, session, notes}
  const activity = new Map(); // `${runId}:${nodeId}` -> {detail, interrupted, sessionId}: what the node is doing, in a few words
  const key = (runId, nodeId) => `${runId}:${nodeId}`;
  /** The folder of a node's live output and command inbox (cordis/live.mjs). */
  const liveFolder = (runId, nodeId) => join(home, "runs", runId, nodeId, "live");

  async function open(run, node) {
    const id = key(run.id, node.id);
    if (nodes.has(id)) return nodes.get(id);
    const { sdk, error } = await loadSdk();
    if (error) throw new Error(error);
    const saved = await context();
    const harness = saved.harnesses.find((item) => item.id === node.harnessId);
    if (!harness) throw new Error("This node's harness no longer exists.");
    const environment = saved.environments.find((item) => item.id === run.environmentId);
    if (!environment) throw new Error("This run's environment no longer exists.");
    await mkdir(environment.folder, { recursive: true });
    const folder = join(home, "runs", run.id);
    const built = buildPatch({
      ...saved,
      harness,
      root: environment.folder,
      stateDir: join(folder, node.id),
      liveDir: liveFolder(run.id, node.id),
      memoryDir: join(home, "swarm-memory"),
    });
    if (!built.route) throw new Error(built.notes.join(" ") || "No agent of this harness has a model.");
    await mkdir(folder, { recursive: true });
    const patch = join(folder, `${node.id}.cordis.patch.yml`);
    // JSON is YAML: the patch is written as JSON so no prompt text needs YAML quoting.
    await writeFile(patch, `${JSON.stringify(built.rows, null, 2)}\n`, { mode: 0o600 });
    const dsh = new sdk.DeepSeekHarness({
      dshBin: DSH_BIN,
      profile: "sdk",
      patches: [patch],
      dshHome: join(home, "dsh"),
      cwd: environment.folder,
      processCwd: environment.folder,
      provider: built.route.provider,
      model: built.route.model,
      ...(built.route.effort ? { reasoningEffort: built.route.effort } : {}),
      env: { ...process.env, ...built.env, DSH_PERMISSION_MODE: "workspace-write" },
      initializeTimeoutMs: 60_000,
    });
    const sessionId = run.sessions?.[node.id];
    let session;
    try {
      session = sessionId
        ? await dsh.resumeSession(sessionId).catch((error) => {
            console.warn(`LittleWhale: could not resume session ${sessionId}; starting a new one.`, error?.message ?? error);
            return dsh.session();
          })
        : dsh.session();
    } catch (error) {
      await dsh.close().catch(() => {});
      throw error;
    }
    const entry = { dsh, session, notes: built.notes, presets: built.presets };
    nodes.set(id, entry);
    return entry;
  }

  /** Send `text` to a harness node of a run; its answer arrives through `onAnswer`. */
  function send(run, nodeId, text) {
    const id = key(run.id, nodeId);
    if (activity.has(id)) return;
    const node = run.workflow.nodes.find((item) => item.id === nodeId);
    // This piece of work: an interrupt drops it, and only its own activity is cleared when it ends.
    const work = { detail: "Starting", interrupted: false, stopped: false, sessionId: null };
    activity.set(id, work);
    const doing = (detail) => {
      if (activity.get(id) === work) work.detail = detail;
    };
    (async () => {
      let answer;
      try {
        const entry = await open(run, node);
        work.sessionId = entry.session.id;
        if (work.interrupted) throw new Error("Interrupted.");
        doing("Thinking");
        const logs = await logFolder(run);
        await mkdir(logs, { recursive: true });
        const file = traceFile(logs, nodeId);
        // Which LittleWhale agent each preset is and how it compacts, under the harness's own session.
        let writing = appendFile(file, `${JSON.stringify({ sessionId: entry.session.id, type: "littlewhale/presets", seq: null, time: Date.now(), data: entry.presets })}\n`).catch(() => {});
        let failure = null; // why the agent's last turn ended in an error, as DeepSeek Harness says it
        const result = await entry.session.run(text, {
          onNotification: (notification) => {
            const detail = describe(notification);
            if (detail) doing(detail);
            const event = notification.params?.event;
            if (event?.type === "turn/end" && event.data?.reason?.kind === "error") failure = event.data.reason.error?.message ?? null;
            if (notification.method !== "session.event" || !event || UNTRACED.has(event.type)) return;
            const line = `${JSON.stringify(traceLine(notification.params.sessionId, event))}\n`;
            writing = writing.then(() => appendFile(file, line)).catch(() => {});
          },
        });
        await writing;
        const failed = result.finishReason === "error";
        answer = work.stopped
          ? { text: result.finalResponse?.trim() ? `${result.finalResponse}\n\n(Stopped by the user.)` : "Stopped by the user.", error: false, stopped: true, sessionId: result.sessionId }
          : { text: result.finalResponse || (failed ? `The agent stopped with an error${failure ? `: ${failure}` : "."}` : "(no answer)"), error: failed, sessionId: result.sessionId };
      } catch (error) {
        answer = { text: error?.message ?? String(error), error: true, sessionId: null };
      } finally {
        if (activity.get(id) === work) activity.delete(id);
      }
      // An interrupted node's answer is the interrupt's to give.
      if (work.interrupted) return;
      await onAnswer(run.id, nodeId, answer).catch((error) => console.error("LittleWhale: could not save an answer.", error));
    })();
  }

  /**
   * Stop what the working nodes of a run are doing: their runtimes close, and their answers are dropped. Returns
   * the session id of each node stopped, {nodeId: sessionId}, so the run can resume them.
   */
  async function interrupt(runId) {
    const stopped = {};
    const closing = [];
    for (const [id, work] of activity) {
      if (!id.startsWith(`${runId}:`)) continue;
      work.interrupted = true;
      activity.delete(id);
      const nodeId = id.slice(runId.length + 1);
      const entry = nodes.get(id);
      stopped[nodeId] = entry?.session.id ?? work.sessionId;
      nodes.delete(id);
      if (entry) closing.push(entry.dsh.close().catch(() => {}));
    }
    await Promise.all(closing);
    return stopped;
  }

  /** Give a working node's agent a message it reads at its next step. False when the node is not at work. */
  async function steer(runId, nodeId, text) {
    const entry = nodes.get(key(runId, nodeId));
    if (!entry || !activity.has(key(runId, nodeId))) return false;
    try {
      await entry.dsh.client.request("session/prompt", { sessionId: entry.session.id, contentBlocks: [{ type: "text", text }] });
      return true;
    } catch (error) {
      console.error("LittleWhale: could not steer an agent.", error);
      return false;
    }
  }

  /**
   * Give one agent of a working node, the node's own or a subagent, a command: `{sessionId, action: "message", text}`
   * steers it, `{sessionId, action: "stop"}` cancels what it is doing. Stopping the node's own agent ends its work,
   * and its answer says it was stopped. False when the node is not at work.
   */
  async function command(runId, nodeId, { sessionId, action, text = "" }) {
    const id = key(runId, nodeId);
    const work = activity.get(id);
    const entry = nodes.get(id);
    if (!work || !entry || typeof sessionId !== "string" || !/^[\w-]{1,100}$/.test(sessionId)) return false;
    if (action === "stop" && sessionId === entry.session.id) work.stopped = true;
    const inbox = join(liveFolder(runId, nodeId), "inbox");
    await mkdir(inbox, { recursive: true });
    const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`;
    await writeFile(join(inbox, `${name}.part`), JSON.stringify({ sessionId, action, text }));
    await rename(join(inbox, `${name}.part`), join(inbox, name));
    return true;
  }

  /** What the models of a node's agents are writing now: {sessionId: {reasoning, text, tools, ...}}, or {}. */
  async function live(runId, nodeId) {
    if (!activity.has(key(runId, nodeId))) return {};
    const text = await readFile(join(liveFolder(runId, nodeId), "live.json"), "utf8").catch(() => null);
    if (!text) return {};
    try {
      const sessions = JSON.parse(text).sessions ?? {};
      return Object.fromEntries(Object.entries(sessions).filter(([, stream]) => !stream.done));
    } catch {
      return {};
    }
  }

  /** The session of a node's own agent while its runtime is open, else null. */
  const sessionOf = (runId, nodeId) => nodes.get(key(runId, nodeId))?.session.id ?? null;

  /** Close every runtime of a run, ending what its agents are doing. */
  async function close(runId) {
    const closing = [];
    for (const [id, entry] of nodes) {
      if (!id.startsWith(`${runId}:`)) continue;
      nodes.delete(id);
      closing.push(entry.dsh.close().catch(() => {}));
    }
    for (const [id, work] of activity) {
      if (!id.startsWith(`${runId}:`)) continue;
      work.interrupted = true;
      activity.delete(id);
    }
    await Promise.all(closing);
  }

  /** What each working node of a run is doing: {nodeId: "Using write"}. */
  function activityOf(runId) {
    const result = {};
    for (const [id, work] of activity) if (id.startsWith(`${runId}:`)) result[id.slice(runId.length + 1)] = work.detail;
    return result;
  }

  /** Whether a node of a run is working now. */
  const busy = (runId, nodeId) => activity.has(key(runId, nodeId));

  /** Forget what a run's harnesses did, as a restart does. */
  async function clearTraces(run) {
    const folder = await logFolder(run);
    const names = await readdir(folder).catch(() => []);
    await Promise.all(names.filter((item) => item.endsWith(".trace.jsonl")).map((item) => rm(join(folder, item), { force: true })));
  }

  return { send, steer, command, live, sessionOf, interrupt, close, activityOf, busy, clearTraces, closeAll: () => Promise.all([...new Set([...nodes.keys()].map((id) => id.split(":")[0]))].map(close)) };
}

/** A few words on what a notification says an agent is doing, or null. */
function describe(notification) {
  const event = notification.params?.event;
  const type = event?.type ?? notification.method;
  if (typeof type !== "string") return null;
  const name = event?.data?.name ?? event?.data?.toolName ?? event?.data?.call?.name;
  if (type.includes("tool") && typeof name === "string") return `Using ${name}`;
  if (type.startsWith("subagent")) return "Working with subagents";
  if (type.includes("compact")) return "Compacting its context";
  return null;
}
