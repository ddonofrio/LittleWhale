// The deep-research-mode feature: an agent hands a research question to a research run, which plans, has its plan
// approved, searches and reads in steps within its budgets, and writes a report whose citations are checked. It
// mounts nothing itself: the research family reads its options at compile time (rules.mjs) and runs it, searching
// where the web-search feature says. The run's texts and rules are this folder's other modules.
export default {
  id: "deep-research-mode",
  title: "Deep research",
  summary: "A research run that plans, searches and reads in steps, and writes a cited report.",
  options: [
    {
      id: "deepResearch",
      kind: "toggle",
      perAgent: true,
      label: "Deep research",
      help: "Offer deep_research to the agents that list it: the agent hands a research question to a run, which reports separately. Off, the tool is not offered and a note says so.",
      presets: { littlewhale: false, deepseek: false, kilo: false, unsloth: true },
      from: { unsloth: "Deep Research armed in the composer" },
    },
    {
      id: "researchMaxSteps",
      kind: "number",
      min: 1,
      max: 30,
      label: "Research steps",
      help: "The most plan steps, and the most searches and page reads, one research run makes.",
      presets: { littlewhale: 8, deepseek: 12, kilo: 12, unsloth: 12 },
      from: { unsloth: "budgets.maxSteps" },
      when: { option: "deepResearch", is: [true] },
    },
    {
      id: "researchMaxSources",
      kind: "number",
      min: 1,
      max: 100,
      label: "Research sources",
      help: "The most sources one research run gathers and may cite.",
      presets: { littlewhale: 20, deepseek: 40, kilo: 40, unsloth: 40 },
      from: { unsloth: "budgets.maxSources" },
      when: { option: "deepResearch", is: [true] },
    },
    {
      id: "researchPlanApproval",
      kind: "toggle",
      label: "Approve the plan",
      help: "Ask the user to approve, edit, or cancel a run's plan before it searches. It needs a client that answers questions; without one deep_research is not offered. Off, a run goes ahead unattended.",
      presets: { littlewhale: true, deepseek: true, kilo: true, unsloth: true },
      from: { unsloth: "plan card, POST /approve" },
      when: { option: "deepResearch", is: [true] },
    },
    {
      id: "researchReportMaxTokens",
      kind: "number",
      min: 1024,
      max: 65_536,
      label: "Report length",
      help: "The most tokens the report may take. Small models write worse past a few thousand.",
      presets: { littlewhale: 8192, deepseek: 16_384, kilo: 16_384, unsloth: 16_384 },
      from: { unsloth: "_SYNTHESIS_MAX_TOKENS" },
      when: { option: "deepResearch", is: [true] },
    },
  ],
  behaviors: [
    { id: "handoff-marker", text: "deep_research returns exactly Deep Research has started on that question. …; the agent's turn ends; a research run starts with the brief as its question.", on: "scripted" },
    { id: "plan-json-mode", text: "The planner request asks for a JSON object and the plan keeps at most researchMaxSteps steps; steps past it are dropped.", on: "scripted" },
    { id: "approval-before-search", text: "With plan approval on, no search is made before the user approves the plan.", on: "scripted" },
    { id: "plan-edit", text: "An answer written in place of a choice is the user's own plan, one step per line, and the run searches its queries.", on: "scripted" },
    { id: "no-question-client", text: "With plan approval on and a client that does not answer questions, deep_research is not offered and a note says why.", on: "scripted" },
    { id: "duplicate-falls-back", text: "A decision that repeats an earlier query falls back to the next plan step not yet searched.", on: "scripted" },
    { id: "query-redacted", text: "A query holding an email address is sent with the address removed.", on: "scripted" },
    { id: "citations-checked", text: "A report's link to an address the run did not gather keeps only its text; a model-written Sources section is cut; the run appends the gathered sources.", on: "scripted" },
    { id: "length-recovery", text: "A report cut by the token limit is written again once; a report still cut is stored under an Incomplete report. notice.", on: "scripted" },
    { id: "cancelled", text: "A run whose plan the user dismisses, or whose agent is stopped, stores Research cancelled.", on: "scripted" },
    { id: "resume", text: "A run's steps and sources are in the session log; a node that continues the session continues the run after its last recorded step.", on: "scripted" },
    { id: "report-delivered", text: "The finished report reaches the client as a research event and the agent reads it at its next turn.", on: "scripted" },
    { id: "live-research", text: "A small live model hands a question to deep_research, and the run plans, searches fixture pages, and reports with a gathered source.", on: "live" },
  ],
  /** The research family mounts the feature's work; the feature itself mounts nothing. */
  compile() {
    return {};
  },
};
