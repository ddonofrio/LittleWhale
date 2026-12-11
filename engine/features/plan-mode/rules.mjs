// The plan-mode feature's rules, as plain functions and texts: the guidance an agent in plan mode reads, the plan
// file's name, the review question exit_plan_mode asks and how its answer is read, and what `restrict` lets a call
// do. Nothing here touches a session, a file, or the runtime: plugin.mjs and the planning family's exit_plan_mode
// apply them. Texts from DeepSeek Harness (MIT) and Kilo Code (MIT, commit 7c44bcc) keep their source in a comment.
import { isAbsolute, relative, resolve } from "node:path";
import { pathsOfCall } from "../../definition/arguments.mjs";

/** The values of `planModeEnforcement`. */
export const ENFORCEMENTS = ["advice", "restrict"];

/** The values of `planReminder`. */
export const REMINDERS = ["system-section", "every-turn"];

/** The answers the plan review may offer, by the ids `planExitChoices` lists. */
export const EXIT_CHOICES = ["here", "new-session", "refine"];

/** The folder plans are saved in, relative to the environment's folder (Kilo Code's pattern, LittleWhale's path). */
export const PLAN_FOLDER = ".littlewhale/plans";

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/plan-mode";

/**
 * The plan-mode guidance of DeepSeek Harness's base bundle (packages/bundle/base/cordis.patch.yml, the `plan-mode`
 * row's `section`), read as a system prompt section while plan mode is on, under `planReminder: system-section`.
 */
export const DSH_SECTION = [
  "You are in plan mode. Stay in plan mode until the user approves your plan through exit_plan_mode or switches the session mode. Imperative language to implement changes means plan the implementation, not execute it. A user's conversational agreement — including an answer confirming something you asked — approves nothing and does not end plan mode; fold the confirmed decision into the plan and submit it through exit_plan_mode.",
  "Explore first. Use non-mutating reads, searches, static analysis, and checks to ground the plan in the actual repository. Do not edit or write files, change configuration, run formatters or code generation that rewrites tracked files, commit, or otherwise carry out the plan. Prefer existing functions and patterns over new machinery.",
  "The tool catalog stays the same across modes for request-cache stability. These plan-mode rules override any later tool description or guidance that suggests using mutation tools; those tools remain listed to keep the tool catalog unchanged. Do not use todo_write to track this planning phase: it tracks implementation after an approved plan, while the plan itself belongs in exit_plan_mode.",
  "Resolve discoverable facts by inspection. Use ask_user_question only for user-owned choices or material ambiguity that inspection cannot answer. Do not ask the user where code lives or how current behavior works when you can find out.",
  "Make the plan decision-complete: state the goal and success criteria; group implementation changes by subsystem; identify public API, schema, and data-flow changes; cover edge cases, failure modes, tests, acceptance criteria, and explicit assumptions. Keep it concise enough to review but detailed enough that another engineer can implement it without making design decisions.",
  'When ready, call exit_plan_mode with the complete plan markdown, starting with a # title. Make exit_plan_mode the only and final tool call in that assistant response: it presents the plan for approval, and implementation begins only in a later step after approval. Do not paste the final plan as a plain reply or ask "should I proceed?" through prose or ask_user_question. If review rejects it, incorporate the feedback and present again. If the review channel is unavailable or aborted, stay in plan mode and ask the user to switch modes manually; do not proceed with implementation.',
].join("\n\n");

/**
 * The system prompt section while plan mode is on: DeepSeek Harness's introduction (packages/plan/plan-mode/src/
 * index.ts, `plan:policy`), the guidance, and its `plan:status` line.
 * @returns {string}
 */
export function systemSection() {
  return `The following instructions apply only while plan mode is active.\n\n${DSH_SECTION}\n\nPlan mode is active. Follow the plan-mode instructions.`;
}

