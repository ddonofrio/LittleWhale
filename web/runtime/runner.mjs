// Runs the harness nodes of LittleWhale runs on DeepSeek Harness. Each harness node of a run is one DeepSeek
// Harness runtime (`dsh --profile sdk`, driven through its SDK client), started on the node's first message with
// the patch dsh-patch.mjs builds, in the run's environment folder, and kept while the run is in progress. Each node
// keeps one session, so it remembers the conversation; its id is saved in the run, and a restarted server resumes
// it. See web/README.md, "Runs".
import { appendFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPatch } from "./dsh-patch.mjs";

const VENDOR = fileURLToPath(new URL("../../vendor/deepseek/", import.meta.url));
const SDK_CLIENT = join(VENDOR, "packages/sdk/client/lib/index.js");
const DSH_BIN = join(VENDOR, "apps/cli/lib/bin.js");

/** Session events left out of a trace: the request's whole tool list and the inbox's bookkeeping. */
const UNTRACED = new Set(["request/header", "agent/inbox/spliced"]);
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
  const nodes = new Map(); // `${runId}:${nodeId}` -> {harness, session, busy}
  const activity = new Map(); // `${runId}:${nodeId}` -> what the node is doing, in a few words
  const key = (runId, nodeId) => `${runId}:${nodeId}`;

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
      session = sessionId ? await dsh.resumeSession(sessionId).catch(() => dsh.session()) : dsh.session();
    } catch (error) {
      await dsh.close().catch(() => {});
      throw error;
    }
    const entry = { dsh, session, notes: built.notes };
    nodes.set(id, entry);
    return entry;
  }

  /** Send `text` to a harness node of a run; its answer arrives through `onAnswer`. */
  function send(run, nodeId, text) {
    const id = key(run.id, nodeId);
    if (activity.has(id)) return;
    const node = run.workflow.nodes.find((item) => item.id === nodeId);
    activity.set(id, "Starting");
    (async () => {
      let answer;
      try {
        const entry = await open(run, node);
        activity.set(id, "Thinking");
        const logs = await logFolder(run);
        await mkdir(logs, { recursive: true });
        const file = traceFile(logs, nodeId);
        let writing = Promise.resolve();
        let failure = null; // why the agent's last turn ended in an error, as DeepSeek Harness says it
        const result = await entry.session.run(text, {
          onNotification: (notification) => {
            const detail = describe(notification);
            if (detail) activity.set(id, detail);
            const event = notification.params?.event;
            if (event?.type === "turn/end" && event.data?.reason?.kind === "error") failure = event.data.reason.error?.message ?? null;
            if (notification.method !== "session.event" || !event || UNTRACED.has(event.type)) return;
            const line = `${JSON.stringify({ sessionId: notification.params.sessionId, type: event.type, seq: event.seq, time: event.time, data: shorten(event.data) })}\n`;
            writing = writing.then(() => appendFile(file, line)).catch(() => {});
          },
        });
        await writing;
        const failed = result.finishReason === "error";
        answer = { text: result.finalResponse || (failed ? `The agent stopped with an error${failure ? `: ${failure}` : "."}` : "(no answer)"), error: failed, sessionId: result.sessionId };
      } catch (error) {
        answer = { text: error?.message ?? String(error), error: true, sessionId: null };
      } finally {
        activity.delete(id);
      }
      await onAnswer(run.id, nodeId, answer).catch((error) => console.error("LittleWhale: could not save an answer.", error));
    })();
  }

  /** Close every runtime of a run, ending what its agents are doing. */
  async function close(runId) {
    const closing = [];
    for (const [id, entry] of nodes) {
      if (!id.startsWith(`${runId}:`)) continue;
      nodes.delete(id);
      activity.delete(id);
      closing.push(entry.dsh.close().catch(() => {}));
    }
    await Promise.all(closing);
  }

  /** What each working node of a run is doing: {nodeId: "Using write"}. */
  function activityOf(runId) {
    const result = {};
    for (const [id, detail] of activity) if (id.startsWith(`${runId}:`)) result[id.slice(runId.length + 1)] = detail;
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

  return { send, close, activityOf, busy, clearTraces, closeAll: () => Promise.all([...new Set([...nodes.keys()].map((id) => id.split(":")[0]))].map(close)) };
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
