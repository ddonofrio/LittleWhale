// A research run as its session log records it, as plain functions: each record the run writes
// (`plugin:littlewhale/deep-research-mode`) folded into the runs of one session, so a node that continues the
// session finds an unfinished run and where it stopped. The research family's plugin writes the records and folds
// them in a session projection; nothing here touches a session.

/** The type of the feature's records in a session log. */
export const RECORD = "plugin:littlewhale/deep-research-mode";

/**
 * One run, as its records leave it.
 * @typedef {object} RunState
 * @property {string} id
 * @property {string} question
 * @property {string} context  the conversation as JSON
 * @property {string} currentDate  the date sentence
 * @property {string} instructions  the agent's own prompt
 * @property {{ title: string, steps: { title: string, query: string }[] } | null} plan
 * @property {boolean} approved
 * @property {StepState[]} steps
 * @property {{ status: string, text: string } | null} finished
 */

/**
 * One step of a run.
 * @typedef {object} StepState
 * @property {number} position
 * @property {"search" | "fetch"} action
 * @property {string} title
 * @property {string} input  the query or the address
 * @property {"completed" | "failed"} status
 * @property {{ url: string, title: string, snippet?: string }[]} sources  the sources this step added
 * @property {string} note  the step's evidence, as later calls read it
 * @property {object} [researchState]
 * @property {string} [error]
 */

/** The runs of a session before any record. */
export const EMPTY = Object.freeze({ runs: [] });

/**
 * The runs after one record's data.
 * @param {{ runs: RunState[] }} state
 * @param {{ kind: string, run: string } & Record<string, any>} data
 * @returns {{ runs: RunState[] }}
 */
export function foldRecord(state, data) {
  if (!data || typeof data !== "object" || typeof data.run !== "string") return state;
  if (data.kind === "started") {
    const run = { id: data.run, question: String(data.question ?? ""), context: String(data.context ?? "[]"), currentDate: String(data.currentDate ?? ""), instructions: String(data.instructions ?? ""), plan: null, approved: false, steps: [], finished: null };
    return { runs: [...state.runs.filter((item) => item.id !== data.run), run] };
  }
  const index = state.runs.findIndex((item) => item.id === data.run);
  if (index === -1) return state;
  const run = { ...state.runs[index] };
  if (data.kind === "planned") run.plan = data.plan ?? null;
  else if (data.kind === "approved") {
    run.plan = data.plan ?? run.plan;
    run.approved = true;
  } else if (data.kind === "step") {
    const step = { position: data.position, action: data.action, title: data.title, input: data.input, status: data.status, sources: data.sources ?? [], note: data.note ?? "", ...(data.researchState ? { researchState: data.researchState } : {}), ...(data.error ? { error: data.error } : {}) };
    run.steps = [...run.steps.filter((item) => item.position !== data.position), step].sort((a, b) => a.position - b.position);
  } else if (data.kind === "finished") run.finished = { status: data.status, text: data.text };
  else return state;
  const runs = [...state.runs];
  runs[index] = run;
  return { runs };
}

/**
 * The session's run that has not finished, the newest, or null.
 * @param {{ runs: RunState[] }} state
 * @returns {RunState | null}
 */
export function unfinishedRun(state) {
  return [...(state?.runs ?? [])].reverse().find((run) => !run.finished) ?? null;
}