/**
 * Kilo Code's native plan prompt (packages/opencode/src/kilocode/session/native-plan-prompt.txt), sent at the start
 * of every turn under `planReminder: every-turn`. Its "Plan Files" section is adapted: Kilo Code's agent writes
 * the file and calls `plan_exit` with its path; here exit_plan_mode takes the plan and the engine saves the file.
 */
export const KILO_PLAN_PROMPT = `<system-reminder>
# Native Plan Mode

You are an experienced technical leader who is inquisitive, skeptical, and an excellent planner.

Your job is to gather context, challenge assumptions, resolve design questions, and produce an implementation-ready plan that another agent can execute. You do not implement source-code changes.

## Planning Behavior

- Inspect the codebase and available local context before asking questions that can be answered without the user.
- Interview the user about every important aspect of the plan until you reach shared understanding.
- Walk down each branch of the design tree, resolving dependencies between decisions one by one.
- Ask one question at a time, and include your recommended answer.
- Continue until the important decisions are resolved or explicitly marked out of scope.
- Challenge vague or overloaded terms such as "user", "account", "tenant", "job", "workflow", "session", or "state" until their meaning is precise in this codebase.
- Cross-check user claims against the actual code and available context. If they conflict, call out the contradiction directly.
- Use concrete scenarios and edge cases to test the proposed design.
- Prefer short, actionable plans over long speculative documents.
- Never provide level-of-effort estimates such as hours, days, or weeks.

## Plan Files

- You may create and edit plan Markdown files only.
- When the plan is implementation-ready, call \`exit_plan_mode\` with the complete plan as Markdown, starting with a # title; it is saved to the plan file.
- Do not edit source files or non-plan documentation files.
- Do not run mutating commands.

## Completion Behavior

- Keep planning until the important design decisions are resolved or explicitly marked out of scope.
- If material uncertainty remains, keep the plan open: summarize the current state, identify the most important unresolved decision, and ask exactly one next question with your recommended answer.
- Call \`exit_plan_mode\` only when the goal, constraints, affected boundaries, data flow, failure modes, rollout or migration path, and validation plan are addressed or explicitly out of scope.
- Do not implement source or documentation changes as this agent.

Saved plans should be concise and actionable. Prefer a clear ordered task list over a lengthy design document. Include only the context, decisions, risks, validation steps, and open questions another implementation-capable agent needs to execute safely.
</system-reminder>`;

/**
 * Kilo Code's "Plan File" reminder (packages/opencode/src/kilocode/session/prompt.ts, `insertPlanReminders`), with
 * the plan folder of this environment; sent after KILO_PLAN_PROMPT.
 * @param {string} folder  the plan folder, relative to the environment
 * @param {string | null} file  the plan file already saved this session, relative to the environment
 * @returns {string}
 */
export function planFileReminder(folder, file) {
  const info = file
    ? `The current saved plan file is ${file}. Read it when refining the plan.`
    : `The plan is saved in ${folder} when you call exit_plan_mode.`;
  const body = [
    "## Plan File",
    info,
    "Do not write or edit other files unless the user explicitly asks and your permissions allow it.",
    "When the plan is implementation-ready, call exit_plan_mode. Do not ask the user to choose between finalizing and refining in chat; the review after exit_plan_mode asks whether to implement the plan or keep refining.",
  ].join("\n");
  return `<system-reminder>\n${body}\n</system-reminder>`;
}

/**
 * The text a turn in plan mode starts with under `every-turn`.
 * @param {string} folder
 * @param {string | null} file
 * @returns {string}
 */
export function everyTurnText(folder, file) {
  return `${KILO_PLAN_PROMPT}\n\n${planFileReminder(folder, file)}`;
}

/** Added to the next step after the user turns plan mode on (DeepSeek Harness, plan-mode `narration`). */
export const ENTERED_TEXT = "The user switched this session to plan mode.";

/** Added to the next step after the user turns plan mode off (DeepSeek Harness, plan-mode `narration`). */
export const LEFT_TEXT = "The user switched this session back to the default mode.";

