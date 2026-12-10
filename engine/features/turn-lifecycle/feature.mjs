// The turn-lifecycle feature: how a turn runs, ends, is stopped, and takes new input. A turn runs as DeepSeek
// Harness's agent loop runs it; the options decide what becomes of a message the user sends while the agent works,
// what a stop does to the agent's queue and background jobs, whether a new message dismisses an open question, and
// whether a resumed interrupted task is told so. The rules are rule.mjs; plugin.mjs applies them in the runtime.

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "turn-lifecycle",
  title: "Turns",
  summary: "How a turn ends, what a message sent during a turn does, and what stopping and resuming an agent keep.",
  options: [
    {
      id: "incomingMessages",
      kind: "select",
      label: "Messages sent while the agent works",
      help: "What a message you send while the agent is working does: join the current turn at its next step, wait until the turn ends, or end the turn once its running tool calls finish and run instead.",
      choices: [
        { id: "next-step", label: "Join the turn", help: "The agent reads the message at its next step, in the same turn." },
        { id: "next-turn", label: "Wait for the next turn", help: "The message waits in a queue and starts its own turn when the current one ends." },
        { id: "supersede", label: "Replace the turn", help: "The current turn ends once its tool calls finish, without another model request, and the message starts the next turn." },
      ],
      presets: { littlewhale: "next-step", deepseek: "next-turn", kilo: "supersede", unsloth: "next-turn" },
      from: {
        deepseek: "SDK session/prompt: a followup, the next turn",
        kilo: "a newer prompt supersedes the turn at the next step boundary",
        unsloth: "one generation per request; a new message is a new request",
      },
    },
    {
      id: "resumeNotice",
      kind: "toggle",
      label: "Tell a resumed agent it was interrupted",
      help: "When a session whose last turn was interrupted is continued, its first step starts with a note asking the agent to check what already happened and not repeat finished work.",
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: false },
      from: { deepseek: "none", kilo: "[TASK RESUMPTION] message on a resumed run", unsloth: "none" },
    },
    {
      id: "promptDismissesQuestion",
      kind: "toggle",
      label: "A new message dismisses an open question",
      help: "When you send a message while the agent waits for your answer to its question, the question is dismissed and the agent is told so.",
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: false },
      from: { deepseek: "none: the question stays open", kilo: "a newer prompt dismisses the session's questions", unsloth: "none" },
    },
    {
      id: "cancelKeepsQueue",
      kind: "toggle",
      label: "Stopping keeps queued messages",
      help: "When you stop an agent, the messages waiting for it stay and run afterwards, in order. Off, stopping drops them. Interrupting the whole node always drops them.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: false },
      from: { deepseek: "agent.cancel clears the inbox unless keepInbox", kilo: "abort clears the queue", unsloth: "none: no queue" },
    },
    {
      id: "cancelStopsJobs",
      kind: "toggle",
      label: "Stopping ends background jobs",
      help: "When you stop an agent, the background commands it started are stopped too. Off, they keep running.",
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: true },
      from: { deepseek: "jobs outlive a cancelled turn", kilo: "cancel also cancels background jobs", unsloth: "the running tool gets the cancel" },
    },
  ],
  behaviors: [
    { id: "natural-end", text: "A step whose answer has no tool call ends the turn as completed.", on: "scripted" },
    { id: "empty-tool-calls-end", text: "An answer that finishes for tool calls but holds none ends the turn as completed, with no further request.", on: "scripted" },
    { id: "calls-with-stop-run", text: "The tool calls of an answer that finishes with stop are run, and another request follows.", on: "scripted" },
    { id: "stop-during-tool", text: "Stopping a turn during a tool call gives the call an error result, ends the turn as stopped, and the next request pairs every call with its result.", on: "scripted" },
    { id: "stop-during-stream", text: "Stopping a turn while the model writes keeps the partial answer, marked interrupted, and reports no error.", on: "scripted" },
    { id: "steer-next-request", text: "A message steered to a working agent is in the next request of the same turn.", on: "scripted" },
    { id: "steer-at-final-answer", text: "A message steered while the model writes its final answer adds a step to the same turn.", on: "scripted" },
    { id: "answer-per-turn", text: "Each message sent is answered by the turn that took it up; a later turn's answer is not given to an earlier message.", on: "scripted" },
    { id: "queue-commands", text: "A queued message can be listed, taken out of the queue so that it never runs, or promoted into the current turn.", on: "scripted" },
    { id: "early-stop", text: "A stop sent before the runtime received the message ends that message's turn before the model is called.", on: "scripted" },
    { id: "stop-one-agent", text: "Stopping one subagent leaves its caller working.", on: "scripted" },
    { id: "interrupt-keeps-runtime", text: "Interrupting the node stops every agent and keeps the runtime: the next message runs without a resume.", on: "scripted" },
    { id: "resume-after-crash", text: "A session whose runtime died during a tool call continues with that turn closed as interrupted, the call answered, and the next request marked as a resume.", on: "scripted" },
  ],
  /**
   * The root row that applies the rules, with the options.
   * @param {{ options: object }} input
   */
  compile({ options }) {
    return { root: [{ id: "littlewhale-turn-lifecycle", name: PLUGIN, config: { options: { ...options } } }] };
  },
};
