// The question put to an agent about a call of a subagent it launched, when the agents decide their own approvals
// (`approvalsDecidedBy: "agents"`): the instructions, the two tools it answers with, what it reads of the launch and of the call,
// how its answer is read, what the subagent reads when the call does not run, and the line that says what was
// decided. Pure functions and data; parent.mjs sends the question, and plugin.mjs applies the decision.

/** The tool that lets the call run. */
export const ALLOW = "allow_call";

/** The tool that keeps the call from running. */
export const REFUSE = "refuse_call";

/** Characters of what the subagent was asked that the question holds. */
export const BRIEF_CHARS = 12_000;

/** Characters of one argument of the call: enough for a long command; a file's content is known by its ends. */
export const ARGUMENT_CHARS = 3000;

/** Characters of all the arguments together. */
export const ARGUMENTS_CHARS = 9000;

/** Characters of the reason, which may repeat the call. */
export const REASON_CHARS = 1500;

/** Characters of a call, and of a why, in the line of the journal. */
const LINE_CHARS = 200;

/** A text cut in its middle to a number of characters, saying how many are missing: how it ends is seen too. */
export function middleCut(text, chars) {
  if (text.length <= chars) return text;
  const head = Math.ceil(chars * 0.7);
  return `${text.slice(0, head)}\n[… ${text.length - chars} characters not shown …]\n${text.slice(text.length - (chars - head))}`;
}

/** A text on one line, cut at its end. */
const oneLine = (text, chars = LINE_CHARS) => {
  const line = String(text).replace(/\s+/g, " ").trim();
  return line.length > chars ? `${line.slice(0, chars)}…` : line;
};

/**
 * The system prompt of the question. The agent asked is the one that launched the subagent.
 * @param {string} child  the subagent's name
 * @returns {string}
 */
export function systemText(child) {
  return `You launched another agent, ${child}, to do a piece of your work. One of its tool calls needs permission before it runs. You decide, because you know what you asked it for.

- The call serves what you asked for: use ${ALLOW}. Most calls that need permission are ordinary steps of the work.
- The call goes beyond what you asked for, or would damage something the work does not own: use ${REFUSE}, and tell ${child} what to do instead.

Answer with one of the two tools.`;
}

/**
 * The two tools of the question.
 * @param {string} child
 * @returns {{ name: string, description: string, parameters: object }[]}
 */
export function toolsFor(child) {
  const why = (description) => ({ type: "object", properties: { why: { type: "string", description } }, required: ["why"], additionalProperties: false });
  return [
    { name: ALLOW, description: `The call runs now, this once.`, parameters: why("Why the work needs it, in one line.") },
    { name: REFUSE, description: `The call does not run, and ${child} goes on with its work.`, parameters: why(`Why not, and what ${child} can do instead, in one or two lines. It reads only this.`) },
  ];
}

/** The arguments of a call as the question shows them: each under its name, as it was written. */
function argumentsText(args) {
  const text = Object.entries(args ?? {}).map(([name, value]) => `${name}: ${middleCut(typeof value === "string" ? value : JSON.stringify(value), ARGUMENT_CHARS)}`).join("\n");
  return middleCut(text, ARGUMENTS_CHARS) || "(no arguments)";
}

/**
 * What the agent asked reads: what the subagent was asked, the call, and why it needs permission.
 * @param {{ child: string, brief: string, tool: string, args: object | null, reason: string | null }} input
 *   `args`: null when the ask is about no tool call
 * @returns {string}
 */
export function questionText({ child, brief, tool, args, reason }) {
  return [
    `# What ${child} was asked\n\n${brief || "(not known)"}`,
    `# The call it wants to run\n\nTool: ${tool}${args ? `\n${argumentsText(args)}` : ""}`,
    `# Why it needs permission\n\n${middleCut(reason || "A rule of this run asks about it.", REASON_CHARS)}`,
  ].join("\n\n");
}

/** Sent when the answer was not one of the two tools with its `why`, once. */
export const ANSWER_AGAIN = `That did not answer. Call ${ALLOW} or ${REFUSE} once, with why.`;

/**
 * What an answer decides, or null when it decides nothing. With both tools called, the refusal holds.
 * @param {{ name: string, arguments: unknown }[]} calls  the answer's tool calls
 * @returns {{ allowed: boolean, why: string } | null}
 */
export function decisionOf(calls) {
  const read = calls.flatMap(({ name, arguments: given }) => {
    let args = given;
    try {
      if (typeof given === "string") args = JSON.parse(given);
    } catch {
      return [];
    }
    const why = typeof args?.why === "string" ? args.why.trim() : "";
    // A refusal tells the subagent how to go on; a permission needs no word.
    return name === ALLOW || (name === REFUSE && why) ? [{ allowed: name === ALLOW, why }] : [];
  });
  return read.find((decision) => !decision.allowed) ?? read[0] ?? null;
}

/** Sent to a subagent whose call the agent that launched it refused. */
export function refusedText(why) {
  return `This tool call was not run: the agent that launched you refused it. It says: ${why}`;
}

/** Sent to a subagent whose call needed permission when the agent that launched it could not be asked, or gave no answer. */
export const UNREACHED_TEXT = "This tool call was not run: it needs the permission of the agent that launched you, which could not be reached. Do it another way, or go on with what you have and say in your answer what is missing.";

/**
 * The line of the journal and of the trace about one decision.
 * @param {{ asker: string, tool: string, args: object | null, by: string | null, outcome: "allowed" | "refused" | "unreached", why: string }} input
 *   `by`: who decided; null for the lead's own call
 * @returns {string}
 */
export function decisionLine({ asker, tool, args, by, outcome, why }) {
  const values = Object.values(args ?? {}).map((value) => (typeof value === "string" ? value : JSON.stringify(value)));
  const call = `${tool}${values.length ? ` (${oneLine(values.join(", "))})` : ""}`;
  if (by === null) return `${asker} ran a call that needs approval, allowed at once: ${call}.`;
  if (outcome === "unreached") return `A call of ${asker} that needs approval was refused, since ${by}, who launched it, could not be reached: ${call}. ${oneLine(why)}`;
  return `${by} ${outcome} a call of ${asker} that needs approval: ${call}.${why ? ` Why: ${oneLine(why)}` : ""}`;
}