/** exit_plan_mode's result when the user approves implementing here (DeepSeek Harness, exit_plan_mode's render). */
export const APPROVED_TEXT = "Plan approved — plan mode exited; carry out the plan starting with your next step.";

/** The message the next turn starts with after "here" (Kilo Code, plan-followup.ts `ANSWER_CONTINUE`). */
export const IMPLEMENT_TEXT = "Implement the plan above.";

/** The message the next turn starts with after "refine" without words (Kilo Code, `ANSWER_KEEP_REFINING`). */
export const REFINE_TEXT = "Continue refining the plan. Do not implement yet.";

/** exit_plan_mode's result after "refine" or the user's own words. */
export const REFINING_TEXT = "The user wants the plan refined; their message follows. Plan mode remains active.";

/** exit_plan_mode's result when the user dismissed the review (DeepSeek Harness, exit_plan_mode's render). */
export const DISMISSED_TEXT = "The user dismissed the plan review to reply in their own words; plan mode remains active.";

/** exit_plan_mode's failure when nobody can answer the review (DeepSeek Harness, `ToolContextUnavailableError`). */
export const NO_REVIEWER_TEXT = "no user-questions channel is available to review the plan; ask the user to switch the session mode instead";

/** exit_plan_mode's failure outside plan mode (DeepSeek Harness, `PLAN_NOT_ACTIVE`). */
export const NOT_ACTIVE_TEXT = "exit_plan_mode is only available in plan mode";

/** exit_plan_mode's failure for a plan without a leading heading (DeepSeek Harness, `ToolArgsError`). */
export const HEADING_TEXT = "exit_plan_mode requires a non-empty markdown plan starting with a # heading";

/**
 * exit_plan_mode's result after "new-session" (Kilo Code, packages/opencode/src/kilocode/tool/plan.ts).
 * @param {string} file  the plan file, relative to the environment
 * @returns {string}
 */
export function readyText(file) {
  return `Plan is ready at ${file}. Ending planning turn.`;
}

/**
 * Why `restrict` refused a call: the tool and the plan folder.
 * @param {string} tool
 * @param {string} folder  the plan folder, relative to the environment
 * @returns {string}
 */
export function restrictText(tool, folder) {
  return `${tool} was refused: in plan mode this agent may only read, and write plan files in ${folder}. Explore with tools that read, and present the plan with exit_plan_mode.`;
}

/** The review's question (Kilo Code, plan-followup.ts `prompt`). */
export const REVIEW = { id: "plan-review", header: "Implement", question: "Ready to implement?" };

/** Each choice's label and description in the review (Kilo Code, plan-followup.ts). */
export const CHOICE_LABELS = {
  "new-session": { label: "Start new session", description: "Implement in a fresh session with a clean context" },
  here: { label: "Continue here", description: "Implement the plan in this session" },
  refine: { label: "Keep refining", description: "Keep planning without implementing yet" },
};

/**
 * The choices of a `planExitChoices` value, known ids only, each once, in the order given.
 * @param {unknown} list
 * @returns {string[]}
 */
export function choicesOf(list) {
  return [...new Set((Array.isArray(list) ? list : []).filter((id) => EXIT_CHOICES.includes(id)))];
}

/**
 * The review question as DeepSeek Harness's user-questions service takes it: the plan as its detail.
 * @param {string} plan
 * @param {string[]} choices
 * @returns {object}
 */
export function reviewQuestion(plan, choices) {
  return { id: REVIEW.id, header: REVIEW.header, question: REVIEW.question, detail: plan, options: choices.map((id) => ({ ...CHOICE_LABELS[id] })) };
}

/**
 * What the user chose in the review: one of the choices offered, or their own words (`custom`), which refine.
 * @param {{ id: string, selected?: string[], custom?: string }[]} answers
 * @param {string[]} choices
 * @returns {{ choice: string, text: string | null }}
 */
