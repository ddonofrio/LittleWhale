// The harness nodes of LittleWhale's runs, on the engine (engine/docs/api.md). Each harness node of a run is one
// engine node, whose id is made from the run's and the workflow node's: it opens on the node's first message, from
// the saved harness turned into a definition (harness-definition.mjs), in the run's environment folder, and
// continues the session the run saved. It stays open while the run is in progress, so an interrupt stops the work
// and keeps the runtime. What the node's events say goes to the run's logs (trace-log.mjs) and to the callbacks:
// each answer, the session to save, each interaction and its end, and each note or notice for the user. This module
// knows nothing of whose turn it is: runs-api.mjs decides what each node is sent. See web/README.md, "Runs".
import { createHash } from "node:crypto";
import { appendFile, mkdir, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { compactionOf, harnessDefinition, leadAgentId } from "./harness-definition.mjs";
import { UNTRACED, activityOfEvent, agentLine, traceFile, traceLine } from "./trace-log.mjs";

/** What the Web interface answers for its nodes: approvals and questions, both shown in the run's journal. */
export const CLIENT = { approvals: true, questions: true };
/** Characters of each part of what a model is writing now that the live view keeps, from its end. */
const LIVE_KEEP = 6000;
/** What a harness waiting on the user is doing, in a few words. */
const WAITING = "Waiting for your answer";

const tail = (text) => (text.length > LIVE_KEEP ? `…${text.slice(-LIVE_KEEP)}` : text);

/**
 * The engine node id of a harness node of a run: stable, so a restarted server opens the same node, and in the
 * form the engine takes (a short name of letters, digits, "-" and "_").
 * @param {string} runId
 * @param {string} nodeId
 * @returns {string}
 */
export function engineNodeId(runId, nodeId) {
  const run = runId.replaceAll("-", "");
  const id = `${run}-${nodeId}`;
  return id.length <= 64 && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id) ? id : `${run}-${createHash("sha256").update(nodeId).digest("hex").slice(0, 16)}`;
}

/**
 * What a run says when a harness cannot start: every problem the engine found, one per line.
 * @param {{ path: string, message: string }[]} problems
 * @returns {string}
 */
