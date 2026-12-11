// The agent-messaging feature: agents of a node reach each other by instance name (lead, coder-1) to send a
// message, list the instances, wait for an answer, and stop a subagent's turn when their swarm lets them. Whether
// a swarm allows messaging and stopping others are fields of the swarm (definition/README.md); this feature's
// option is the harness's. The rules are rules.mjs; plugin.mjs applies them; the agents tool family offers the
// tools. A user's message to any agent goes through the engine's API (runtime/live.mjs).

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "agent-messaging",
  title: "Messages between agents",
  summary: "How agents of a run message each other, wait for each other, and stop each other, and what a parent learns when the user messages its subagent.",
  options: [
    {
      id: "notifyParentOfUserSteer",
      kind: "toggle",
      label: "Tell a parent when the user messages its subagent",
      help: "When the user sends a message to a subagent, its parent also receives a notice naming the subagent and quoting the message, so it does not act on stale assumptions.",
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: false },
      from: { deepseek: "none", kilo: "subagent_steer notice to the parent", unsloth: "no subagents" },
    },
  ],
  behaviors: [
    { id: "message-running", text: "A message to a working agent appears in its next request, at a step boundary.", on: "scripted" },
    { id: "message-idle", text: "A message to an idle agent starts a turn whose first user message carries it.", on: "scripted" },
    { id: "message-other-swarm", text: "An agent messages a root agent of another swarm by name.", on: "scripted" },
    { id: "unknown-name", text: "A message to an unknown name is refused with a text telling the model to call list_agents.", on: "scripted" },
    { id: "list-all", text: "list_agents lists every instance of the node, running or finished, with its status.", on: "scripted" },
    { id: "stop-own-child", text: "An agent stops its own subagent's turn.", on: "scripted" },
    { id: "stop-others-refused", text: "Without stopOthers, stopping another agent's subagent is refused; with it, allowed; a root agent is never stopped.", on: "scripted" },
    { id: "user-message-child", text: "The user's message to a subagent reaches only that subagent.", on: "scripted" },
    { id: "user-stop-keeps-inbox", text: "The user's stop of a subagent stops only it and keeps the messages queued for it.", on: "scripted" },
    { id: "messaging-off", text: "With messaging off, send_message is not offered, and wait_agent only when subagents are allowed.", on: "scripted" },
  ],
  /**
   * The root row of the messaging service.
   * @param {{ options: { notifyParentOfUserSteer: boolean } }} input
   */
  compile({ options }) {
    return { root: [{ id: "littlewhale-messaging", name: PLUGIN, config: { notifyParentOfUserSteer: options.notifyParentOfUserSteer } }] };
  },
};
