// The long-commands feature's Cordis plugin, at the root of a node, so it sees every agent. DeepSeek Harness's shell
// tool registers each command as a job and waits for it, and leaves it running when the wait ends. This plugin:
// - sets how long a command, or a `job_output` that waits, waits (`tools/execute`, the arguments the tool runs with);
// - adds to the result of one still running where it stands and what the agent can do (`tools/post-execute`);
// - refuses one more command when as many as the harness allows were left running (`tools/pre-execute`);
// - stops what an agent left running when it answers, and tells it (`agent/turn-stopping`);
// - marks the requests whose tool list the transform words (`llm/stream`), and leaves the guidance on background jobs
//   out of the prompt of an agent that starts none (`system-prompt/assemble`).
// The rules and texts are rules.mjs. It keeps, per agent, the commands left running, dropped with the agent, whose
// disposal stops its jobs.
import { importDsh } from "../../runtime/dsh.mjs";
import { appendText, NOTICE_INFO_NAME } from "../nudges/notices.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { argumentsOf, endedText, lookText, NO_BACKGROUND, SHELL_TOOLS, SHORTEST_WAIT_SECONDS, STOP_TOOL, STOP_WAIT_MS, stoppedText, tooManyText, WAIT_TOOL } from "./rules.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-long-commands";

/** The bridge (request fields), the job registry, the agents, and the presets, to know an agent's. */
export const inject = ["littlewhale", "jobs", "agents", "agentPresets"];

/**
 * The section DeepSeek Harness's job tools add to the system prompt, on background jobs an agent starts and works
 * beside. An agent that starts none is not told it: each result says how to follow its command.
 */
const JOBS_SECTION = "tool:jobs";

/** Whether a job is still running, or being stopped. */
const isRunning = (job) => job?.status === "running" || job?.status === "stopping";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ waitMs: number, longestMs: number, atOnce: number | null, agents: Record<string, { background: boolean }>, secondMs?: number }} config
 *   `agents`: those with a shell, by preset, and whether they may start commands in the background; `atOnce`: how many
 *   commands an agent may leave running; `secondMs`: how long a second lasts, for a test
 */