export function cannotStart(problems) {
  return [`This harness cannot start: its definition has ${problems.length} problem${problems.length === 1 ? "" : "s"}.`, ...problems.map((problem) => `- ${problem.path ? `\`${problem.path}\`: ` : ""}${problem.message}`)].join("\n");
}

/** The providers a harness's agents use, by id. */
function providerIdsOf(harness, swarms, agents) {
  const ids = new Set();
  for (const swarm of swarms.filter((item) => harness.swarmIds.includes(item.id))) {
    for (const member of swarm.agents) for (const model of agents.find((agent) => agent.id === member.agentId)?.models ?? []) ids.add(model.providerId);
  }
  return [...ids];
}

/**
 * @param {object} options
 * @param {() => Promise<object>} options.engine  the server's engine; rejects when it cannot start
 * @param {() => Promise<object>} options.context  the saved harnesses, swarms, agents, providers (with keys),
 *   environments, prompts (path → text), toolIds (path → id), modelSettings, env, and `listings(providerIds)`
 * @param {(run: object) => Promise<string>} options.logFolder  the folder a run's logs go in
 * @param {(runId: string, nodeId: string, answer: {text: string, error: boolean, stopped?: boolean, sessionId: string | null}) => Promise<void>} options.onAnswer
 * @param {(runId: string, nodeId: string, sessionId: string) => Promise<void>} [options.onSession]  a node opened on this session
 * @param {(runId: string, nodeId: string, request: object) => Promise<void>} [options.onInteraction]
 * @param {(runId: string, nodeId: string, interactionId: string, outcome: string) => Promise<void>} [options.onInteractionClosed]
 * @param {(runId: string, nodeId: string, notice: {level: string, text: string}) => Promise<void>} [options.onNotice]
 */
export function createRunNodes({ engine: getEngine, context, logFolder, onAnswer, onSession = async () => {}, onInteraction = async () => {}, onInteractionClosed = async () => {}, onNotice = async () => {} }) {
  const entries = new Map(); // `${runId}:${nodeId}` -> the open node and what it shows
  const opening = new Map(); // `${runId}:${nodeId}` -> the promise of its entry
  const activity = new Map(); // `${runId}:${nodeId}` -> {detail, interrupted, stopped}: the work in hand
  const generations = new Map(); // runId -> how many times its nodes were closed, so a late open closes again
  const key = (runId, nodeId) => `${runId}:${nodeId}`;
  const report = (promise) => promise.catch((error) => console.error("LittleWhale: could not record what a harness did.", error));

  async function openEntry(run, workflowNode) {
    const engine = await getEngine();
    const saved = await context();
    const harness = saved.harnesses.find((item) => item.id === workflowNode.harnessId);
    if (!harness) throw new Error("This node's harness no longer exists.");
    const environment = saved.environments.find((item) => item.id === run.environmentId);
    if (!environment) throw new Error("This run's environment no longer exists.");
    const listings = await saved.listings(providerIdsOf(harness, saved.swarms, saved.agents));
    const runnable = new Set(engine.tools().flatMap((family) => family.tools.map((tool) => tool.id)));
    const built = harnessDefinition({ ...saved, harness, runnable, features: engine.options(), listings });
    const checked = engine.check(built.definition);
    if (!checked.ok) throw new Error(cannotStart(checked.problems));
    const notes = [...built.notes];
    const request = { definition: built.definition, environment: { folder: environment.folder }, secrets: built.secrets, id: engineNodeId(run.id, workflowNode.id), client: CLIENT };
    const sessionId = run.sessions?.[workflowNode.id];
    let node;
    try {
      node = await engine.open(sessionId ? { ...request, session: sessionId } : request);
    } catch (error) {
      if (error?.code !== "SESSION_UNAVAILABLE" || !sessionId) throw error;
      notes.push(`The conversation ${sessionId} could not be continued (${error.message}), so this harness starts a new one.`);
      node = await engine.open(request);
    }
    const definition = checked.definition;
    const lead = leadAgentId(definition);
    const names = new Map(definition.agents.map((agent) => [agent.id, agent.name]));
    const entry = { node, folder: logFolder(run), writing: Promise.resolve(), live: new Map(), waiting: new Set(), seen: new Set(), work: null };
    const write = (line) => {
      entry.writing = entry.writing
        .then(async () => {
          const file = traceFile(await entry.folder, workflowNode.id);
          await mkdir(dirname(file), { recursive: true });
          await appendFile(file, `${JSON.stringify(line)}\n`);
        })
        .catch((error) => console.error("LittleWhale: could not write a trace.", error));
    };
    const doing = (detail) => {
      if (entry.work && !entry.waiting.size) entry.work.detail = detail;
    };
    const notice = (text, level = "info") => {
      if (!text || entry.seen.has(text)) return;
      entry.seen.add(text);
      report(onNotice(run.id, workflowNode.id, { level, text }));
    };
    node.on("session", ({ session, event }) => {
      if (!event || UNTRACED.has(event.type)) return;
      const detail = activityOfEvent(event);
      if (detail) doing(detail);
      write(traceLine(session, event));
    });
    node.on("agent", (agent) => {
      if (agent.change !== "started") return;
      const agentId = agent.agentId ?? (agent.session === node.session ? lead : null);
      write(agentLine(agent.session, { agentId, name: agent.name ?? names.get(agentId) ?? null, parent: agent.parent ?? null, compaction: agentId ? compactionOf(definition, agentId) : null }));
    });
    node.on("stream", ({ session, turn, step, kind, text, tool }) => {
      if (kind === "start") {
        entry.live.set(session, { turn, step, startedAt: Date.now(), updatedAt: Date.now(), reasoning: "", text: "", tools: [] });
        doing("Thinking");
        return;
      }
      if (kind === "end") {
        entry.live.delete(session);
        return;
      }
      const stream = entry.live.get(session);
      if (!stream) return;
      if (kind === "reasoning") stream.reasoning += text;
      else if (kind === "text") stream.text += text;
      else if (kind === "tool") {
        let call = stream.tools.find((item) => item.id === tool?.id);
        if (!call) stream.tools.push((call = { id: tool?.id ?? String(stream.tools.length), name: "", arguments: "" }));
        if (tool?.name) call.name = tool.name;
        call.arguments += text;
      }
      stream.updatedAt = Date.now();
    });
    node.on("interaction", (interaction) => {
      entry.waiting.add(interaction.id);
      if (entry.work) entry.work.detail = WAITING;
      // The asking agent goes to the user by its LittleWhale name.
      report(onInteraction(run.id, workflowNode.id, { ...interaction, agentName: names.get(interaction.agent) ?? null }));
    });
    node.on("interaction-closed", ({ id, outcome }) => {
      entry.waiting.delete(id);
      if (entry.work?.detail === WAITING && !entry.waiting.size) entry.work.detail = "Working";
      report(onInteractionClosed(run.id, workflowNode.id, id, outcome));
    });
    node.on("notice", ({ level, text }) => notice(text, level));
    node.on("closed", () => {
      const id = key(run.id, workflowNode.id);
      if (entries.get(id) === entry) entries.delete(id);
    });
    for (const text of notes) notice(text);
    await onSession(run.id, workflowNode.id, node.session);
    return entry;
  }

  /** The open node of a run's harness node, opening it when it is not. */
  async function open(run, workflowNode) {
    const id = key(run.id, workflowNode.id);
    if (entries.has(id)) return entries.get(id);
    if (!opening.has(id)) {
      const generation = generations.get(run.id) ?? 0;
      const opened = (async () => {
        const entry = await openEntry(run, workflowNode);
        if ((generations.get(run.id) ?? 0) !== generation) {
          await entry.node.close().catch(() => {});
          throw new Error("The run's harnesses were closed while this one opened.");
        }
        entries.set(id, entry);
        return entry;
      })();
      opening.set(id, opened);
      opened.then(
        () => opening.delete(id),
        () => opening.delete(id),
      );
    }
    return opening.get(id);
  }

  /** Send `text` to a harness node of a run; its answer arrives through `onAnswer`. */
  function send(run, nodeId, text) {
    const id = key(run.id, nodeId);
    if (activity.has(id)) return;
    const workflowNode = run.workflow.nodes.find((item) => item.id === nodeId);
    // This piece of work: an interrupt or a close drops its answer, and only its own activity is cleared.
    const work = { detail: "Starting", interrupted: false, stopped: false };
    activity.set(id, work);
    (async () => {
      let answer;
      let entry = null;
      try {
        entry = await open(run, workflowNode);
        if (work.interrupted) return;
        entry.folder = logFolder(run);
        entry.work = work;
        const result = await entry.node.send({ text });
        await entry.writing;
        const stopped = work.stopped || result.stopped;
        answer = stopped
          ? { text: result.text?.trim() ? `${result.text}\n\n(Stopped by the user.)` : "Stopped by the user.", error: false, stopped: true, sessionId: result.session }
          : { text: result.text || (result.error ? "The agent stopped with an error." : "(no answer)"), error: Boolean(result.error), sessionId: result.session };
      } catch (error) {
        const problems = error?.code === "DEFINITION_INVALID" && Array.isArray(error.problems) ? error.problems : null;
        answer = { text: problems ? cannotStart(problems) : error?.message ?? String(error), error: true, sessionId: null };
      } finally {
        if (activity.get(id) === work) activity.delete(id);
        if (entry?.work === work) entry.work = null;
      }
      if (work.interrupted) return;
      await onAnswer(run.id, nodeId, answer).catch((error) => console.error("LittleWhale: could not save an answer.", error));
    })();
  }

  /**
   * Stop what the working nodes of a run are doing; their runtimes stay open and their answers are dropped.
   * Returns the session of each node stopped, {nodeId: sessionId}.
   */
  async function interrupt(runId) {
    const stopped = {};
    const stopping = [];
    for (const [id, work] of activity) {
      if (!id.startsWith(`${runId}:`)) continue;
      work.interrupted = true;
      activity.delete(id);
      const entry = entries.get(id);
      stopped[id.slice(runId.length + 1)] = entry?.node.session ?? null;
      if (entry) stopping.push(entry.node.interrupt().catch((error) => console.error("LittleWhale: could not interrupt a harness.", error)));
    }
    await Promise.all(stopping);
    return stopped;
  }

  /** Give a working node's own agent a message it reads at its next step. False when the node is not at work. */
  async function steer(runId, nodeId, text) {
    const entry = entries.get(key(runId, nodeId));
    if (!entry || !activity.has(key(runId, nodeId))) return false;
    return entry.node.steer("lead", text).catch(() => false);
  }

  /**
   * Give one agent of a working node, its own or a subagent, a command: `{sessionId, action: "message", text}`
   * steers it, `{sessionId, action: "stop"}` stops what it is doing; stopping the node's own agent ends its work,
   * and its answer says it was stopped. False when the node is not at work.
   */
  async function command(runId, nodeId, { sessionId, action, text = "" }) {
    const work = activity.get(key(runId, nodeId));
    const entry = entries.get(key(runId, nodeId));
    if (!work || !entry || typeof sessionId !== "string" || !/^[\w-]{1,100}$/.test(sessionId)) return false;
    try {
      if (action === "message") return await entry.node.steer(sessionId, text);
      if (sessionId === entry.node.session) work.stopped = true;
      return await entry.node.stop(sessionId);
    } catch {
      return false;
    }
  }

  /**
   * Answer an interaction of a node: `response` as `node.answer` takes it. False when the node is closed or the
   * interaction no longer waits.
   */
  function answer(runId, nodeId, interactionId, response) {
    const entry = entries.get(key(runId, nodeId));
    if (!entry || !entry.waiting.has(interactionId)) return false;
    entry.node.answer(interactionId, response);
    return true;
  }

  /** What the models of a node's agents are writing now: {sessionId: {turn, step, reasoning, text, tools}}, or {}. */
  function live(runId, nodeId) {
    const entry = entries.get(key(runId, nodeId));
    if (!entry || !activity.has(key(runId, nodeId))) return {};
    return Object.fromEntries(
      [...entry.live].map(([session, stream]) => [session, { ...stream, reasoning: tail(stream.reasoning), text: tail(stream.text), tools: stream.tools.map((tool) => ({ name: tool.name, arguments: tail(tool.arguments) })) }]),
    );
  }

  /** The session of a node's own agent while its node is open, else null. */
  const sessionOf = (runId, nodeId) => entries.get(key(runId, nodeId))?.node.session ?? null;

  /** Close every node of a run, ending what its agents are doing and dropping their answers. */
  async function close(runId) {
    generations.set(runId, (generations.get(runId) ?? 0) + 1);
    for (const [id, work] of activity) {
      if (!id.startsWith(`${runId}:`)) continue;
      work.interrupted = true;
      activity.delete(id);
    }
    const closing = [];
    for (const [id, entry] of entries) {
      if (!id.startsWith(`${runId}:`)) continue;
      entries.delete(id);
      closing.push(entry.node.close().catch(() => {}));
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

  /** Close every node of every run. */
  const closeAll = () => Promise.all([...new Set([...entries.keys(), ...activity.keys()].map((id) => id.split(":")[0]))].map(close));

  return { send, steer, command, answer, live, sessionOf, interrupt, close, activityOf, busy, clearTraces, closeAll };
}
