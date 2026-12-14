# agent-definition

## What it does

What each agent of a definition is to the runtime (its preset, the code it goes by in tool calls, its models), whether it may start a run, be launched as a subagent, or both, and which agents start when a node receives its first message. It keeps the registry of the node's running instances, each with a unique name (`lead`, `coder-1`), its agent, its swarm, and who launched it, which the subagents and agent-messaging features and the agents tool family read. A model an agent chose with `set_model` is still its model after its session is continued.

## How to use it

| Option | Kind | Choices | Presets |
|---|---|---|---|
| `agentMode` (per agent) | select | `primary` (starts runs only), `subagent` (launched only), `all` | `all` for `littlewhale`, `deepseek`, `kilo`; `primary` for `unsloth` |
| `startAgents` | select | `first` (only the lead), `all-marked` (every agent marked “Run when the swarm starts”, in every swarm) | `all-marked` for `littlewhale`; `first` for the others |

```js
options: { "agent-definition": { startAgents: "all-marked" } },
agentOptions: { reviewer: { "agent-definition": { agentMode: "subagent" } } }
```

A swarm's own fields decide the rest (see [definition/README.md](../../definition/README.md)): which agents start with it (`startOnLaunch`), and which of the agents family's tools its agents get (rules.mjs `swarmTools`: `list_agents` always; `set_model` when `switchModel` is on and the agent has more than one model; `set_reasoning_effort` when `switchEffort` is on; the launch tools, `list_subagent_models`, and `interrupt_agent` when subagents are allowed; `wait_agent` when subagents or messaging are; `send_message` when messaging is). A tool the swarm withholds is left out with a note.

Each agent goes by a code in tool calls (the `subagent` tool's `agent`, the list of launchable agents, instance names): its name in lower case with accents dropped, other characters hyphens, starting with a letter, at most 26 characters (rules.mjs `agentCode`; `Explore` becomes `explore`). Codes are unique among the definition's agents: when two agents' names give the same code, the first keeps it and the next takes the next number no other agent goes by (`explore-2`; rules.mjs `agentCodes`). The `subagent` tool also accepts an agent's id.

Texts: an instance name asked for that is malformed gets `A name is lower-case letters, digits, and hyphens, starts with a letter, has at most 32 characters, and is not lead.`; one taken gets `Another agent is already named <name>. Choose another name, or message that agent.`

## How it works

[`rules.mjs`](rules.mjs) holds the plain functions: `agentCode`, `agentCodes`, `instanceName`, `modelChoices`, `leadEntry`, `rootsToStart`, `swarmTools`, `swarmRefusal`. [`feature.mjs`](feature.mjs) compiles one root row, `littlewhale-agents`, with every agent's record, the swarms, the lead, and the roots to start. [`plugin.mjs`](plugin.mjs) provides the `littlewhaleAgents` service:

- the instance registry: the first root session is `lead`, a launch reserves `<code>-<n>` or the name asked for, a session another tool started is adopted under its own name;
- on the lead's first step (turn 1, step 1), it creates each agent of `rootsToStart` as a root agent of its own (`ctx.agents.create` with the agent's preset mounted and its first model), and gives it the user's message;
- `recordModelChoice` appends a `plugin:littlewhale/agent-definition` record to the session; a session projection folds the last one, and when a session is continued (`agent/created` with source `resume`) the agent is put back on it. A continued session of an agent other than the lead runs that agent's first model, not the lead's route the SDK resumes with.
- each launch (an instance registered with the description it was launched with) is recorded in its tree root's log as `{ kind: "launched", instance }`; the session projection `littlewhaleLaunched` folds them, and when a root session is continued its launched instances are kept under their names, marked `restored`: not live, so not listed, but their names stay taken, a `task_id` given before finds the same subagent (`launchedByName`), it joins the live instances when it runs again, and the subagents feature counts them in the swarm's launches (`restoredOf(swarmId)`). In a branch (any session with an inherited prefix: one `engine.open` with `fork` makes, or a revert), the fold marks `inherited` every launch recorded before the marker where session-store's `ownStart` starts the branch's own events (`foldLaunched`): their names stay taken, and `restoredOf` leaves them out, so a branch counts only the launches made after its fork.

## What it took from which project

- DeepSeek Harness: one isolated preset per agent, the preset locked after the first turn, a continued session rejoining the preset its log records, instance names as its subagent names (`lead` reserved, 32 characters).
- Kilo Code: the agent mode `primary | subagent | all` (`agent mode`, commit 7c44bcc).
- LittleWhale's old runtime: `instanceName` from `web/swarm-harness.mjs`, `requiredTools` and the agent codes from `web/public/swarm.js`, `modelChoices` from `web/runtime/dsh-patch.mjs`.

## Limits

- The agents that start with their swarm start on the lead's first message of the node; a node opened on a continued session does not start them again.
- `agentSwitchReminder` and `agentFiles` of the report are not options: DeepSeek Harness cannot switch a session's preset after its first turn, and agents come from LittleWhale's library.
- Whether a swarm allows subagents, messaging, or switching are swarm fields, not options, so the presets do not change them.
