// The session-store feature: where a node's sessions are kept and what is done with them. DeepSeek Harness keeps
// every agent's session as an append-only log in the engine's home, and a node continues one with
// `engine.open({ session })`; this feature adds how long a session is kept (`retentionDays`, swept when a node of the
// folder opens), whether agents' session tools may search past sessions' text (`sessionSearch`, read by the sessions
// tool family), and whether another tool's transcript may be imported as a session (`transcriptImport`). Listing,
// reading, removing, sweeping, and importing are the engine's (host/sessions.mjs, docs/api.md); the rules are
// rules.mjs and transcript.mjs; plugin.mjs writes an imported session in the runtime.

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The longest retention a definition may ask for, in days: ten years. */
export const MAX_RETENTION_DAYS = 3650;

export default {
  id: "session-store",
  title: "Session store",
  summary: "How long sessions are kept, whether agents may search past ones, and importing another tool's transcript.",
  options: [
    {
      id: "retentionDays",
      kind: "number",
      label: "Keep sessions for",
      help: "Days a session is kept after its last activity. When a node opens, the sessions of its folder that have been idle longer are deleted, with their subagents' sessions; a session open in this engine, and every session of its tree, is kept. No limit keeps every session until it is removed.",
      min: 1,
      max: MAX_RETENTION_DAYS,
      unlimited: true,
      presets: { littlewhale: null, deepseek: null, kilo: null, unsloth: null },
      from: { deepseek: "none: nothing deletes session files", kilo: "retention.enabled and retention.maxAgeDays (off; 30 days when on)", unsloth: "none" },
    },
    {
      id: "sessionSearch",
      kind: "toggle",
      label: "Agents may search past sessions",
      help: "Whether an agent's session tools (session_search and session_event_search) search the text of earlier sessions of this folder. Off, those two answer that search is off; listing, reading, and tracing sessions still work.",
      presets: { littlewhale: false, deepseek: false, kilo: false, unsloth: false },
      from: { deepseek: "session-query-sqlite openAt (never in shipped profiles)", kilo: "none", unsloth: "none (the context group's archive search)" },
    },
    {
      id: "transcriptImport",
      kind: "toggle",
      label: "Import transcripts",
      help: "Whether engine.importSession turns a Claude Code or Codex transcript (JSONL) into a session of this harness that a node can continue.",
      presets: { littlewhale: false, deepseek: false, kilo: true, unsloth: false },
      from: { deepseek: "none", kilo: "/resume-claude and /resume-codex (session-resume)", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "resume-after-kill", text: "A node whose runtime is killed after a tool result is continued with every committed event of its log, in order.", on: "scripted" },
    { id: "owned-elsewhere", text: "A session another node holds open cannot be continued: the open fails with SESSION_UNAVAILABLE.", on: "scripted" },
    { id: "retention-sweep", text: "With retentionDays 30, opening a node deletes the folder's sessions idle for more than 30 days, and no other.", on: "scripted" },
    { id: "import-claude", text: "Importing a Claude Code transcript makes a session whose messages are the transcript's user, assistant, and tool turns.", on: "scripted" },
    { id: "search-same-folder", text: "With sessionSearch on, session_search finds a word from an earlier session of the same folder, and none of another folder.", on: "scripted" },
    { id: "list-and-read", text: "engine.sessions lists a folder's sessions with their title, parent, and cost, and engine.session reads one's log.", on: "scripted" },
    { id: "remove-tree", text: "engine.removeSession deletes a session with its subagents' sessions, and refuses one open in the engine.", on: "scripted" },
    { id: "resume-keeps-launches", text: "A continued session keeps its subagents: a task_id given before finds the same subagent, and the swarm's launches in all count those made before.", on: "scripted" },
    { id: "fork-carries-conversation", text: "A node opened with { session, fork: true } runs a new session whose first request carries the saved session's conversation.", on: "scripted" },
    { id: "fork-leaves-source", text: "The saved session's stored log is byte for byte unchanged after a branch of it has run turns.", on: "scripted" },
    { id: "forks-independent", text: "Two branches of one saved session do not see each other's turns.", on: "scripted" },
    { id: "fork-held-elsewhere", text: "A session another node holds open can be branched; the branch carries its completed turns, and the node that holds it goes on without seeing the branch.", on: "scripted" },
    { id: "fork-other-folder", text: "A session saved for one environment folder can be branched and continued for another; the branch is kept under the other folder.", on: "scripted" },
    { id: "fork-missing", text: "Branching a session that does not exist fails with SESSION_UNAVAILABLE.", on: "scripted" },
    { id: "fork-needs-session", text: "fork without session, a fork that is not a boolean, or a session id longer than 200 characters is refused with INVALID_REQUEST.", on: "scripted" },
    { id: "fork-no-completed-turn", text: "Branching a session whose only turn has not ended fails with SESSION_UNAVAILABLE.", on: "scripted" },
    { id: "fork-turn-under-way", text: "A branch of a session whose node is in a turn carries the completed turns and leaves the turn under way out.", on: "scripted" },
    { id: "fork-own-cost", text: "engine.sessions counts a branch's own turns and cost only, not those it inherited, and the saved session keeps its own.", on: "scripted" },
    { id: "fork-origin-kept", text: "A branch's stored session names the session it was branched from (forkedFrom in engine.sessions and engine.session), after its node has closed.", on: "scripted" },
    { id: "fork-no-subagents", text: "A branch does not take the saved session's subagents: a task_id of the saved conversation is refused as unknown, the saved subagent's log is unchanged, and the saved conversation's launches count against the swarm's limit in all.", on: "scripted" },
  ],
  /**
   * The import plugin when transcripts may be imported; the other options are read by the host and the sessions
   * tool family.
   * @param {{ options: { transcriptImport: boolean } }} input
   */
  compile({ options }) {
    return options.transcriptImport ? { root: [{ id: "littlewhale-session-store", name: PLUGIN, config: {} }] } : {};
  },
};
