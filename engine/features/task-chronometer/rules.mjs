// The task-chronometer feature's rules: when an agent is told how long it has been on its current task, and the
// sentence. Plain functions of values; they read no clock and know no agent.

const MINUTE = 60_000;

/**
 * Whether an agent is told now, and what is kept of having told it. Each task counts from its own start, and each
 * interval that passed is told once, however many passed since the last call.
 * @param {{ task: { id: number, startedAt: number }, now: number, minutes: number, told: { task: string, intervals: number } | null }} input
 *   `minutes`: the interval; `told`: what this function gave before for the agent
 * @returns {{ minutes: number | null, told: { task: string, intervals: number } }}  `minutes`: the whole minutes to
 *   tell, null when it is not time
 */
export function chronometer({ task, now, minutes, told }) {
  const key = `${task.id}@${task.startedAt}`;
  const elapsed = Math.max(0, now - task.startedAt);
  const intervals = Math.floor(elapsed / (minutes * MINUTE));
  const before = told?.task === key ? told.intervals : 0;
  return { minutes: intervals > before ? Math.floor(elapsed / MINUTE) : null, told: { task: key, intervals: Math.max(intervals, before) } };
}

/** Told to an agent after a tool call, at each interval of its current task. It asks for nothing. */
export const elapsedText = (minutes) => `You have been working on your current task for ${minutes} minute${minutes === 1 ? "" : "s"}.`;
