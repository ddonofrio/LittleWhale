// The two things this feature asks of DeepSeek Harness's job registry that its interface does not offer: that a job
// belong to the run instead of to one agent, and that an agent read a job of the run from its start. In that registry
// (`dsh-jobs-local`) a job without an owner is one any agent reads and stops, that no agent's end cancels, and that
// ends with the runtime; but the shell tool names the calling agent as the owner of each command, and an owner cannot
// be changed. So these write the two fields of the registry's own record. They decide nothing about when.

/** The registry's record of a job; a registry that keeps them otherwise is an error, not a silent loss of the command. */
function recordOf(jobs, id) {
  const record = jobs.store?.get?.(id);
  if (!record || !("owner" in record) || !("modelCursor" in record)) throw new Error(`the job registry keeps no record of ${id} that this feature knows`);
  return record;
}

/**
 * Give a job to the run: every agent may read and stop it, and it outlives the agent that started it.
 * @param {object} jobs  the job registry (`ctx.jobs`)
 * @param {string} id
 */
export function giveToRun(jobs, id) {
  recordOf(jobs, id).owner = undefined;
}

/**
 * Have the next read of a job start at the oldest output kept, for an agent that has read none of it.
 * @param {object} jobs
 * @param {string} id
 */
export function fromTheStart(jobs, id) {
  recordOf(jobs, id).modelCursor = 0;
}