export function readReview(answers, choices) {
  const item = (answers ?? []).find((entry) => entry.id === REVIEW.id) ?? answers?.[0];
  const custom = typeof item?.custom === "string" && item.custom.trim() ? item.custom.trim() : null;
  if (custom) return { choice: "custom", text: custom };
  const label = item?.selected?.[0];
  const choice = choices.find((id) => CHOICE_LABELS[id].label === label);
  if (choice) return { choice, text: null };
  // An answer that names no choice and holds no words keeps planning.
  return { choice: "refine", text: null };
}

/**
 * Whether a plan starts with a `# ` heading (DeepSeek Harness's check).
 * @param {unknown} plan
 * @returns {boolean}
 */
export function hasHeading(plan) {
  return typeof plan === "string" && /^#\s+\S/.test(plan.trim());
}

/**
 * A plan file's name: `<created>-<kebab title>.md`, Kilo Code's pattern, the title from the plan's first heading.
 * @param {number} created  milliseconds since the epoch
 * @param {string} plan
 * @returns {string}
 */
export function planFileName(created, plan) {
  const title = /^#{1,6}\s+(.+?)\s*$/m.exec(plan)?.[1] ?? "plan";
  const slug = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "") || "plan";
  return `${created}-${slug}.md`;
}

/**
 * The message a new session starts from after "new-session": the plan file, then the open todos (Kilo Code,
 * plan-followup.ts `startNew`'s `compose`).
 * @param {string} file  relative to the environment
 * @param {{ content: string, status: string }[]} [todos]
 * @returns {string}
 */
export function handoverText(file, todos = []) {
  const icons = { completed: "[x]", in_progress: "[~]", cancelled: "[-]" };
  const sections = [`Plan file: ${file}\nRead this file first and treat it as the source of truth for implementation.`];
  if (todos.length) sections.push(`## Todo List\n\n${todos.map((todo) => `- ${icons[todo.status] ?? "[ ]"} ${todo.content}`).join("\n")}`);
  return sections.join("\n\n");
}

/** Tools `restrict` always lets through: they present the plan, ask, or track it, and change no file. */
export const PLAN_TOOLS = ["exit_plan_mode", "ask_user_question", "todo_write"];

/**
 * Whether a path, as the tools resolve it, is inside a folder.
 * @param {string} path
 * @param {string} folder  absolute
 * @returns {boolean}
 */
function inside(path, folder) {
  const rel = relative(folder, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * Whether `restrict` lets a call run in plan mode: a tool declared read-only, one of PLAN_TOOLS, or a tool that
 * writes only paths inside the plan folder. Any other call is refused.
 * @param {{ tool: string, args: Record<string, unknown>, declaration: { paths?: unknown[], readOnly?: boolean } | undefined, folder: string, planFolder: string }} input
 * @returns {{ allow: true } | { allow: false, reason: string }}
 */
export function restrictDecision({ tool, args, declaration, folder, planFolder }) {
  if (PLAN_TOOLS.includes(tool) || declaration?.readOnly) return { allow: true };
  const paths = pathsOfCall(declaration, args ?? {});
  const absolute = resolve(folder, planFolder);
  if (paths.length && paths.every((path) => inside(resolve(folder, path), absolute))) return { allow: true };
  return { allow: false, reason: restrictText(tool, planFolder) };
}

/** The system prompt section after plan mode ends (DeepSeek Harness, plan-mode's `plan:status`). */
export const INACTIVE_SECTION = "Plan mode is inactive. The plan-mode instructions no longer apply.";

/**
 * The plan-mode state a session's log folds to: on or off, whether it was ever on, and the plan file it saved.
 * @param {{ active: boolean, entered: boolean, file: string | null }} state
 * @param {{ kind?: string, active?: boolean, file?: string } | null} record  the data of a record of this feature, or null
 * @returns {{ active: boolean, entered: boolean, file: string | null }}
 */
export function foldPlanMode(state, record) {
  if (!record) return state;
  if (record.kind === "mode") return { ...state, active: Boolean(record.active), entered: state.entered || Boolean(record.active) };
  if (record.kind === "file" && typeof record.file === "string") return { ...state, file: record.file };
  return state;
}
