// The harness nodes of LittleWhale's runs, on the engine (engine/docs/api.md). Each harness node of a run is one
// engine node, whose id is made from the run's and the workflow node's: it opens on the node's first message, from
// the saved harness turned into a definition (harness-definition.mjs), in the run's environment folder, and
// continues the session the run saved. It stays open while the run is in progress, so an interrupt stops the work
// and keeps the runtime. What the node's events say goes to the run's logs (trace-log.mjs) and to the callbacks:
// each answer, the session to save, each interaction and its end, and each note or notice for the user. A message sent
// `fresh` starts a new conversation: the node closes, its trace is set aside, and it opens on a new session. The
// trainings that apply to the workflow's agents on the models they run on (the context's `trainings`) are applied in
// memory (trained-versions.mjs): to the run's nodes and arrows when it is launched (`workflowOf`), and to the items
// each node opens on, a harness a version added included; the run is told in notes, and the caller by `onTrainings`,
// which applied and which were refused; a board's run then lays the board's options over them again, so no version
// undoes what a board fixes. A run with a memory scope of its own
// (`run.memoryScope`, a training's run) compiles its harnesses with it. A run a
// board launched (`run.board`) compiles its harnesses with the board's memory scope, and the session it was launched
// to resume (`run.resume`) opens as is or, with `fork`, on a branch of it, and offers its team the board's tools
// (`clientTools`, board-tools.mjs), whose calls are answered here. This module knows nothing of whose turn it is:
// runs-api.mjs decides what each node is sent. See web/README.md, "Runs".
import { createHash } from "node:crypto";
import { appendFile, mkdir, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { compactionOf, harnessDefinition, leadAgentId } from "./harness-definition.mjs";
import { picturesIn } from "./public/pictures.js";
import { planTargetsOf } from "./public/run.js";
import { boardHarness } from "./runs-api.mjs";
import { applyTrainings, refusalNote, runsOn, subagentModelOf, toolLibrary } from "./trained-versions.mjs";
import { workflowItems } from "./training-version.mjs";
import { indexKey } from "./training-store.mjs";
import { CONVERSATIONS, UNTRACED, activityOfEvent, agentLine, setTraceAside, traceFile, traceLine } from "./trace-log.mjs";

/**
 * What the Web interface does for its nodes: it answers approvals and questions, both shown in the run's journal,
 * and shows what a tool asks to show: files, charts, and HTML pages.
 */
export const CLIENT = { approvals: true, questions: true, shows: ["file", "chart", "html"] };
/** The source DeepSeek Harness's log gives a scheduled task's message (engine/features/scheduling). */
const SCHEDULED_SOURCE = "littlewhale-scheduling";
/** What a harness working on a turn nobody in the run asked for is doing. */
const ON_ITS_OWN = "Working on its own";
const SCHEDULED_WORK = "Working on a scheduled task";

/** The text parts of an assistant or user message, joined. */
const textOf = (message) => (Array.isArray(message?.content) ? message.content.filter((part) => part?.type === "text").map((part) => part.text ?? "").join("") : typeof message?.content === "string" ? message.content : "");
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

/**
 * The providers the agents of a workflow's harnesses use, by id, with the provider of the workflow's model and of each
 * harness's subagent model when there is one: their listings name the vendor that makes a model's key
 * (trained-versions.mjs).
 */
function providerIdsOf(workflow, { harnesses, swarms, agents }, workflowModel = null) {
  const place = workflowItems(workflow, { harnesses, swarms, agents });
  const ids = new Set([workflowModel?.providerId, ...place.harnesses.map((harness) => subagentModelOf(harness)?.providerId)].filter(Boolean));
  for (const agent of place.agents) for (const model of agent.models ?? []) ids.add(model.providerId);
  return [...ids];
}

/** The saved workflow a run runs: the one the context gives by the run's workflow id, else the run's own copy. */
const savedWorkflowOf = (saved, run) => saved.workflows?.find((item) => item.id === run.workflowId) ?? { ...run.workflow, id: run.workflowId };

/** Why an opening fails when its run's nodes were closed meanwhile. */
const CLOSED_WHILE_OPENING = "The run's harnesses were closed while this one opened.";

/**
 * @param {object} options
 * @param {() => Promise<object>} options.engine  the server's engine; rejects when it cannot start
 * @param {(run: object) => Promise<object>} options.context  for the run whose node opens: the saved workflows (the
 *   run's is the one trainings apply to; without it, the run's own copy), harnesses (as that run opens them), swarms, agents, providers (with keys), environments, prompts (path → text), toolIds
 *   (path → id), modelSettings, env, `listings(providerIds)`, `workflowOptions` (workflow id → its options,
 *   whose `model` the agents without one run on), and `trainings`, the trainings that apply by `indexKey`
 *   (trained-versions.mjs `trainingsThatApply`, or a training's candidate); none when it gives none
 * @param {(run: object) => Promise<string>} options.logFolder  the folder a run's logs go in
 * @param {(runId: string, nodeId: string, answer: {text: string, error: boolean, stopped?: boolean, sessionId: string | null}) => Promise<void>} options.onAnswer
 * @param {(runId: string, nodeId: string, sessionId: string) => Promise<void>} [options.onSession]  a node opened on this session
 * @param {(runId: string, nodeId: string, trainings: { applied: { trainingId: string, agentId: string, modelKey: string }[], refused: { trainingId: string, agentId: string, modelKey: string, problems: string[] }[] }) => Promise<void>} [options.onTrainings]
 *   a node opened with these trainings applied, and these refused with their sentences (trained-versions.mjs); told
 *   before `onSession`, every time a node opens
 * @param {(runId: string, nodeId: string, request: object) => Promise<void>} [options.onInteraction]
 * @param {(runId: string, nodeId: string, interactionId: string, outcome: string) => Promise<void>} [options.onInteractionClosed]
 * @param {(runId: string, nodeId: string, notice: {level: string, text: string}) => Promise<void>} [options.onNotice]
 * @param {(runId: string, nodeId: string, show: object) => Promise<void>} [options.onShow]  a tool asks to show something:
 *   the engine's `show` event (`what` file, chart, or html)
 * @param {(folder: string, seen: { time: number, node: string, session: string, agent: string | null, tool: string, images: object[] }) => Promise<void>} [options.onPictures]
 *   a tool showed an agent pictures (picture-log.mjs `keepPictures`), told before the trace says so; `folder` is the
 *   run's log folder
 * @param {(runId: string, nodeId: string, start: {schedule: {id: string, title: string} | null, text: string}) => Promise<void>} [options.onUnaskedStart]
 *   the node's own agent started a turn nobody in the run asked for, a scheduled task's when `schedule` is given
 * @param {(runId: string, nodeId: string, answer: {text: string, error: boolean, schedule: object | null}) => Promise<void>} [options.onUnaskedAnswer]
 * @param {(runId: string, nodeId: string, data: object) => Promise<void>} [options.onResearch]  a research run's progress
 * @param {(runId: string, nodeId: string, file: string) => void} [options.onTraceSetAside]  a node started a new
 *   conversation, and the trace of its earlier one moved away from `file`
 * @param {(runId: string, nodeId: string, sessionId: string) => Promise<void>} [options.onFreshStart]  the session the
 *   run was launched to resume (`run.resume`) could not be opened, so the node started a new conversation
 * @param {(run: object, folder: string) => Promise<{env: Record<string, string>, note: string | null}>} [options.identityOf]
 *   whose commits the commands of a run's agents make in its folder (git-identity.mjs `runIdentity`), asked each time
 *   a node opens: the variables they get, and a note for the user; none by default
 * @param {(run: object, attachment: object) => Promise<{data?: string, text?: string} | null>} [options.readAttachment]
 *   the content of a message's attachment: an image's base64 data, a file's text
 * @param {(scheduleId: string) => {id: string, title: string} | null} [options.scheduleOf]  a schedule's title, by id
 * @param {{declarations: (run: object) => Promise<object[]>, answer: (run: object, nodeId: string, call: object) => Promise<{text: string, isError: boolean, finalAnswer?: boolean}>} | null} [options.clientTools]
 *   the tools a run a board launched offers its team (board-tools.mjs): declared when its node opens, and each call,
 *   an interaction of kind `tool`, answered here, never shown to the user
 */
export function createRunNodes({
  engine: getEngine,
  clientTools = null,
  context,
  logFolder,
  onAnswer,
  onSession = async () => {},
  onTrainings = async () => {},
  onInteraction = async () => {},
  onInteractionClosed = async () => {},
  onNotice = async () => {},
  onShow = async () => {},
  onPictures = async () => {},
  onUnaskedStart = async () => {},
  onUnaskedAnswer = async () => {},
  onResearch = async () => {},
  onTraceSetAside = () => {},
  onFreshStart = async () => {},
  identityOf = async () => ({ env: {}, note: null }),
  readAttachment = async () => null,
  scheduleOf = () => null,
}) {
  const entries = new Map(); // `${runId}:${nodeId}` -> the open node and what it shows
  const opening = new Map(); // `${runId}:${nodeId}` -> the promise of its entry
  const activity = new Map(); // `${runId}:${nodeId}` -> {detail, interrupted, stopped}: the work in hand
  const generations = new Map(); // runId -> how many times its nodes were closed, so a late open closes again
  const key = (runId, nodeId) => `${runId}:${nodeId}`;
  /** The runs whose nodes take no scheduled task for now: paused runs. */
  const heldRuns = new Set();
  const report = (promise) => promise.catch((error) => console.error("LittleWhale: could not record what a harness did.", error));

  /**
   * The trainings that apply to a run's workflow, applied in memory to copies of the saved items (trained-versions.mjs):
   * null when the context gives none. Also what it took: the saved workflow, the workflow's model, the listings, and
   * the client's tools.
   */
  async function trainedOf(run, saved, engine) {
    const given = savedWorkflowOf(saved, run);
    // The workflow's model, as kept when the node opens, or as a launch gives it: its agents without a model of their
    // own run on it.
    const workflowModel = run.launchModel ?? saved.workflowOptions?.[run.workflowId]?.model ?? null;
    const listings = await saved.listings(providerIdsOf(given, saved, workflowModel));
    // A board's run offers its team the board's tools; any other run opens as it always did. A version may name them,
    // so its check knows them by the same declarations the node is offered.
    const tools = run.board && clientTools ? await clientTools.declarations(run) : [];
    const trainings = saved.trainings ?? new Map();
    const trained = trainings.size
      ? applyTrainings({ workflow: given, harnesses: saved.harnesses, swarms: saved.swarms, agents: saved.agents, toolIds: saved.toolIds, workflowModel, listings, trainings, library: await toolLibrary(), engine, clientTools: tools.map((tool) => tool.name), prompts: saved.prompts ?? new Map() })
      : null;
    return { given, workflowModel, listings, tools, trained, trainings };
  }

  /**
   * The nodes and arrows a run of a workflow runs on, as it is launched: the workflow's, with the trainings that apply
   * to it on the models its agents run on laid over them (trained-versions.mjs); the run's copy as it is when none
   * applies. The saved workflow is never changed.
   */
  async function workflowOf(run) {
    const engine = await getEngine();
    const saved = await context(run);
    if (!(saved.trainings ?? new Map()).size) return run.workflow;
    const { trained } = await trainedOf(run, saved, engine);
    if (!trained?.applied.length) return run.workflow;
    return { ...run.workflow, startId: trained.workflow.startId, nodes: structuredClone(trained.workflow.nodes), edges: structuredClone(trained.workflow.edges) };
  }

  /** What opening a run's harness node takes: the engine, the checked definition, and the request's parts. */
  async function prepare(run, workflowNode) {
    const engine = await getEngine();
    const saved = await context(run);
    const environment = saved.environments.find((item) => item.id === run.environmentId);
    if (!environment) throw new Error("This run's environment no longer exists.");
    const { workflowModel, listings, tools, trained, trainings } = await trainedOf(run, saved, engine);
    const runnable = new Set(engine.tools().flatMap((family) => family.tools.map((tool) => tool.id)));
    // A run with a memory scope of its own (a training's run) keeps its swarms' memory apart from every other; a
    // board's run keeps it apart from the same swarms' on other boards and in the user's runs.
    const build = (items) => harnessDefinition({ ...saved, ...items, runnable, features: engine.options(), listings, mcpSecrets: saved.mcpSecrets?.[items.harness.id] ?? {}, workflowModel, memoryScope: run.memoryScope ?? run.board?.id ?? null });
    const savedHarness = saved.harnesses.find((item) => item.id === workflowNode.harnessId);
    const asItIs = { harness: savedHarness, swarms: saved.swarms, agents: saved.agents, toolIds: saved.toolIds };
    const info = (built) => built.notes.map((text) => ({ level: "info", text }));
    const refused = trained?.refused ?? [];
    // The trainings that apply to the workflow's agents on the models they run on, applied in memory: this node opens
    // on its harness as they leave it, a harness a version added included.
    const harness = trained?.applied.length ? trained.harnesses.find((item) => item.id === workflowNode.harnessId) : null;
    if (harness) {
      // A board's run opens its harness with the board's options, whatever a version says (runs-api.mjs).
      const made = build({ harness: run.board ? boardHarness(harness) : harness, swarms: trained.swarms, agents: trained.agents, toolIds: trained.toolIds });
      const built = { ...made, definition: trained.finish(made.definition) };
      const checked = engine.check(built.definition);
      if (checked.ok) return { engine, built, checked, environment, tools, notes: [...info(built), ...trained.notes], trainings: { applied: trained.applied, refused } };
      // The engine refuses what the versions make: the node opens as saved, and each training applied says why.
      if (!savedHarness) throw new Error(cannotStart(checked.problems));
      const why = checked.problems.map((problem) => `${problem.path ? `${problem.path}: ` : ""}${problem.message}`);
      const lead = "The engine refuses the definition it makes: ";
      const plain = checkedOrThrow(build(asItIs));
      const notes = trained.applied.map(({ agentId, modelKey }) => {
        const agent = saved.agents.find((item) => item.id === agentId);
        const { name } = trainings.get(indexKey(run.workflowId, agentId, modelKey)).training;
        const model = runsOn(agent, { ...asItIs, workflowModel, listings });
        return { level: "warn", text: refusalNote(agent.name, name, model?.name ?? "its model", why, lead) };
      });
      const atOpen = trained.applied.map((item) => ({ ...item, problems: why.map((problem) => `${lead}${problem}`) }));
      return { ...plain, notes: [...info(plain.built), ...trained.notes.filter((note) => note.level === "warn"), ...notes], trainings: { applied: [], refused: [...refused, ...atOpen] } };
    }
    if (!savedHarness) throw new Error("This node's harness no longer exists.");
    const plain = checkedOrThrow(build(asItIs));
    const told = trained?.applied.length ? trained.notes.filter((note) => note.level === "warn") : (trained?.notes ?? []);
    return { ...plain, notes: [...info(plain.built), ...told], trainings: { applied: [], refused } };

    function checkedOrThrow(built) {
      const checked = engine.check(built.definition);
      if (!checked.ok) throw new Error(cannotStart(checked.problems));
      return { engine, built, checked, environment, tools };
    }
  }

  /**
   * Open a run's harness node on the engine. `generation` is the run's when the open was asked for: when the run's
   * nodes were closed since (a stop, a restart, a deletion), the node just opened closes again and this rejects.
   */
  async function openEntry(run, workflowNode, { fresh = false, generation }) {
    const { engine, built, checked, environment, tools, notes: said, trainings } = await prepare(run, workflowNode);
    const identity = await identityOf(run, environment.folder);
    const notes = [...said, ...(identity.note ? [{ level: "warn", text: identity.note }] : [])];
    const request = { definition: built.definition, environment: { folder: environment.folder, variables: identity.env }, secrets: built.secrets, id: engineNodeId(run.id, workflowNode.id), client: tools.length ? { ...CLIENT, tools } : CLIENT };
    const sessionId = fresh ? null : run.sessions?.[workflowNode.id];
    // The session a run was launched to resume opens on a branch of its own when the launch asked for one (`fork`);
    // once open, the node's session is the branch, which the run saves, so a later open continues that.
    const resuming = Boolean(sessionId) && run.resume?.node === workflowNode.id && run.resume.session === sessionId;
    const fork = resuming && run.resume.fork === true;
    let node;
    try {
      node = await engine.open(sessionId ? { ...request, session: sessionId, ...(fork ? { fork: true } : {}) } : request);
    } catch (error) {
      // A session the engine cannot give back, or branch: the node starts a new conversation. Any other refusal,
      // such as a malformed request, is an error, not a fresh start.
      if (error?.code !== "SESSION_UNAVAILABLE" || !sessionId) throw error;
      notes.push({ level: "info", text: `The conversation ${sessionId} could not be continued (${error.message}), so this harness starts a new one.` });
      node = await engine.open(request);
      if (resuming) await onFreshStart(run.id, workflowNode.id, sessionId);
    }
    const definition = checked.definition;
    const lead = leadAgentId(definition);
    const names = new Map(definition.agents.map((agent) => [agent.id, agent.name]));
    const entry = { node, definition: checked.definition, folder: logFolder(run), writing: Promise.resolve(), live: new Map(), waiting: new Set(), seen: new Set(), work: null, unasked: null, pendingSchedule: null, handover: null };
    const id = key(run.id, workflowNode.id);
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
    /** Each subagent's name by its session, and each call at work by its session and id, with its tool's name. */
    const subagents = new Map();
    const calls = new Map();
    /** Tell of the pictures a call shows its agent: in its first result, as compaction may write a result again. */
    const followPictures = (session, { type, time, data }) => {
      const call = `${session} ${type === "tool/call" ? data?.callId : data?.message?.toolCallId}`;
      if (type === "tool/call") calls.set(call, data?.name ?? "a tool");
      if (type !== "tool/result" || !calls.has(call)) return;
      const seen = { time, node: workflowNode.id, session, agent: subagents.get(session) ?? null, tool: calls.get(call), images: picturesIn(data.message.content) };
      calls.delete(call);
      if (!seen.images.length) return;
      entry.writing = entry.writing
        .then(async () => onPictures(await entry.folder, seen))
        .catch((error) => console.error("LittleWhale: could not keep a picture an agent was shown.", error));
    };
    node.on("session", ({ session, event }) => {
      if (!event || UNTRACED.has(event.type)) return;
      followPictures(session, event);
      if (session === node.session) followLead(event);
      const detail = activityOfEvent(event);
      if (detail) doing(detail);
      write(traceLine(session, event));
    });
    /**
     * The lead's turns that nobody in the run asked for: a scheduled task delivered to the open node, a background
     * job's end that woke it, a goal's round. Each is work of the node until it ends, and its answer goes to the run.
     */
    function followLead(event) {
      if (event.type === "turn/start" && !entry.work && !activity.has(id)) {
        const work = { detail: ON_ITS_OWN, interrupted: false, stopped: false, unasked: true };
        activity.set(id, work);
        entry.work = work;
        entry.unasked = { work, text: "", schedule: entry.pendingSchedule, told: false };
        entry.pendingSchedule = null;
        if (entry.unasked.schedule) {
          work.detail = SCHEDULED_WORK;
          entry.unasked.told = true;
          report(onUnaskedStart(run.id, workflowNode.id, { schedule: entry.unasked.schedule, text: entry.unasked.schedule.text ?? "" }));
        }
        return;
      }
      const unasked = entry.unasked;
      if (!unasked) return;
      if (event.type === "user/message" && !unasked.told) {
        unasked.told = true;
        const source = event.data?.source ?? event.data?.message?.source;
        if (source?.kind === SCHEDULED_SOURCE) {
          const scheduleId = /Scheduled task (\S+)/.exec(source.summary ?? "")?.[1] ?? "";
          unasked.schedule = scheduleOf(scheduleId) ?? { id: scheduleId, title: scheduleId };
          unasked.work.detail = SCHEDULED_WORK;
          report(onUnaskedStart(run.id, workflowNode.id, { schedule: unasked.schedule, text: textOf(event.data?.message ?? event.data) }));
        }
      } else if (event.type === "assistant/message") {
        const said = textOf(event.data?.message);
        if (said) unasked.text = said;
      } else if (event.type === "turn/end") {
        entry.unasked = null;
        if (entry.work === unasked.work) entry.work = null;
        if (activity.get(id) === unasked.work) activity.delete(id);
        if (unasked.work.interrupted) return;
        const kind = event.data?.reason?.kind;
        const error = kind === "error";
        const { text: _, ...schedule } = unasked.schedule ?? {};
        const answer = { text: unasked.text || (error ? "The agent stopped with an error." : "(no answer)"), error, schedule: unasked.schedule ? schedule : null };
        entry.writing.then(() => onUnaskedAnswer(run.id, workflowNode.id, answer)).catch((failure) => console.error("LittleWhale: could not save an answer.", failure));
        flushDeferred(run.id, workflowNode.id);
      }
    }
    node.on("agent", (agent) => {
      if (agent.change !== "started") return;
      const agentId = agent.agentId ?? (agent.session === node.session ? lead : null);
      if (agent.session !== node.session) subagents.set(agent.session, agent.name ?? names.get(agentId) ?? null);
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
    /** The calls of the board's tools: answered here, so their ends are nobody's business. */
    const toolCalls = new Set();
    node.on("interaction", (interaction) => {
      if (interaction.kind === "tool") {
        toolCalls.add(interaction.id);
        (async () => {
          const result = clientTools && run.board ? await clientTools.answer(run, workflowNode.id, interaction) : { text: "This run offers no client tools.", isError: true };
          node.answer(interaction.id, { text: result.text, error: result.isError === true, ...(result.finalAnswer === true ? { finalAnswer: true } : {}) });
        })().catch((error) => console.error("LittleWhale: could not answer a tool call.", error));
        return;
      }
      entry.waiting.add(interaction.id);
      if (entry.work) entry.work.detail = WAITING;
      // The asking agent goes to the user by its LittleWhale name.
      report(onInteraction(run.id, workflowNode.id, { ...interaction, agentName: names.get(interaction.agent) ?? null }));
    });
    node.on("interaction-closed", ({ id, outcome }) => {
      if (toolCalls.delete(id)) return;
      entry.waiting.delete(id);
      if (entry.work?.detail === WAITING && !entry.waiting.size) entry.work.detail = "Working";
      report(onInteractionClosed(run.id, workflowNode.id, id, outcome));
    });
    node.on("notice", ({ level, text }) => notice(text, level));
    // The lead moved to another session, such as the branch a revert made: the run saves it.
    node.on("lead-session", ({ session }) => report(onSession(run.id, workflowNode.id, session)));
    node.on("show", (shown) => {
      if (["file", "chart", "html"].includes(shown.what)) report(onShow(run.id, workflowNode.id, shown));
    });
    node.on("feature", ({ name, data }) => {
      // The plan's review chose a new session: once the turn ends, the node goes on in a new conversation.
      if (name === "plan-handover" && typeof data?.text === "string") entry.handover = data.text;
      else if (name === "research") report(onResearch(run.id, workflowNode.id, data ?? {}));
    });
    node.on("closed", () => {
      if (entries.get(id) === entry) entries.delete(id);
    });
    if ((generations.get(run.id) ?? 0) !== generation) {
      await node.close().catch(() => {});
      throw new Error(CLOSED_WHILE_OPENING);
    }
    for (const { level, text } of notes) notice(text, level);
    if (heldRuns.has(run.id)) node.holdSchedules?.(true);
    await onTrainings(run.id, workflowNode.id, trainings);
    await onSession(run.id, workflowNode.id, node.session);
    return entry;
  }

  /**
   * Keep `opened`, the promise of a node's entry, as the one every other open of the node waits for, until it
   * settles. Returns it.
   */
  function registerOpening(id, opened) {
    opening.set(id, opened);
    const done = () => {
      if (opening.get(id) === opened) opening.delete(id);
    };
    opened.then(done, done);
    return opened;
  }

  /** The open node of a run's harness node, opening it when it is not; `fresh` opens it on a new session. */
  async function open(run, workflowNode, { fresh = false } = {}) {
    const id = key(run.id, workflowNode.id);
    if (entries.has(id)) return entries.get(id);
    if (opening.has(id)) return opening.get(id);
    const generation = generations.get(run.id) ?? 0;
    return registerOpening(
      id,
      (async () => keepUnlessClosed(run, id, generation, await openEntry(run, workflowNode, { fresh, generation })))(),
    );
  }

  /**
   * Keep a node that has just opened as its run's open node, unless the run's nodes were closed while it opened
   * (a restart, a stop, a move): `openEntry` checks that before it saves the session, but a close may still fall
   * between that check and here, and a node kept then would outlive the close and take the restarted run's work
   * into the conversation the restart was meant to end. Such a node is closed, and the opening fails.
   */
  async function keepUnlessClosed(run, id, generation, entry) {
    if ((generations.get(run.id) ?? 0) !== generation) {
      await entry.node.close().catch(() => {});
      throw new Error(CLOSED_WHILE_OPENING);
    }
    entries.set(id, entry);
    return entry;
  }

  /** A message's attachments as `node.send` takes them: images and files' texts. */
  async function attachmentsOf(run, attachments) {
    const images = [];
    const files = [];
    for (const attachment of attachments ?? []) {
      const content = await readAttachment(run, attachment).catch(() => null);
      if (!content) continue;
      if (attachment.kind === "image" && content.data) images.push({ data: content.data, mimeType: attachment.mimeType, name: attachment.name });
      else if (attachment.kind === "text" && typeof content.text === "string") files.push({ name: attachment.name, text: content.text });
    }
    return { images, files };
  }

  /**
   * Start a new conversation on a node: the open node, or the one opening, closes once its trace is written, its
   * trace is set aside, and the node opens on a new session, which the run saves (`onSession`). The whole reopen is
   * the node's opening from the start, so any other open of the node waits for the new conversation, and a close of
   * the run meanwhile closes it too.
   */
  function reopenFresh(run, workflowNode) {
    const id = key(run.id, workflowNode.id);
    const generation = generations.get(run.id) ?? 0;
    const previous = entries.get(id) ?? null;
    const pending = previous ? null : opening.get(id) ?? null;
    if (previous) entries.delete(id);
    return registerOpening(
      id,
      (async () => {
        const had = previous ?? (pending ? await pending.catch(() => null) : null);
        if (had) {
          if (entries.get(id) === had) entries.delete(id);
          await had.writing;
          await had.node.close().catch(() => {});
        }
        const folder = await logFolder(run);
        const moved = await setTraceAside(folder, workflowNode.id).catch((error) => {
          console.error("LittleWhale: could not set a trace aside.", error);
          return null;
        });
        if (moved) onTraceSetAside(run.id, workflowNode.id, traceFile(folder, workflowNode.id));
        if ((generations.get(run.id) ?? 0) !== generation) throw new Error(CLOSED_WHILE_OPENING);
        return keepUnlessClosed(run, id, generation, await openEntry(run, workflowNode, { fresh: true, generation }));
      })(),
    );
  }

  /**
   * Send a harness node of a run what it works on, `{text, attachments, fresh}` (or a text); its answer arrives
   * through `onAnswer`. With `fresh`, the node starts a new conversation with it.
   */
  function send(run, nodeId, input) {
    const { text, attachments = [], fresh = false } = typeof input === "string" ? { text: input } : input;
    const id = key(run.id, nodeId);
    if (activity.has(id)) return;
    const workflowNode = run.workflow.nodes.find((item) => item.id === nodeId);
    // This piece of work: an interrupt or a close drops its answer, and only its own activity is cleared.
    const work = { detail: "Starting", interrupted: false, stopped: false, steers: [], sending: false };
    activity.set(id, work);
    (async () => {
      let answer;
      let entry = null;
      try {
        entry = fresh ? await reopenFresh(run, workflowNode) : await open(run, workflowNode);
        if (work.interrupted) return;
        entry.folder = logFolder(run);
        entry.work = work;
        const extra = await attachmentsOf(run, attachments);
        // What the user steered while the node was not working yet goes out with its message.
        const said = [text, ...work.steers.splice(0)].filter(Boolean).join("\n\n");
        work.sending = true;
        let result = await entry.node.send({ text: said || (extra.files.length || extra.images.length ? "See the attached files." : said), ...(extra.images.length ? { images: extra.images } : {}), ...(extra.files.length ? { files: extra.files } : {}) });
        // The plan's review handed the plan to a new session. A node with plan arrows hands it along them, as its
        // answer (run.js, `harnessAnswer` with `handover`); otherwise the node goes on in a new conversation from it.
        const handsOver = planTargetsOf(run.workflow, nodeId).length > 0;
        if (entry.handover && handsOver && !work.interrupted) {
          const handover = entry.handover;
          entry.handover = null;
          await entry.writing;
          if (activity.get(id) === work) activity.delete(id);
          if (entry.work === work) entry.work = null;
          await onAnswer(run.id, nodeId, { text: handover, error: false, handover: true, sessionId: result.session }).catch((error) => console.error("LittleWhale: could not save a plan's hand-over.", error));
          flushDeferred(run.id, nodeId);
          return;
        }
        while (entry.handover && !work.interrupted) {
          const handover = entry.handover;
          entry.handover = null;
          await entry.writing;
          await onNotice(run.id, nodeId, { level: "info", text: `${workflowNode.label} goes on in a new conversation, which starts with the plan.` }).catch(() => {});
          entries.delete(id);
          await entry.node.close().catch(() => {});
          entry = await open(run, workflowNode, { fresh: true });
          entry.folder = logFolder(run);
          entry.work = work;
          result = await entry.node.send({ text: handover });
        }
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
      flushDeferred(run.id, nodeId);
    })();
  }

  /** Deliveries that waited for a node's work to end, by node: `[{run, text, schedule}]`. */
  const deferred = new Map();
  function flushDeferred(runId, nodeId) {
    const id = key(runId, nodeId);
    const waiting = deferred.get(id);
    if (!waiting?.length || activity.has(id)) return;
    const next = waiting.shift();
    if (!waiting.length) deferred.delete(id);
    deliver(next.run, nodeId, next);
  }

  /**
   * Deliver a scheduled task's text into a harness node's own conversation, as a turn of its own nobody in the run
   * asked for (a task aimed at a new session: a harness node has one conversation). It waits for the node's work.
   */
  async function deliver(run, nodeId, { text, schedule }) {
    const id = key(run.id, nodeId);
    if (activity.has(id)) {
      deferred.set(id, [...(deferred.get(id) ?? []), { run, text, schedule }]);
      return;
    }
    const workflowNode = run.workflow.nodes.find((item) => item.id === nodeId);
    const entry = await open(run, workflowNode);
    entry.pendingSchedule = { ...schedule, text };
    entry.node.send({ text }).catch((error) => console.error("LittleWhale: could not deliver a scheduled task.", error));
  }

  /** Open a run's harness node if it is not open: a node holding a due task's session then takes it. */
  async function ensureOpen(run, nodeId) {
    const workflowNode = run.workflow.nodes.find((item) => item.id === nodeId && item.kind === "harness");
    if (!workflowNode) throw new Error("No such harness in this run.");
    return open(run, workflowNode);
  }

  /**
   * Run a command a feature offers on a run's harness node (engine/docs/api.md, `node.command`), opening the node
   * when it is not open. Rejects with the engine's error.
   */
  async function nodeCommand(run, nodeId, name, params = {}) {
    const entry = await ensureOpen(run, nodeId);
    return entry.node.command(name, params);
  }

  /**
   * Write a transcript of another tool (a Claude Code or Codex JSONL) as a new session of a run's harness node, which
   * the node then continues (engine.importSession). The node closes, so its next message opens it there. Resolves
   * with the engine's `{ session, format, messages, dropped }`.
   */
  async function importTranscript(run, nodeId, transcript) {
    const workflowNode = run.workflow.nodes.find((item) => item.id === nodeId && item.kind === "harness");
    if (!workflowNode) throw new Error("No such harness in this run.");
    if (activity.has(key(run.id, nodeId))) throw Object.assign(new Error(`${workflowNode.label} is working; wait until it is done.`), { code: "BUSY" });
    const { engine, built, environment } = await prepare(run, workflowNode);
    const imported = await engine.importSession({ definition: built.definition, environment: { folder: environment.folder }, transcript, secrets: built.secrets });
    const entry = entries.get(key(run.id, nodeId));
    if (entry) {
      entries.delete(key(run.id, nodeId));
      await entry.node.close().catch(() => {});
    }
    await onSession(run.id, nodeId, imported.session);
    return imported;
  }

  /**
   * Hold or release the scheduled tasks of a run's nodes (`node.holdSchedules`): a paused run takes none, and what
   * came due meanwhile is delivered once it runs again. A node opened while the run is held is held too.
   */
  function holdSchedules(runId, held) {
    if (held) heldRuns.add(runId);
    else heldRuns.delete(runId);
    for (const [id, entry] of entries) if (id.startsWith(`${runId}:`)) entry.node.holdSchedules?.(held);
  }

  /** The checked definition of an open node, or null. */
  const definitionOf = (runId, nodeId) => entries.get(key(runId, nodeId))?.definition ?? null;

  /**
   * What a harness node of a run would open on, without opening it: the checked definition and the client, made as
   * opening makes them (`prepare`), the trainings that apply laid over it. Rejects as opening would.
   * @returns {Promise<{ definition: object, client: object }>}
   */
  async function definitionFor(run, nodeId) {
    const workflowNode = (await workflowOf(run)).nodes.find((node) => node.id === nodeId);
    if (!workflowNode || workflowNode.kind !== "harness") throw new Error(`The run has no harness node ${nodeId}.`);
    const { checked, tools } = await prepare(run, workflowNode);
    return { definition: checked.definition, client: tools.length ? { ...CLIENT, tools } : CLIENT };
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

  /**
   * Give a working node's own agent a message it reads at its next step; a node whose message has not gone out yet
   * (it is opening, or starting a new conversation) gets it with that message. False when the node is not at work.
   */
  async function steer(runId, nodeId, text) {
    const work = activity.get(key(runId, nodeId));
    if (!work) return false;
    if (work.steers && !work.sending) {
      work.steers.push(text);
      return true;
    }
    const entry = entries.get(key(runId, nodeId));
    if (!entry) return false;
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
    for (const id of [...deferred.keys()]) if (id.startsWith(`${runId}:`)) deferred.delete(id);
    // An opening in flight closes its own node when it sees the run was closed; the run's next open must not wait for it.
    for (const id of [...opening.keys()]) if (id.startsWith(`${runId}:`)) opening.delete(id);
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

  /** Forget what a run's harnesses did, as a restart does: their traces, and those of their earlier conversations. */
  async function clearTraces(run) {
    const folder = await logFolder(run);
    const names = await readdir(folder).catch(() => []);
    await Promise.all(names.filter((item) => item.endsWith(".trace.jsonl")).map((item) => rm(join(folder, item), { force: true })));
    await forgetConversations(run);
  }

  /** Remove the traces of a run's earlier conversations, as deleting the run does; its other logs stay. */
  async function forgetConversations(run) {
    await rm(join(await logFolder(run), CONVERSATIONS), { recursive: true, force: true });
  }

  /** Close every node of every run. */
  const closeAll = () => Promise.all([...new Set([...entries.keys(), ...activity.keys()].map((id) => id.split(":")[0]))].map(close));

  return { send, steer, command, answer, live, sessionOf, interrupt, close, activityOf, busy, clearTraces, forgetConversations, closeAll, deliver, ensureOpen, nodeCommand, definitionOf, definitionFor, importTranscript, holdSchedules, workflowOf };
}
