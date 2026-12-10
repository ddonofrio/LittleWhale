// The user-questions feature: whether an agent may ask the user questions and wait for the answers, how long it
// waits, and what a dismissal does to its turn. The tool is the ask-user family's `ask_user_question`, whose plugin
// applies these options with the rules in rules.mjs; this feature mounts nothing of its own. Only a root agent
// may ask, and only when the node's client answers questions (DeepSeek Harness's user-questions service).

export default {
  id: "user-questions",
  title: "Questions to the user",
  summary: "Whether an agent may stop to ask the user questions, how long it waits for the answers, and what happens when the user dismisses them.",
  options: [
    {
      id: "askUser",
      kind: "toggle",
      perAgent: true,
      label: "May ask the user",
      help: "Whether an agent given ask_user_question is offered it. Off, the tool is left out and a note says why. A run whose client cannot answer questions never offers it.",
      presets: { littlewhale: true, deepseek: true, kilo: true, unsloth: false },
      from: { deepseek: "tool-ask-user (sdk-app and web-app presets)", kilo: "question tool, offered in its interactive clients", unsloth: "none: scheduled runs are told not to ask" },
    },
    {
      id: "askUserTimeoutSeconds",
      kind: "number",
      min: 10,
      max: 86_400,
      unlimited: true,
      advanced: true,
      label: "Wait for an answer (seconds)",
      help: "How long an agent waits for the user's answers before it continues without them and the question is withdrawn. No limit waits until the user answers or dismisses it.",
      presets: { littlewhale: null, deepseek: null, kilo: null, unsloth: null },
      from: { deepseek: "tool-ask-user legacy mode waits without a limit (timed mode: timeout, 120 s)", kilo: "question blocks until answered", unsloth: "none" },
    },
    {
      id: "dismissEndsTurn",
      kind: "toggle",
      label: "Dismissing ends the turn",
      help: "When the user dismisses the questions, the agent's turn ends after it reads that they were dismissed. Off, the agent continues, choosing a default.",
      presets: { littlewhale: false, deepseek: false, kilo: true, unsloth: false },
      from: { deepseek: "a dismissed question is a cancelled result; the turn continues", kilo: "a dismissed question stops the turn", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "answer-reaches-model", text: "A root agent's question reaches the client as one interaction while the agent waits, and the answer becomes the tool result in Kilo Code's words.", on: "scripted" },
    { id: "subagent-refused", text: "A subagent's question is refused with DeepSeek Harness's DELEGATED_CALLER, and no interaction reaches the client.", on: "scripted" },
    { id: "no-answerer", text: "A question nobody can answer fails with a sentence telling the model to continue without asking.", on: "scripted" },
    { id: "timeout", text: "Past the time-out, the tool result says no answer came, and the client's interaction is closed as cancelled.", on: "scripted" },
    { id: "dismiss-ends-turn", text: "With dismissEndsTurn on, a dismissed question ends the turn after its tool result.", on: "scripted" },
    { id: "dismiss-continues", text: "With dismissEndsTurn off, the model reads that the user dismissed the question and continues.", on: "scripted" },
    { id: "unattended-absent", text: "In a run whose client cannot answer questions, the tool is absent from the request.", on: "scripted" },
  ],
  /** The options are read by the ask-user family's compile; the feature mounts nothing. */
  compile() {
    return {};
  },
};
