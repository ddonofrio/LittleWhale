// The long-commands feature's Cordis plugin, at the root of a node, so it sees every agent. DeepSeek Harness's shell
// tool registers each command as a job and waits for it, and leaves it running when the wait ends. From then on the
// command is the agent's to attend, until the agent sends it to the background. This plugin:
// - sets how long a command, or a `job_output` that waits, waits (`tools/execute`, the arguments the tool runs with);
// - adds to the result of one still running where it stands and what the agent can do (`tools/post-execute`);
// - refuses a second command while one is unattended, and one too many in the background (`tools/pre-execute`);
// - holds an answer given with one unattended, and once one given with some in the background (`agent/turn-stopping`);
// - gives what is left running to the run when its agent ends (registry.mjs), tells whoever reads the answer, and
//   stops it when the user stops the run;
// - marks the requests whose tool list the transform words (`llm/stream`), and leaves DeepSeek Harness's guidance on
//   background jobs out of the prompt (`system-prompt/assemble`).
// It never ends a command by itself. The rules and texts are rules.mjs; the tool that sends to the background is
// tool-plugin.mjs, through the service this provides. It keeps, per agent, the commands it started, while one may run.
import { importDsh } from "../../runtime/dsh.mjs";
import { appendText, isNoticeResult, NOTICE_INFO_NAME, resultText } from "../nudges/notices.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { stoppedByUser } from "../turn-lifecycle/rule.mjs";
import { fromTheStart, giveToRun } from "./registry.mjs";
import {
  ANSWERS_HELD, argumentsOf, heldText, leftRunningText, lookText, notRunningText, reminderText, secondCommandText, sentText, SHELL_TOOLS, SHORTEST_WAIT_SECONDS,
  startedText, STOP_TOOL, STOP_WAIT_MS, stoppedText, tooManyText, unknownText, userText, WAIT_TOOL,
} from "./rules.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-long-commands";

/** The bridge (request fields), the job registry, the agents, and the presets, to know an agent's. */
export const inject = ["littlewhale", "jobs", "agents", "agentPresets"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/long-commands";

/** The source of the messages this feature sends. */
const SOURCE = { kind: "littlewhale-long-commands", form: "notice" };

/**
 * The section DeepSeek Harness's job tools add to the system prompt. Each result here says how to follow its command,
 * and that section says otherwise: to stop, before answering, what no longer matters.
 */
const JOBS_SECTION = "tool:jobs";

/** The tool that launches a subagent, and what its result says of it: its name and how it ended. */
const LAUNCH = "subagent";
const TASK_TAG = /<task id="([^"]+)" state="([^"]+)">/;

/** Whether a job is still running, or being stopped. */
const isRunning = (job) => job?.status === "running" || job?.status === "stopping";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ waitMs: number, longestMs: number, atOnce: number | null, stopEnds: boolean, underAnswer: boolean, agents: string[], secondMs?: number }} config
 *   `agents`: the presets with a shell; `atOnce`: how many commands an agent may have in the background; `stopEnds`:
 *   whether the user's stop ends commands; `underAnswer`: whether the user is told under the answer, which one that is
 *   a JSON object of a schema has no place for; `secondMs`: how long a second lasts, for a test
 */
