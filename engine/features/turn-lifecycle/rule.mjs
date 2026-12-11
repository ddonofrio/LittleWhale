// The turn-lifecycle rules, as plain functions: what becomes of a message the user sends while the agent works,
// what becomes of an agent's queue when it is stopped, which jobs a stop ends, the notice a resumed turn gets, and
// the queue as the `queue` command shows it. plugin.mjs applies them through DeepSeek Harness's hooks.

/** The values of the `incomingMessages` option. */
export const INCOMING = ["next-step", "next-turn", "supersede"];

/** The answer reason of a turn a newer message superseded (host/answer.mjs reads it from this feature's record). */
export const SUPERSEDED_REASON = "superseded";

/**
 * Added as a user message to the first step after a session whose last turn was interrupted is continued.
 * Kilo Code's text, verbatim: vendor/kilo/packages/opencode/src/kilocode/session/continuation.ts:46 (MIT).
 */
export const RESUME_NOTICE =
  "[TASK RESUMPTION] Resume the interrupted task using the existing conversation. Check the current state before retrying interrupted tools. Do not repeat work that already completed.";

/**
 * The result of an `ask_user_question` call the user dismissed by sending a new message instead of answering.
 * Kilo Code's text, verbatim: vendor/kilo/packages/opencode/src/question/index.ts:30 (MIT).
 */
export const DISMISSED_TEXT = "The user dismissed this question";

/** The tool whose open question a new message dismisses. */
export const QUESTION_TOOL = "ask_user_question";

/** The reason a background job is stopped with when the turn that owned it is stopped. */
export const JOB_STOP_REASON = "the user stopped the agent that started it";

/**
 * Whether a message is a prompt the user sent through the node (`node.send`), as DeepSeek Harness's SDK server
 * marks it. Steered messages, other agents' messages, and the engine's notices have sources of their own.
 * @param {{ source?: { kind?: string } } | undefined} message
 * @returns {boolean}
 */
export function isUserPrompt(message) {
  return message?.source?.kind === "user";
}

/**
 * What to do with a message that reached an agent's inbox.
 * @param {{ policy: string, message: object, running: boolean }} input  `running`: the agent was working when it came
 * @returns {"join-turn" | "supersede" | "queue"}  join the current turn at its next step; end the current turn at its
 *   next step and run the message after it; or wait for the next turn, as DeepSeek Harness does
 */
export function incomingAction({ policy, message, running }) {
  if (!running || !isUserPrompt(message)) return "queue";
  if (policy === "next-step") return "join-turn";
  if (policy === "supersede") return "supersede";
  return "queue";
}

/**
 * Where a message waits, by its id: the list and its index there, or null when it is not pending.
 * @param {{ "next-turn": readonly { id: string }[], "next-step": readonly { id: string }[] }} inbox
 * @param {string} id
 * @returns {{ list: "next-turn" | "next-step", index: number } | null}
 */
export function locate(inbox, id) {
  for (const list of ["next-turn", "next-step"]) {
    const index = inbox[list].findIndex((message) => String(message.id) === String(id));
    if (index >= 0) return { list, index };
  }
  return null;
}

/**
 * Whether a `turn/end` event closed its turn as interrupted: the runtime died during it, and the session was
 * continued afterwards.
 * @param {{ type: string, data?: { reason?: { kind?: string } } }} event
 * @returns {boolean}
 */
export function lastTurnInterrupted(event) {
  return event?.type === "turn/end" && event.data?.reason?.kind === "interrupted";
}

/**
 * What becomes of an agent's queue after a turn of it was stopped by the user. A dropped queue is cleared by the
 * stop itself (the runtime asks `littlewhaleCancelPolicy`); a kept one must be woken, as the loop does not.
 * @param {{ keepQueue: boolean, pending: number }} input  `pending`: messages waiting for its next turn (steered ones wait for whenever it is next woken)
 * @returns {"clear" | "wake" | "none"}  drop them; take them up, in order, once it is idle; nothing to do
 */
export function queueAfterStop({ keepQueue, pending }) {
  if (!pending) return "none";
  return keepQueue ? "wake" : "clear";
}

/**
 * Whether a turn's end is a stop by the user (`node.stop` or `node.interrupt`), not an error or a disposal.
 * @param {{ kind?: string, reason?: { kind?: string } } | undefined} reason  `turn/end`'s reason
 * @returns {boolean}
 */
export function stoppedByUser(reason) {
  return reason?.kind === "aborted" && reason.reason?.kind === "user";
}

/**
 * The jobs a stop ends: those of the agent still running.
 * @param {{ id: string, status: string }[]} jobs  the agent's jobs, as the job registry lists them
 * @returns {string[]}  their ids
 */
export function jobsToStop(jobs) {
  return jobs.filter((job) => job.status === "running" || job.status === "starting").map((job) => job.id);
}

/** The source DeepSeek Harness's job tools give the notice of a job that ended. */
export const JOB_NOTICE_SOURCE = "tool-jobs";

/**
 * Whether a job's completion notice is held for the user's next message instead of waking the agent: the agent is
 * idle and a stop of the user ended jobs whose notices are still to come. The agent then reads that its jobs were
 * stopped when it next works, without a turn of its own.
 * @param {{ message: { source?: { kind?: string } }, running: boolean, expected: number }} input
 * @returns {boolean}
 */
export function quietsNotice({ message, running, expected }) {
  return !running && expected > 0 && message?.source?.kind === JOB_NOTICE_SOURCE;
}

/**
 * The messages of a resumed agent's first step: the resumption notice first, then what the step brings.
 * @template T
 * @param {T[]} messages
 * @param {T} notice
 * @returns {T[]}
 */
export function withNotice(messages, notice) {
  return [notice, ...messages];
}

/**
 * The text of a message, its text parts joined.
 * @param {{ content?: { type: string, text?: string }[] }} message
 * @returns {string}
 */
export function textOf(message) {
  return (message?.content ?? []).filter((part) => part?.type === "text").map((part) => part.text ?? "").join("");
}

/**
 * An agent's queue as the `queue` command lists it: every pending message, next-step ones first, as the next
 * step takes them up.
 * @param {{ "next-turn": readonly object[], "next-step": readonly object[] }} inbox
 * @returns {{ id: string, list: "next-step" | "next-turn", text: string, source: string | null }[]}
 */
export function queueOf(inbox) {
  return ["next-step", "next-turn"].flatMap((list) =>
    inbox[list].map((message) => ({ id: String(message.id), list, text: textOf(message), source: message.source?.kind ?? null })),
  );
}
