/** Profile entry id used by the Timeline settings form. */
export const TIMELINE_CONFIG_ID = 'timeline-experimental'
/** Reports and the sidebar never operate below minute resolution. */
export const MINUTE_MS = 60000
/** Maximum number of characters in one editable prompt. */
export const PROMPT_LIMIT = 32768
/** The settings defaults are also used while the client loads its configuration. */
export const defaultReportCadence = { intervalMs: 15 * MINUTE_MS, rollupFactors: [4, 4] } as const
/** Display window in milliseconds. Session logs retain their original records. */
export const HISTORY_MS = 7 * 24 * 60 * MINUTE_MS
/** Maximum active discussions in one Session. */
export const MAX_ANNOTATIONS = 512
/** Text that Timeline writes without the model. */
export const fixedText = {
  noActivity: 'No activity.',
  priority: 'Timeline priority changed',
} as const
/** Supported counts of displayed decimal places. */
export const progressPrecisions = [0, 1, 2, 3] as const
/** Number of displayed decimal places. */
export type ProgressPrecision = (typeof progressPrecisions)[number]

/**
 * English applies only to saved task-tree content, not the agent's other work.
 * @returns the language rule for task content only.
 */
export function taskLanguageInstruction(): string {
  return "For Timeline task-tree content only, write titles, descriptions, progress notes, results, and discussion replies in English. Follow the user's language instructions for all other work and conversation."
}

/**
 * Fixed policy used only in independent report queries.
 * @returns the language rule for report content.
 */
export function languageInstruction(): string {
  return 'All titles, descriptions, user-facing texts must be written in English.'
}

/**
 * Round a timestamp down to a whole minute.
 * @param time - wall clock timestamp in milliseconds.
 * @returns the start time of the enclosing minute.
 */
export function minuteAt(time: number): number {
  return Math.floor(time / MINUTE_MS) * MINUTE_MS
}