export async function apply(ctx, config) {
  const [{ createUserMessage }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const scale = (config.secondMs ?? 1000) / 1000;
  const limits = { waitMs: config.waitMs, longestMs: config.longestMs, shortestMs: SHORTEST_WAIT_SECONDS * 1000 };
  const since = (time) => (Date.now() - time) / scale;
  const warn = (what, error) => process.stderr.write(`littlewhale-long-commands: ${what}: ${error?.message ?? error}\n`);
  const message = (text, summary) => createUserMessage({ content: [{ type: "text", text }], source: { ...SOURCE, summary } });

  /**
   * Per agent, by session: the commands it started or looked at, by job (`{ own, background, lookedAt }`), the ones it
   * was reminded of, its answers held in a row, and whether what it leaves is given to the run when it ends.
   */
  const agents = new Map();
  const newAgent = () => ({ commands: new Map(), reminded: new Set(), held: 0, watched: false });
  const memoryOf = (agent) => {
    const id = String(agent.session.id);
    if (!agents.has(id)) agents.set(id, newAgent());
    return agents.get(id);
  };
  /** The commands given to the run, each with the session of the lead of its tree. */
  const given = new Map();
  /** The commands the user was told of. */
  const toldUser = new Set();
  /** Sessions whose turn the user stopped, until their next one. */
  const stopped = new Set();
  /** Subagents whose launch returned before they ended. */
  const inBackground = new Set();

  const hasShell = (agent) => Boolean(agent) && config.agents.includes(presetOf(ctx, agent));
  const parentOf = (agent) => (agent.session.header?.parentSession ? String(agent.session.header.parentSession) : null);
  /** The sessions from an agent up to its lead. */
  function lineOf(agent) {
    const line = [String(agent.session.id)];
    for (let parent = parentOf(agent); parent; ) {
      line.push(parent);
      const above = ctx.agents.get(parent);
      parent = above ? parentOf(above) : null;
    }
    return line;
  }

  /** The commands a session started that are still running, by the registry; of one that has ended, those of the run. */
  function running(session, wanted = () => true) {
    const mine = agents.get(session)?.commands ?? new Map();
    return ctx.jobs
      .list(session)
      .filter((job) => isRunning(job) && mine.get(job.id)?.own && wanted(mine.get(job.id)))
      .map((job) => ({ id: job.id, label: job.label, elapsedMs: since(job.startedAt) }));
  }
  const unattended = (session) => running(session, (command) => !command.background)[0];
  const behind = (session) => running(session, (command) => command.background);
  const jobIn = (session, id) => ctx.jobs.list(session).find((job) => job.id === id);

  /** Give what a session left running to the run, unless the user stopped it, whose stop ends it. */
  function leave(agent) {
    const session = String(agent.session.id);
    const line = lineOf(agent);
    if (line.some((id) => stopped.has(id))) return;
    for (const { id } of running(session)) {
      try {
        giveToRun(ctx.jobs, id);
        given.set(id, line.at(-1));
        agents.get(session).commands.get(id).background = true;
      } catch (error) {
        warn(`could not keep ${id} running after its agent`, error);
      }
    }
  }

  /** Keep a command of an agent; from its first one, what the agent leaves running is given to the run as it ends. */
  function keep(agent, id, command) {
    const memory = memoryOf(agent);
    memory.commands.set(id, { ...memory.commands.get(id), ...command, lookedAt: Date.now() });
    if (memory.watched) return;
    memory.watched = true;
    // After the registry's own cleanup of this agent's jobs was attached, at its first command, so it runs before it.
    agent.ctx.effect(() => () => leave(agent), "littlewhale-long-commands.leave()");
  }

  ctx.on("agent/disposed", ({ agent }) => {
    const session = String(agent.session.id);
    // Whoever launched it may not have read its answer yet: what it left is kept until it ends.
    if (!running(session).length) agents.delete(session);
    inBackground.delete(session);
  });

  const deny = (reason) => ({ kind: "deny", reason, info: { name: NOTICE_INFO_NAME } });
  const isFull = (session) => config.atOnce !== null && behind(session).length >= config.atOnce;

  ctx.on("tools/pre-execute", async (exec, next) => {
    if (!SHELL_TOOLS.includes(exec.name) || !hasShell(exec.agent)) return next();
    const session = String(exec.agent.session.id);
    const waiting = unattended(session);
    if (waiting) return deny(secondCommandText(waiting));
    if (exec.arguments?.run_in_background === true && isFull(session)) return deny(tooManyText(behind(session)));
    return next();
  });

  ctx.on("tools/execute", async (exec, next) => {
    const call = exec.arguments;
    if (!hasShell(exec.agent) || call === null || typeof call !== "object") return next();
    const seen = memoryOf(exec.agent).commands.get(call.job_id);
    if (exec.name === WAIT_TOOL && !seen && given.has(call.job_id)) fromTheStart(ctx.jobs, call.job_id);
    const args = argumentsOf({ tool: exec.name, args: call, sinceLook: seen ? since(seen.lookedAt) : null, limits });
    if (!args) return next();
    const scaled = (key) => (Number.isFinite(args[key]) && args[key] > 0 ? { [key]: Math.max(1, args[key] * scale) } : {});
    // The tool runs with its wait; everything else, the log included, keeps the call as the model made it.
    exec.arguments = Object.freeze({ ...args, ...scaled("timeoutMs"), ...scaled("timeout_ms") });
    try {
      return await next();
    } finally {
      exec.arguments = call;
    }
  });

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    const { agent } = exec;
    if (!agent) return decision;
    // A program that called the tool reads its value, not this text.
    const add = (text) => (exec.parent === undefined ? { ...(decision ?? {}), kind: "accept", content: appendText(decision?.content ?? result.content, text) } : decision);
    if (exec.name === LAUNCH) {
      const text = afterLaunch(agent, resultText(decision, result));
      return text && decision?.kind !== "block" ? add(`\n\n${text}`) : decision;
    }
    if (!hasShell(agent)) return decision;
    // A refused call is nothing done between two answers.
    if (!isNoticeResult(result)) memoryOf(agent).held = 0;
    if (result?.isError || decision?.kind === "block") return decision;
    const { value } = result;

    if (exec.name === STOP_TOOL) {
      const job = value?.job;
      if (value?.outcome !== "cancellation-requested" || !SHELL_TOOLS.includes(job?.kind)) return decision;
      return isRunning(await ctx.jobs.wait(job.id, STOP_WAIT_MS, agent.id)) ? decision : add(stoppedText(since(job.startedAt)));
    }
    if (SHELL_TOOLS.includes(exec.name) && value?.kind === "background") {
      keep(agent, value.jobId, { own: true, background: true });
      return add(startedText(value.jobId));
    }
    const first = SHELL_TOOLS.includes(exec.name) && value?.kind === "promoted";
    if (!first && !(exec.name === WAIT_TOOL && SHELL_TOOLS.includes(value?.job?.kind) && isRunning(value.job))) return decision;
    const id = first ? value.jobId : value.job.id;
    keep(agent, id, first ? { own: true, background: false } : {});
    const job = jobIn(agent.id, id);
    // It ended since the tool returned: the job tools tell the agent.
    if (!isRunning(job)) return decision;
    const asked = first ? exec.arguments?.timeoutMs : exec.arguments?.wait === true ? exec.arguments.timeout_ms : undefined;
    const command = memoryOf(agent).commands.get(id);
    return add(lookText({
      id,
      elapsedMs: since(job.startedAt),
      printed: job.output.total > 0,
      news: (first ? value.output : value.text).trim() !== "",
      first,
      background: !command.own || command.background,
      cappedAtMs: asked > limits.longestMs ? limits.longestMs : null,
    }));
  });

  /** What a subagent whose launch just returned left running, for the agent that launched it; null when nothing. */
  function afterLaunch(agent, text) {
    const [, taskName, state] = TASK_TAG.exec(text) ?? [];
    const registry = ctx.get("littlewhaleAgents");
    const session = taskName && (registry?.launchedByName?.(taskName) ?? registry?.byName(taskName))?.session;
    if (!session) return null;
    if (state === "running" || state === "waiting") {
      inBackground.add(String(session));
      return null;
    }
    const commands = running(String(session));
    return commands.length ? leftRunningText(taskName, commands, hasShell(agent)) : null;
  }

  /** Tell whoever reads an agent's answer what goes on running. */
  function tell(agent) {
    const session = String(agent.session.id);
    if (parentOf(agent) !== null) {
      // The launch it answers says it (`afterLaunch`), unless that launch returned long ago.
      const commands = running(session);
      const above = ctx.agents.get(parentOf(agent));
      if (!inBackground.has(session) || !commands.length || !above) return;
      const text = leftRunningText(ctx.get("littlewhaleAgents")?.instanceOf(agent)?.name ?? "A subagent", commands, hasShell(above));
      above.inject(message(text, "Commands a subagent left running"));
      return;
    }
    const ofRun = ctx.jobs.list(session).filter((job) => isRunning(job) && given.get(job.id) === session).map((job) => ({ id: job.id, label: job.label, elapsedMs: since(job.startedAt) }));
    const commands = [...ofRun, ...running(session)].filter(({ id }) => !toldUser.has(id));
    if (!commands.length) return;
    for (const { id } of commands) toldUser.add(id);
    const text = userText(commands);
    appendPluginRecord(agent.session, RECORD, { kind: "left-running", commands, text, ...(config.underAnswer ? { answerNote: text } : {}) });
    if (!config.underAnswer) ctx.littlewhale.emit("notice", { level: "info", feature: "long-commands", text });
  }

  ctx.on("agent/turn-stopping", async ({ agent }) => {
    // Another feature already sent the agent on: it has not finished.
    if (agent.inbox.nextStep.length) return;
    if (hasShell(agent)) {
      const session = String(agent.session.id);
      const memory = memoryOf(agent);
      const waiting = unattended(session);
      if (waiting && memory.held < ANSWERS_HELD) {
        memory.held += 1;
        agent.steer(message(heldText(waiting), "A command is still running"));
        return;
      }
      memory.held = 0;
      // It only answers: its command goes on in the background, where nobody has to attend it.
      if (waiting) memory.commands.get(waiting.id).background = true;
      const commands = behind(session);
      if (!waiting && commands.some(({ id }) => !memory.reminded.has(id))) {
        for (const { id } of commands) memory.reminded.add(id);
        agent.steer(message(reminderText(commands), "Commands in the background are still running"));
        return;
      }
    }
    tell(agent);
  });

  ctx.on("session/event", (session, event) => {
    const id = String(session.id);
    if (event?.type === "turn/start") stopped.delete(id);
    if (event?.type !== "turn/end" || !config.stopEnds || !stoppedByUser(event.data?.reason)) return;
    stopped.add(id);
    // Not inside the log's own publication. The lead's own commands are the turn-lifecycle feature's to stop.
    setImmediate(() => {
      for (const [job, lead] of given) if (lead === id && isRunning(jobIn(id, job))) ctx.jobs.kill(job, id, "stopped by the user");
    });
  });

  ctx.provide("littlewhaleLongCommands", {
    /**
     * Send a running command of an agent to the background.
     * @param {object} agent
     * @param {string} id
     * @returns {{ ok: boolean, text: string }}  what the agent reads
     */
    toBackground(agent, id) {
      const session = String(agent.session.id);
      const job = jobIn(agent.id, id);
      if (!job || !SHELL_TOOLS.includes(job.kind)) return { ok: false, text: unknownText(id, running(session)) };
      if (!isRunning(job)) return { ok: true, text: notRunningText(id) };
      const command = memoryOf(agent).commands.get(id);
      if (command?.own && !command.background) {
        if (isFull(session)) return { ok: false, text: tooManyText(behind(session)) };
        command.background = true;
      }
      return { ok: true, text: sentText({ id, elapsedMs: since(job.startedAt) }) };
    },
  });

  ctx.on("system-prompt/assemble", async (assembly, context, next) => {
    const out = await next();
    if (hasShell(context.agent)) for (const section of out.sections) if (section.name === JOBS_SECTION) section.text = "";
    return out;
  });

  ctx.on("llm/stream", (options, next) => {
    if (options?.sessionId !== undefined && hasShell(ctx.agents.get(options.sessionId))) ctx.littlewhale.request(String(options.sessionId), { [FIELD]: true });
    return next();
  });
}