export async function apply(ctx, config) {
  const { createUserMessage } = await importDsh("llm/llm/lib/index.js");
  const scale = (config.secondMs ?? 1000) / 1000;
  const limits = { waitMs: config.waitMs, longestMs: config.longestMs, shortestMs: SHORTEST_WAIT_SECONDS * 1000 };
  const since = (time) => (Date.now() - time) / scale;

  /** The commands each agent left running, by its session, then by job: `{ yielded, lookedAt }`. */
  const left = new Map();
  const leftOf = (agent) => {
    const id = String(agent.session.id);
    if (!left.has(id)) left.set(id, new Map());
    return left.get(id);
  };
  const settingsOf = (agent) => (agent ? config.agents[presetOf(ctx, agent)] : undefined);
  ctx.on("agent/disposed", ({ agent }) => left.delete(String(agent.session.id)));

  /** The agent's commands that are still running, forgetting those that ended. */
  function running(agent) {
    const mine = leftOf(agent);
    const jobs = ctx.jobs.list(agent.id).filter((job) => mine.has(job.id) && isRunning(job));
    for (const id of mine.keys()) if (!jobs.some((job) => job.id === id)) mine.delete(id);
    return jobs.map((job) => ({ id: job.id, label: job.label, elapsedMs: since(job.startedAt), yielded: mine.get(job.id).yielded }));
  }

  const jobIn = (agent, id) => ctx.jobs.list(agent.id).find((job) => job.id === id);

  /** Wait for a command that was told to stop; false when it has not ended in time. */
  const ended = async (agent, id) => !isRunning(await ctx.jobs.wait(id, STOP_WAIT_MS, agent.id));

  ctx.on("tools/pre-execute", async (exec, next) => {
    const settings = SHELL_TOOLS.includes(exec.name) ? settingsOf(exec.agent) : undefined;
    if (!settings) return next();
    const deny = (reason) => ({ kind: "deny", reason, info: { name: NOTICE_INFO_NAME } });
    if (exec.arguments?.run_in_background === true && !settings.background) return deny(NO_BACKGROUND);
    const now = config.atOnce === null ? [] : running(exec.agent);
    return now.length && now.length >= config.atOnce ? deny(tooManyText(now)) : next();
  });

  ctx.on("tools/execute", async (exec, next) => {
    const given = exec.arguments;
    if (!settingsOf(exec.agent) || given === null || typeof given !== "object") return next();
    const look = exec.name === WAIT_TOOL ? leftOf(exec.agent).get(given.job_id) : undefined;
    const args = argumentsOf({ tool: exec.name, args: given, sinceLook: look ? since(look.lookedAt) : null, limits });
    if (!args) return next();
    const scaled = (key) => (Number.isFinite(args[key]) && args[key] > 0 ? { [key]: Math.max(1, args[key] * scale) } : {});
    // The tool runs with its wait; everything else, the log included, keeps the call as the model made it.
    exec.arguments = Object.freeze({ ...args, ...scaled("timeoutMs"), ...scaled("timeout_ms") });
    try {
      return await next();
    } finally {
      exec.arguments = given;
    }
  });

  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    const { agent } = exec;
    if (!settingsOf(agent) || result?.isError || decision?.kind === "block") return decision;
    // A program that called the tool reads its value, not this text.
    const add = (text) => (exec.parent === undefined ? { ...(decision ?? {}), kind: "accept", content: appendText(decision?.content ?? result.content, text) } : decision);
    const { value } = result;

    if (exec.name === STOP_TOOL) {
      const job = value?.job;
      if (value?.outcome !== "cancellation-requested" || !SHELL_TOOLS.includes(job?.kind) || !(await ended(agent, job.id))) return decision;
      leftOf(agent).delete(job.id);
      return add(stoppedText(since(job.startedAt)));
    }

    const mine = leftOf(agent);
    if (SHELL_TOOLS.includes(exec.name) && value?.kind === "background") {
      mine.set(value.jobId, { yielded: false, lookedAt: Date.now() });
      return decision;
    }
    const first = SHELL_TOOLS.includes(exec.name) && value?.kind === "promoted";
    if (!first && !(exec.name === WAIT_TOOL && SHELL_TOOLS.includes(value?.job?.kind) && isRunning(value.job))) return decision;
    const id = first ? value.jobId : value.job.id;
    const job = jobIn(agent, id);
    if (!job) return decision;
    mine.set(id, { yielded: first || mine.get(id)?.yielded === true, lookedAt: Date.now() });
    // It ended since the tool returned: the job tools tell the agent.
    if (!isRunning(job)) return decision;
    const asked = first ? exec.arguments?.timeoutMs : exec.arguments?.wait === true ? exec.arguments.timeout_ms : undefined;
    return add(lookText({
      id,
      elapsedMs: since(job.startedAt),
      printed: job.output.total > 0,
      news: (first ? value.output : value.text).trim() !== "",
      first,
      cappedAtMs: asked > limits.longestMs ? limits.longestMs : null,
    }));
  });

  ctx.on("agent/turn-stopping", async ({ agent }) => {
    // Another feature already sent the agent on: it has not finished.
    if (!settingsOf(agent) || agent.inbox.nextStep.length) return;
    // A command the lead put in the background itself keeps running and wakes it; a subagent's ends with it.
    const child = Boolean(agent.session.header?.parentSession);
    const commands = running(agent).filter((command) => child || command.yielded);
    if (!commands.length) return;
    for (const { id } of commands) ctx.jobs.kill(id, agent.id, "its agent answered");
    await Promise.all(commands.map(({ id }) => ended(agent, id)));
    for (const { id } of commands) leftOf(agent).delete(id);
    agent.steer(createUserMessage({
      content: [{ type: "text", text: endedText(commands.map(({ label, elapsedMs }) => ({ label, elapsedMs }))) }],
      source: { kind: "littlewhale-long-commands", form: "notice", summary: "Commands left running were stopped" },
    }));
  });

  ctx.on("system-prompt/assemble", async (assembly, context, next) => {
    const out = await next();
    const settings = settingsOf(context.agent);
    if (settings && !settings.background) for (const section of out.sections) if (section.name === JOBS_SECTION) section.text = "";
    return out;
  });

  ctx.on("llm/stream", (options, next) => {
    const settings = options?.sessionId === undefined ? undefined : settingsOf(ctx.agents.get(options.sessionId));
    if (settings) ctx.littlewhale.request(String(options.sessionId), { [FIELD]: settings.background ? "background" : "wait" });
    return next();
  });
}
