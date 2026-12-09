// The rules a harness applies while a swarm runs, as plain functions over the swarm's definition
// (web/public/swarm.js) and what the harness knows of the run. They follow DeepSeek Harness's subagent runtime
// (vendor/deepseek/packages/subagent): every instance has a unique name, a launch is admitted against a shared
// capacity, and an agent stops what it launched. Nothing here runs an agent.

// As DeepSeek Harness names subagents: lower-case letters, digits, and hyphens, starting with a letter, at most
// 32 characters; `lead` is the root agent's.
const NAME = /^[a-z][a-z0-9-]{0,31}$/;
const RESERVED = new Set(["lead"]);

const refuse = (code, message) => ({ ok: false, code, message });

/**
 * The name of a new instance of an agent, unique in the swarm's run: the name asked for, or the agent's code and
 * the next free number (`coder-1`, `coder-2`).
 * @param {string} code    the agent's code (agentCodes in web/public/swarm.js)
 * @param {string[]} taken the names of the run's instances, running or not
 * @param {string} [requested]
 * @returns {{ok: true, name: string} | {ok: false, code: "INVALID_NAME" | "NAME_TAKEN", message: string}}
 */
export function instanceName(code, taken, requested) {
  if (requested !== undefined) {
    if (!NAME.test(requested) || RESERVED.has(requested)) {
      return refuse("INVALID_NAME", "A name is lower-case letters, digits, and hyphens, starts with a letter, has at most 32 characters, and is not lead.");
    }
    if (taken.includes(requested)) return refuse("NAME_TAKEN", `Another agent is already named ${requested}. Choose another name, or message that agent.`);
    return { ok: true, name: requested };
  }
  for (let n = 1; ; n += 1) {
    const name = `${code.slice(0, 26)}-${n}`;
    if (!taken.includes(name)) return { ok: true, name };
  }
}

/**
 * Whether the swarm lets a subagent be launched now.
 * @param {object} swarm
 * @param {{ agentId: string, running: number, launched: number }} run  the agent to launch, how many subagents
 *   of the run are running, and how many the run has launched so far
 * @returns {{ok: true} | {ok: false, code: "SUBAGENTS_DISABLED" | "AGENT_NOT_LAUNCHABLE" | "PARALLEL_LIMIT" | "SERIAL_LIMIT", message: string}}
 */
export function admitLaunch(swarm, { agentId, running, launched }) {
  const { enabled, agentIds, parallel, serial } = swarm.subagents;
  const count = (n) => `${n} subagent${n === 1 ? "" : "s"}`;
  if (!enabled) return refuse("SUBAGENTS_DISABLED", "This swarm does not let agents launch subagents.");
  if (!agentIds.includes(agentId)) return refuse("AGENT_NOT_LAUNCHABLE", "This swarm does not let that agent be launched as a subagent.");
  if (launched >= serial) return refuse("SERIAL_LIMIT", `This swarm has launched its ${count(serial)}; it launches no more. Finish the work with the agents that exist.`);
  if (running >= parallel) return refuse("PARALLEL_LIMIT", `This swarm runs ${count(parallel)} at a time. Wait for one to finish, or stop one you launched.`);
  return { ok: true };
}

/**
 * Whether the instance named `caller` may stop `target`: always a subagent it launched; another agent's subagent
 * only when the swarm allows it; never itself, and never an agent the swarm started (`launchedBy` null).
 * @param {{ name: string, launchedBy: string | null }} target
 */
export function canStop(swarm, caller, target) {
  if (target.name === caller || target.launchedBy === null) return false;
  return target.launchedBy === caller || swarm.subagents.stopOthers;
}

/**
 * How an agent takes in another agent's context, decided before anything is compacted: load it when it fits
 * beside the reader's conversation; compact the reader's conversation first when it fits only then; fail, with
 * nothing compacted, when it would not fit even then. All sizes are in tokens.
 * @param {{ incoming: number, used: number, compacted: number, window: number, reserve: number }} sizes
 *   `incoming` is the context to load, `used` the reader's conversation, `compacted` what that conversation is
 *   expected to take once compacted, `window` the reader's context window, and `reserve` what stays free for
 *   the answer.
 * @returns {{action: "load"} | {action: "compact-then-load"} | {action: "fail", code: "CONTEXT_TOO_LARGE", message: string}}
 */
export function planContextLoad({ incoming, used, compacted, window, reserve }) {
  const room = window - reserve;
  if (used + incoming <= room) return { action: "load" };
  if (compacted + incoming <= room) return { action: "compact-then-load" };
  return {
    action: "fail",
    code: "CONTEXT_TOO_LARGE",
    message: `That context is ${incoming} tokens and at most ${Math.max(0, room - compacted)} fit here, even after compacting this conversation. Read its compacted context or its dialogue instead.`,
  };
}
