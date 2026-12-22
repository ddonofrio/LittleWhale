// The approval-flow feature: what happens when a rule asks about a tool call. It chooses who decides, the user or the
// agents themselves (parent.mjs, parent-question.mjs), and, when the user does, what the user may answer, how long an
// "always" lasts, how long an approval waits before it expires, what happens when no client can answer, whether a
// rejection ends the turn or rejects the other pending approvals, and whether subagents may ask.
// The decisions are rules.mjs; plugin.mjs applies them; store.mjs keeps what "always" saved; the host shows and
// times the interaction (host/approvals.mjs).
import { dirname } from "node:path";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { declaredModels } from "../output-token-cap/feature.mjs";
import { CHOICES, SCOPES } from "./rules.mjs";
import { approvalFiles } from "./store.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** What matters only when the user is asked. */
const WHEN_USER = { option: "approvalsDecidedBy", is: ["user"] };

export default {
  id: "approval-flow",
  title: "Approvals",
  summary: "Who decides a tool call that needs approval, and how the user is asked: the answers offered, how long an approval lasts and waits, and what happens when nobody can answer.",
  options: [
    {
      id: "approvalsDecidedBy",
      kind: "select",
      label: "Who approves",
      help: "Who decides a tool call that a rule asks about, whichever rule it is. What a rule refuses stays refused.",
      choices: [
        { id: "user", label: "The user", help: "The call waits for your answer, as the options below say." },
        { id: "agents", label: "The agents themselves", help: "You are never asked, for work with nobody there: the agent that launched a subagent allows or refuses its call, with one request to its model, and a lead agent's own call runs at once. Each decision is told in the journal. Risky without an OS sandbox: a lead does what it would have asked about." },
      ],
      presets: { littlewhale: "user", deepseek: "user", kilo: "user", unsloth: "user" },
      from: {},
    },
    {
      id: "approvalChoices",
      kind: "list",
      when: WHEN_USER,
      maxItems: CHOICES.length,
      maxLength: 32,
      label: "Answers offered",
      help: `What the user may answer an approval with: ${CHOICES.join(", ")}. "always" saves the approval (offered only when the call has something to save); "reject-with-feedback" lets a rejection say why, and the model reads it; "allow-rest-full" allows every call until the agent's turn ends. A rejection is always possible.`,
      presets: {
        littlewhale: ["once", "always", "reject", "reject-with-feedback"],
        deepseek: ["once", "reject"],
        kilo: ["once", "always", "reject", "reject-with-feedback"],
        unsloth: ["once", "reject", "allow-rest-full"],
      },
      from: { deepseek: "approval outcomes allowed-once, rejected", kilo: "permission reply once, always, reject (with message)", unsloth: "approve, deny, allow the rest with full access" },
    },
    {
      id: "alwaysScope",
      kind: "select",
      when: WHEN_USER,
      label: "How long \"always\" lasts",
      help: "Where an approval answered \"always\" is kept. An answer may name a shorter or longer time itself.",
      choices: [
        { id: "once", label: "Once", help: "\"Always\" allows this call only, like once." },
        { id: "turn", label: "This turn", help: "Until the agent's turn ends." },
        { id: "environment", label: "This folder", help: "For every run in this environment folder, kept in the engine's home." },
        { id: "engine", label: "Everywhere", help: "For every run of this engine, in any folder. Risky: an approval given for one task applies to all later ones." },
      ],
      presets: { littlewhale: "environment", deepseek: "once", kilo: "engine", unsloth: "once" },
      from: { deepseek: "no always: grants are once", kilo: "always, saved to the global config", unsloth: "no always" },
    },
    {
      id: "approvalParkSeconds",
      kind: "number",
      when: WHEN_USER,
      min: 10,
      max: 3600,
      unlimited: true,
      label: "Approval waits (seconds)",
      help: "How long an approval waits for an answer before the call is refused and the model is told nobody answered in time. No limit waits until the node closes.",
      presets: { littlewhale: 300, deepseek: null, kilo: null, unsloth: 3600 },
      from: { deepseek: "waits on the client without limit", kilo: "waits without limit", unsloth: "_DECISION_TIMEOUT = 3600 with a client attached (300 parked without one)" },
    },
    {
      id: "noAnswererBehavior",
      kind: "select",
      when: WHEN_USER,
      label: "With nobody to answer",
      help: "What happens to a call that needs approval when the node's client does not answer approvals.",
      choices: [
        { id: "reject", label: "Refuse", help: "The call does not run; the model is told nobody can approve it." },
        { id: "run-ungated", label: "Run it", help: "The call runs as if approved. Risky: an unattended run does what it would have asked about." },
      ],
      presets: { littlewhale: "reject", deepseek: "reject", kilo: "reject", unsloth: "run-ungated" },
      from: { deepseek: "APPROVAL_UNAVAILABLE (fail closed)", kilo: "headless runs reject", unsloth: "no stream: the gate is not armed and the call runs" },
    },
    {
      id: "rejectEndsTurn",
      kind: "toggle",
      when: WHEN_USER,
      perAgent: true,
      label: "A rejection ends the turn",
      help: "A plain rejection of a lead agent's call ends its turn; a rejection with feedback never does, and a subagent's never does. Small models retry a refused call otherwise.",
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: false },
      from: { kilo: "RejectedError in a root session stops the loop (continue_loop_on_deny off)" },
    },
    {
      id: "rejectCancelsPending",
      kind: "toggle",
      when: WHEN_USER,
      advanced: true,
      label: "A rejection rejects the others",
      help: "Rejecting one approval rejects the other approvals still waiting in the same lead agent's tree: its subagents' and its own.",
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: false },
      from: { kilo: "reject cascades to every pending ask in the session" },
    },
    {
      id: "subagentApprovals",
      kind: "select",
      when: WHEN_USER,
      label: "Subagents' approvals",
      help: "Whether a subagent's call that needs approval is asked of the user, tagged with the subagent, or refused at once.",
      choices: [
        { id: "forward", label: "Ask the user", help: "The approval reaches the client with the subagent's session and agent." },
        { id: "reject", label: "Refuse", help: "The call does not run; the subagent is told approvals are not asked for subagents." },
      ],
      presets: { littlewhale: "forward", deepseek: "forward", kilo: "forward", unsloth: "forward" },
      from: { deepseek: "the approval answerer covers live in-process descendants", kilo: "subagent asks go to the same client" },
    },
  ],
  behaviors: [
    { id: "ask-before-run", text: "An ask sends exactly one approval to the client, with the call's tool, id, and what it names, and the call does not run before the answer.", on: "scripted" },
    { id: "once-asks-again", text: "Answered once, the call runs, and the next identical call asks again.", on: "scripted" },
    { id: "always-saves", text: "Answered always, identical later calls run without asking, for as long as the answer lasts.", on: "scripted" },
    { id: "always-environment-kept", text: "An always answer kept for the environment holds in a new node that works in the same folder, and not in another folder.", on: "scripted" },
    { id: "always-resolves-covered", text: "An always answer allows, without asking again, the other waiting approvals its saved patterns cover.", on: "scripted" },
    { id: "reject-ends-turn", text: "A plain rejection of a lead agent's call ends the turn blocked, and the result says the user rejected it.", on: "scripted" },
    { id: "feedback-continues", text: "A rejection with feedback gives the model the feedback in the result, and the turn goes on.", on: "scripted" },
    { id: "reject-cascades", text: "A rejection rejects the other approvals waiting in the agent's tree (a subagent's) without asking the client.", on: "scripted" },
    { id: "expires", text: "An approval nobody answers is closed as expired after its time, and the model is told nobody answered in time.", on: "scripted" },
    { id: "no-answerer-refused", text: "With no client that answers approvals and noAnswererBehavior reject, no interaction is sent, the call is refused with the no-answerer text, and the log records the approval as unavailable.", on: "scripted" },
    { id: "second-answer-refused", text: "A second answer to an approval already answered is refused with an error and changes nothing.", on: "scripted" },
    { id: "allow-rest", text: "Answered allow-rest-full, later calls in the same turn run without asking, and the next turn asks again.", on: "scripted" },
    { id: "subagent-tagged", text: "A subagent's approval reaches the client with the subagent's session, its parent, and its agent id.", on: "scripted" },
    { id: "parent-allows", text: "When the agents decide, a subagent's call that needs approval is put to the agent that launched it with what it was asked, the call, and why it needs approval; allowed, it runs, and nothing reaches the client.", on: "scripted" },
    { id: "parent-refuses", text: "Refused by the agent that launched it, the call does not run, and the subagent reads its reason and goes on, whichever tool or rule asked.", on: "scripted" },
    { id: "lead-runs", text: "When the agents decide, a lead agent's own call that needs approval runs at once, with no question to anyone.", on: "scripted" },
    { id: "nested-parent", text: "A subagent's subagent asks the agent that launched it, not the lead.", on: "scripted" },
    { id: "parent-unreached", text: "When the request to the agent that launched it fails, runs out of time, or decides nothing after one correction, the call is refused and the subagent is told how to go on.", on: "scripted" },
    { id: "denied-stays", text: "When the agents decide, what a rule refuses is refused, with no question to anyone.", on: "scripted" },
    { id: "decision-told", text: "Each decision of an agent is a record in the asking agent's log and a notice that say who asked, what, who decided, and why.", on: "scripted" },
    { id: "stop-cancels", text: "Stopping the agent while its approval waits closes the approval as cancelled, and the call does not run.", on: "scripted" },
  ],
  /**
   * The root row of the plugin.
   * @param {{ definition: { agents: { id: string }[] }, options: Record<string, any>, optionsFor: (agent: object) => Record<string, any>, paths: { environment: string, node: string }, routes?: Record<string, string> }} input
   */
  compile({ definition, options, optionsFor, paths, routes = {} }) {
    const choices = options.approvalChoices.filter((choice) => CHOICES.includes(choice));
    const agents = Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), { agentId: agent.id, rejectEndsTurn: optionsFor(agent).rejectEndsTurn }]));
    // The engine's home holds the nodes' folders: `<home>/nodes/<id>`.
    const home = dirname(dirname(paths.node));
    return {
      root: [
        {
          id: "littlewhale-approval-flow",
          name: PLUGIN,
          config: {
            choices,
            alwaysScope: SCOPES.includes(options.alwaysScope) ? options.alwaysScope : "once",
            parkSeconds: options.approvalParkSeconds ?? null,
            noAnswererBehavior: options.noAnswererBehavior,
            rejectEndsTurn: options.rejectEndsTurn,
            rejectCancelsPending: options.rejectCancelsPending,
            subagentApprovals: options.subagentApprovals,
            ...(options.approvalsDecidedBy === "agents" ? { approvalsDecidedBy: "agents", models: declaredModels(definition, routes) } : {}),
            agents,
            files: approvalFiles(home, paths.environment),
          },
        },
      ],
    };
  },
};
