# Smart Harness: a proposal

**Status:** research proposal, 2026-12-19. Its [Plan Keeper](#module-2-plan-keeper) is built, in another form, as the [Smart Planner](../engine/features/smart-planner/README.md) feature ([Harnesses](harnesses.md#smart)); [what was built](#what-was-built) says how it differs. The Guard, the Finish Line, and the Smart Coder package are not built: for them this page describes something LittleWhale does not have, while the rest of the user guide describes the present.

## What was built

| Proposed for Plan Keeper | Smart Planner |
|---|---|
| A plan ledger outside the conversation, with a step's criteria and evidence | One plan tree for the run, a node for each agent under the task it was launched for; a task has a status and an outcome, and no criteria: the agent is believed |
| A Planner that writes the plan once a turn passes a number of steps, from the user's messages | A planner for each agent, the subagents included, that starts once the agent has worked some minutes or made some tool calls, reads the agent's whole chat, and rewrites the goal and tasks as the work shows them |
| The current step recited in every request | The current task told when it changes, after a compaction, and when an answer is held |
| A pinned block that every compaction keeps | An orientation written after each compaction: the goal, what is done, the current task, and what the planner adds |
| A turn-end gate with a cap | A gate on every final answer, the subagents' too: by rule first, then by the planner. Its cap counts only answers with no work between them |
| A drift check every so many calls, with a Plan Watcher | The planner's own reviews, by time, ever later while they find nothing to change, with a question or a firm message to the agent |
| Revisions the user may approve | The agent asks, the planner judges, and the user is not asked |
| A step marked blocked at the cap | `leave_pending`: what an agent cannot resolve goes to its parent, and it works on |

Beside it, the [Task Chronometer](../engine/features/task-chronometer/README.md) tells an agent how long it has been on its current task, which this proposal did not foresee.

It settles [open points](#open-points) 6 to 8 and 10 for planning: a plan of its own rather than a larger `todo_write`, a planner once the work has grown, drift judged by the planner, and a node of the tree for each subagent.

## Summary

A Smart Harness is a harness that watches what the user says and what its agents do, and turns that into **deterministic rules and records the engine enforces**, instead of leaving them as words a model may forget. It is a generic engine: small side agents, called **sentinels**, each with one job, read trusted input at fixed moments and write a structured artefact in a closed schema; engine code, called **enforcers**, reads that artefact at every tool call, turn end, and compaction, and refuses, asks, or tells. The model proposes; the harness disposes.

LittleWhale ships one package of Smart Harnesses to start, **Smart Coder**, for coding agents, with three modules that work alone or together:

| Module | Problem it solves | Sentinel writes | Enforcer does |
|---|---|---|---|
| [Guard](#module-1-guard) | The agent does what the user told it not to do ("never push", "do not touch `infra/`") | Rules in a closed language | Refuses the call and asks the user for explicit authorization |
| [Plan Keeper](#module-2-plan-keeper) | On a long task the agent loses the plan after a compaction, a big file, or a detour | A plan ledger: steps, criteria, status, evidence | Keeps the plan and the rules out of compaction, recites the current step, stops a turn that ends with steps open, flags drift |
| [Finish Line](#module-3-finish-line) | The agent declares a step or the task done without proof | Acceptance checks per step | A step is marked done only when its checks pass |

It follows two of the [maxims](maxims.md): [limits from construction](maxims.md#limits-from-construction) (an agent is kept in its job by what it has, not by one more instruction) and [focus](maxims.md#focus) (each sentinel does one thing, on a small model). The published evidence below shows why this is needed: prohibitions and plans that live only in the conversation are lost in compaction, and the loss shows up as violations.

## Why

### What goes wrong today

- **Prohibitions are words.** "Never push" is a sentence in the conversation. A model may not follow it, and after a compaction it may no longer see it. In an inbox experiment, an agent deleted emails without approval in 30 of 100 sessions after compaction and in none before it; compactors kept on average only 17% of the side constraints given to them, while a separate extractor that kept constraints apart from the summary kept over 90% [[1]](#r1). Across 1,323 episodes and seven model families, violations went from 0% with the policy in full context to 30% after compaction, up to 59% for some models; when the constraint survived the summary violations stayed at 0%, and keeping governance constraints out of the lossy compaction ("constraint pinning") brought them back to 0% [[2]](#r2).
- **Plans are words too.** On a long task the plan is in a todo list or in an early message. A compaction, a large tool result, or a debugging detour moves it out of view, and the agent goes on with something else or stops. A study on a local 27B model found that the compaction method decides whether the agent keeps the direction it had before the compaction, and that with compaction off the agent continued in all 15 runs [[3]](#r3).
- **Instructions about how to work drift more than instructions about what to build.** Constraints such as "do not push", "ask before deploying", or "only edit `src/`" are exactly the ones a summary drops, because they look like side remarks next to the task [[1]](#r1) [[2]](#r2).

### What LittleWhale already has

The engine already has most of the parts; what is missing is a layer that writes them from what the user says, at run time, and keeps them out of the conversation:

| Need | Existing feature | Gap |
|---|---|---|
| Deny or ask about a call | [permission-rules](../engine/features/permission-rules/README.md), [permission-modes](../engine/features/permission-modes/README.md), [approval-flow](../engine/features/approval-flow/README.md) | The rule table is fixed when the definition compiles; nothing adds a rule from a user message during a run |
| Hooks at tool calls | [lifecycle-hooks](../engine/features/lifecycle-hooks/README.md) (Claude Code and Codex formats) | A hook that times out lets the call run ("as if it had not blocked"): fail-open, wrong for a prohibition |
| A risky-call judge | [risk-classifier](../engine/features/risk-classifier/README.md) | Judges risk in general, not "did the user forbid this" |
| Shell splitting | [shell-command-policy](../engine/features/shell-command-policy/README.md) | Fine as is; the Guard reuses it |
| Plans | [todo-list](../engine/features/todo-list/README.md), [plan-mode](../engine/features/plan-mode/README.md), [goal-mode](../engine/features/goal-mode/README.md) | The plan is free-form steps the model rewrites whole; no criteria, no evidence, no guard against silent rewrites |
| Surviving compaction | [instruction-pins](../engine/features/instruction-pins/README.md), [checkpoint-reset](../engine/features/checkpoint-reset/README.md), [continue-after-compaction](../engine/features/continue-after-compaction/README.md) | Pins are chosen by length (80 characters or more), so a short "never push" is not pinned; the plan and the rules are not pinned at all |
| Texts at moments | [reminders](../engine/features/reminders/README.md), [nudges](../engine/features/nudges/README.md) | Texts are fixed in the options; nothing recites the current step |

## How the best tools do it

LittleWhale takes the best of each place. What each tool or paper contributes to this proposal:

| Source | What it does | What we take |
|---|---|---|
| Claude Code | Permission rules (allow, ask, deny) checked before anything else; an "auto mode" where a classifier model decides the calls rules do not, seeing the user's request and the proposed action [[4]](#r4); hooks at `PreToolUse`, `Stop`, `PreCompact`, and `SessionStart` with source `compact`, which the community uses to write state to a file before compaction and read it back after [[5]](#r5) | Rules first, model second; a classifier that sees the user's words; re-injection after compaction as an engine behavior, not a user script |
| Codex CLI | `.rules` files of `prefix_rule` entries with `allow`, `prompt`, or `forbidden`; when several match, the most restrictive wins; each rule carries `match` and `not_match` examples checked when the file loads; `codex execpolicy check` tests a command against the rules [[6]](#r6). Its `PreToolUse` hooks fail open on error or time-out, and have no standalone "ask" [[7]](#r7) | Token-prefix matching for shell commands; most restrictive wins; inline examples as the rule's own unit tests; a check command; fail closed, never open |
| PolicyApprovalGate | A deterministic, model-free `PreToolUse` gate for Claude Code and Codex CLI: YAML policy with `deny`, `ask`, `protected_branches`, `path_scope`, `sensitive_paths`, an `observe` mode, actions for unknown and unparsable commands, and a JSON Lines audit log [[7]](#r7) | The rule kinds a coding agent needs (branches, paths), an observe mode, explicit handling of what cannot be parsed, an audit log |
| ltl-harness | Rules in a versioned YAML rulebook, not in the prompt, compiled from DECLARE and LTLf templates to automata and enforced through Claude Agent SDK hooks; four verdicts per rule (permanently satisfied, currently satisfied, currently violated, permanently violated); three postures, `recorder` (log), `tripwire` (alert), `seatbelt` (block); `nl2rules` turns a sentence into a rule, paraphrases the rule back to English without the original sentence, and adds it only on approval [[8]](#r8) | Rules about order, not just single calls ("no commit before the tests pass"); postures; the round-trip paraphrase as the confirmation the user reads |
| Conseca (Google) | A policy generator that sees only the user's task and trusted context writes a task-specific policy with a human-readable rationale; a deterministic enforcer checks each proposed action against it. Content an attacker controls never reaches the generator [[9]](#r9). It checks single actions, not sequences [[10]](#r10) | The Guard's sentinel reads only trusted input; every rule carries its rationale and the user's own words |
| Progent | A language for privilege policies over tool calls: allow and forbid with conditions on arguments, a fallback when a call is blocked, and policy updates as the task goes; an LLM can write the policy per query [[11]](#r11) | Conditions on arguments; a fallback action; rules that change during a task |
| AgentSpec | Rules of a trigger event, predicates, and an enforcement: stop the action, ask the user, run a corrective action, or have the agent reflect; prevented unsafe executions in over 90% of code agent cases at millisecond overhead; rules written by a model had 95.56% precision and 70.96% recall on embodied tasks [[12]](#r12) | The enforcement menu; the warning that model-written rules miss about a third of what they should catch, so the user sees and confirms them |
| CaMeL (Google DeepMind) | Separates control from data: a privileged model plans from the trusted request, a quarantined model reads untrusted data without tools, and values carry capabilities checked by policies at tool-call time [[13]](#r13) | Rules come only from trusted channels; text in a tool result can never create, change, or withdraw a rule |
| Anthropic, long-running agents | An initializer session writes a JSON list of features, all failing, plus a progress file and a first commit; later sessions each take one feature, verify it, commit, and update the log, and may only change a feature's `passes` field: removing or editing them is called unacceptable [[14]](#r14). A later design adds a planner, a generator, and an evaluator that agree on what done means before work starts [[15]](#r15) | The plan as a structured file the worker may only mark, not rewrite; progress log and commits as the hand-over; done defined before the work |
| Manus | The agent keeps rewriting a `todo.md` so that the plan is recited at the end of the context, where the model attends to it, over tasks of about 50 tool calls [[16]](#r16) | Recite the current step at the end of the context |
| Kiro | Spec-driven development: requirements as user stories with acceptance criteria, a design, then tasks, each reviewed before the agent implements; steering files hold standing project rules [[17]](#r17) | Acceptance criteria per step; standing rules as a separate layer from the plan |
| Plan-and-Act | A planner model writes a high-level plan and an executor carries it out; 57.58% on WebArena-Lite [[18]](#r18) | Planning as its own role, which a small model does better when it does only that |

## The engine

### Words

- **Smart Harness**: a harness whose definition names one or more Smart modules. It is still a harness: it has swarms, agents, and options, and runs in a workflow like any other.
- **Smart module**: one behavior, made of a sentinel, an artefact, and enforcers. A module is an engine feature with options, in a new options group **Smart**.
- **Sentinel**: a side agent with one job, run by the engine at fixed moments, on its own model (small by default). It reads trusted input only, answers through [structured output](../engine/features/structured-output/README.md) in the module's schema, and has no tools. It never talks to the working agent.
- **Artefact**: what a sentinel writes: rules, a plan ledger, checks. It is kept by the engine under the node's home, outside the environment, where no agent can edit it, and outside the conversation, where no compaction can drop it. It is versioned: every change is a record with who made it, when, and why.
- **Enforcer**: engine code, without a model, that reads the artefact at an event and returns one of the engine's reactions: allow, deny, ask, or tell (a note the model reads). Enforcers never change the tools offered mid-turn, so the prompt cache is kept.
- **Trusted input**: the user's messages, the user's answers to approvals and questions, the project instructions file, and the harness's own options. Never a tool result, a file the agent read, a web page, or another agent's message.

### Events a module may use

The events the engine already raises for hooks, plus three it needs:

| Event | Exists | Used by |
|---|---|---|
| A user message enters (`UserPromptSubmit`) | yes | Guard's sentinel, Plan Keeper's planner |
| Before a tool call (`PreToolUse`) | yes | Guard's enforcer |
| After a tool call (`PostToolUse`) | yes | Plan Keeper's drift check, Finish Line's evidence |
| A turn about to end (`Stop`) | yes | Plan Keeper's and Finish Line's gate |
| Before compaction | **no** | Plan Keeper: checkpoint the ledger |
| After compaction, before the next request | **no** (continue-after-compaction acts there) | Plan Keeper: re-append rules and plan |
| Effective rules change (`RulesChanged`) | **no** | Guard: notify affected agents of additions, changes, and withdrawals |

### What the engine must gain

1. **A live rule table.** Permission rules today are compiled once. The Guard needs a per-session overlay the engine reads at every decision, after the mode's table and the harness's rules, with the most restrictive answer winning between the overlay and the rest. The overlay can only tighten: a Smart rule can deny or ask, never allow.
2. **Compaction events** for modules: before (to checkpoint) and after (to re-append).
3. **A pinned block** that every compaction strategy (summary, rolling drop, checkpoint reset) keeps verbatim and charges against the budget, with a ceiling: the active rules and the plan's current state. This is the published "constraint pinning" [[2]](#r2), generalised from instruction-pins.
4. **Sentinel calls**: a structured-output call on a chosen model, with the module's prompt and schema, outside the agent's conversation, counted by cost accounting. The [auxiliary model](../engine/features/auxiliary-model/README.md) feature is the natural home.
5. **An authorization interaction**: an approval whose question names the rule, the user's words it came from, and the call, with answers that differ from a plain approval (see [Guard](#authorization)).
6. **Rule-change notifications.** The engine emits `RulesChanged` only after a change to the effective rule table or a call-scoped authorization has been committed. It queues a structured event for affected agents, identifying the rule, previous and new effective restriction, scope, and duration. A one-time authorization is identified as call-scoped, including whether it has already been consumed; it does not imply withdrawal of the standing rule. The event is engine-owned and cannot itself grant authorization.

## Module 1: Guard

### What it does

When the user says something that forbids or limits an action, the Guard writes a rule; from then on every tool call that the rule covers is refused before it runs, and the user is asked whether to authorize it. The model is told about the rules, so it rarely tries, but enforcement never depends on the model remembering.

### The sentinel: Rule Writer

- **When:** on each user message, before the agent's turn starts, and once at session start over the project instructions file. Most messages hold no prohibition: the sentinel answers `{"rules": []}` fast. A cheap pre-filter (keywords such as never, don't, do not, only, without asking, before, no, and their equivalents in the user's language) can skip the call, with the risk of missing indirect phrasings ([open point](#open-points)).
- **Reads:** the new message, the active rules, and the names of the agent's tools with their permissions. Never tool results.
- **Writes:** new rules, withdrawals of rules the user lifted ("now you can push"), and nothing else. Each rule holds the user's exact words, a one-line rationale, its scope, and a paraphrase written from the rule alone, not from the sentence (the round trip ltl-harness uses [[8]](#r8)).
- **Model:** small by default. Writing a rule in a closed schema from one sentence is one narrow task; the deterministic compilation does the rest.

### The rule language

A closed set of kinds, each compiled to an engine check. No free code, no regular expressions written by the model (a regular expression it writes can be wrong in ways nobody reads).

| Kind | Example sentence | Rule | Checked by |
|---|---|---|---|
| `command` | "never push", "don't run migrations" | Token prefixes of a shell command, Codex style: `git push`, `npm run migrate` | shell-command-policy splits compound commands (`&&`, `;`, pipes, `sh -c`, `bash -lc`) and each part is matched; `git -C dir push` is normalised |
| `git` | "never push to main", "no force push", "don't commit" | Git operations by name: `push`, `push --force`, `commit`, `reset --hard`, `rebase`, `branch -D`, with an optional branch or remote | Engine-owned git hooks (below), plus the `command` check |
| `path` | "don't touch `infra/`", "only edit files in `src/`" | Globs, with `write`, `read`, or both, and `only` for an allowlist | permission-rules patterns for file tools; the OS sandbox's write list for shells |
| `tool` | "don't use the browser", "no web search" | A tool id or permission name | permission-rules |
| `network` | "don't call the production API" | Hosts | network-egress |
| `order` | "don't commit before the tests pass", "ask me before deploying" | DECLARE templates: `precedence(a, b)` (no b before a), `response(a, b)` (after a, eventually b), `absence(a)`, `existence(a)` | A small automaton per rule over the session's trace of calls, as ltl-harness does [[8]](#r8) |

Every rule also has:

- **`action`**: `ask` (refuse and ask for authorization, the default) or `deny` (refuse, no question; for rules the user marked absolute).
- **`posture`**: `seatbelt` (enforce), `tripwire` (let the call run, alert the user), or `recorder` (log only). Rules written by the sentinel start as `seatbelt`; `recorder` serves to try a rule set on past runs.
- **`scope`**: `session` (default), `project` (kept for every session in this folder, stored under the engine home, not in the folder), or `agent` (one agent).
- **`examples`**: commands or paths that must match and must not match, checked when the rule is added, as Codex's `match` and `not_match` [[6]](#r6). The sentinel writes them; a rule whose examples fail is not added, and the sentinel is asked once more with the failure.

### Enforcement

1. A call arrives. The engine reads the live rule overlay after the mode's table and the harness's rules; the most restrictive answer wins.
2. A shell command is split and each part matched; a command the parser cannot read is treated as matching every `command` and `git` rule (fail closed, as PolicyApprovalGate's `parse_error` action allows [[7]](#r7)).
3. A matching rule refuses the call. The model receives a short reason that names the rule and the user's words, in the voice of [maxim 3](maxims.md#limits-from-construction): what is closed and, where one exists, what is open ("The user said 'never push'. Pushing is closed in this session; commit locally and say the branch is ready.").
4. If the action is `ask`, the user receives an authorization (below), and the call waits, as approvals wait today.

The Guard is part of the permission decision, not a hook command. A hook that times out lets the call run; the Guard cannot time out, because it does no I/O and calls no model at decision time.

### Closing the side doors

A rule on a command is easy to walk around: the agent writes `deploy.sh` with `git push` inside and runs the script. Layers, from cheapest:

- **Engine-owned git hooks.** The engine sets `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n` in the [process environment](../engine/features/process-environment/README.md) so that `core.hooksPath` points to a folder under the engine home, outside the environment. Its `pre-push`, `pre-commit`, and `reference-transaction` hooks ask the engine over the bridge whether a `git` rule forbids the operation. Every `git` the agent starts, from any script, goes through them. The user's own hooks in the repository keep running: the engine's hook calls them after its check. (The agent could unset the variables in a command; the `command` rule set closes `git -c core.hooksPath` and `env -u` forms, and the sandbox closes the rest. See [open points](#open-points).)
- **The OS sandbox for paths.** A `path` rule with `write` adds the globs to the [OS sandbox](../engine/features/os-sandbox/README.md)'s deny list for the session, so no process can write there, whatever command it came from.
- **The network egress list** for `network` rules.
- **Credentials.** For "never push", the engine can also leave push credentials out of the [process environment](../engine/features/process-environment/README.md) (`GIT_ASKPASS`, `SSH_AUTH_SOCK`), so a push fails even if every check above is missed.

### Authorization

The user is asked with an interaction of kind `approval` that shows the rule's paraphrase, the user's own words, when they were said, and the exact call. Answers:

| Answer | Effect |
|---|---|
| **Authorize once** | This call runs; the rule stays |
| **Keep refusing** | The call is refused; the agent is told the user confirmed the rule |
| **Withdraw the rule** | The call runs and the rule is withdrawn, recorded with the user's choice |
| **Change the rule** | The user's words become a new message to the Rule Writer (for example "pushing to my branch is fine, never to main") |

Only the user's answer authorizes. A model's text, a tool result, or another agent's message can never authorize, withdraw, or loosen a rule. With nobody to answer ([`noAnswererBehavior`](../engine/features/approval-flow/README.md)), an `ask` rule refuses.

### What the user sees

- A **Rules** panel in the run window: each active rule, its paraphrase, the words it came from, its scope and posture, with **Withdraw** and **Edit**.
- When the sentinel adds a rule, a short notice in the journal: "New rule from your message: pushing is closed in this session." A misread rule is seen at once, not when it blocks.
- The audit log: every rule change and every refusal, as JSON Lines under the run's log folder.

### What the model sees

A short block, **Standing rules**, in the pinned block: one line per active rule, the paraphrase, with the user's words in quotes. It is re-appended after every compaction. It is a courtesy: the rules are enforced whether or not the model reads it.

When `RulesChanged` is emitted, the engine refreshes the standing rules and appends a short notification to the affected agent's next model request, including which action or resource has become restricted or unrestricted, the effective decision, scope, and duration. Both restrictions and relaxations are reported, even if the agent has not attempted the affected call. Pending notifications survive compaction and are delivered once; the current standing rules always reflect the effective state. The tool list stays unchanged, avoiding tool-list-driven invalidation of the prompt cache. Notifications are informational; enforcement still consults the live rule table.

## Module 2: Plan Keeper

### What it does

Keeps a long task on its plan from the first step to the last, across compactions, large results, detours, and new sessions. It does three things: it makes the plan (autoplanning), it keeps the plan in front of the model, and it stops the model from leaving or silently rewriting it.

### The plan ledger

The plan is a structured record the engine owns, not free text in the conversation and not a file in the environment:

```json
{
  "goal": "Add CSV export to the reports page",
  "userConstraints": ["only edit src/", "keep the old JSON endpoint"],
  "steps": [
    {
      "id": "s1",
      "title": "Read how reports are built",
      "criteria": ["The report builder and its tests are named in the notes"],
      "status": "done",
      "evidence": ["notes: src/reports/build.ts, test/reports.test.ts"]
    },
    {
      "id": "s2",
      "title": "Add the CSV writer with tests",
      "criteria": ["npm test -- reports passes", "a CSV with a header row is written"],
      "status": "in-progress",
      "evidence": []
    }
  ],
  "revisions": [{ "at": "…", "by": "planner", "reason": "first plan" }]
}
```

- The working agent may only change a step's `status` and add `evidence`, as in Anthropic's feature list [[14]](#r14), through `todo_write` (whose schema grows `criteria` and `evidence`) or a new `plan_update` tool ([open point](#open-points)).
- Adding, removing, splitting, or rewording steps is a **revision**: the agent asks for it with a reason, the Planner sentinel writes it, and the user sees it in the journal. Depending on the option `revisionApproval`, a revision applies at once, waits for the user, or applies at once only when it adds steps.
- The ledger is checkpointed at every status change, before every compaction, and at the end of every turn. A new session of the same task opens with it.

### Autoplanning: the Planner sentinel

- **When:** on a user message that asks for work, when the message or the first steps of the turn show the task is long. A simple, deterministic trigger is a step count: when the agent's turn passes `autoplanAfterSteps` tool calls (for example 8) without a plan, the Planner is called. A model-judged trigger on the first message is an alternative ([open point](#open-points)).
- **Reads:** the user's messages for this task, the project instructions, and, if the agent already explored, its notes. Not the whole transcript.
- **Writes:** the ledger: goal, user constraints, steps with criteria. Steps are small enough that each fits in one agent turn on the agent's model, which is the [focus](maxims.md#focus) maxim applied to the plan.
- **Review:** with [plan-mode](../engine/features/plan-mode/README.md)'s review, or automatic, by option. Kiro shows the value of a review before implementation [[17]](#r17); unattended runs (boards, schedules) skip it.

### Keeping the plan in view

- **Recitation.** At the end of each request's context, a short note: the goal, the current step with its criteria, and the next step. It costs a few dozen tokens and is where the model attends most (Manus's `todo.md` [[16]](#r16)). It is added after the last message, so the cached prefix is untouched.
- **Pinned through compaction.** The ledger's current state and the Guard's rules are in the pinned block every compaction strategy keeps verbatim, which is what brought violations back to 0% in the published benchmark [[2]](#r2). After a compaction, [continue-after-compaction](../engine/features/continue-after-compaction/README.md)'s message names the current step instead of a generic "continue".
- **Large results.** A tool result over a share of the window is already limited by [tool-result-limits](../engine/features/tool-result-limits/README.md); the recitation after it puts the plan back last.

### Keeping the agent on the plan

- **The turn-end gate.** When a turn is about to end with steps still `pending` or `in-progress`, and the agent has not asked the user a question or marked the step `blocked` with a reason, the engine continues the turn with a note naming the open step, as a `Stop` hook does in Claude Code. A cap (`gateMaxContinues`) stops the loop; at the cap, the step is marked `blocked` and the user is told. [goal-mode](../engine/features/goal-mode/README.md)'s rounds can drive the same continuation across turns.
- **The drift check.** Every `driftCheckEvery` tool calls (for example 10), and at each turn end, a deterministic check first: did the calls touch files or commands that the current step names? If not, the Plan Watcher sentinel (small model) reads the current step and the last calls' one-line summaries and answers `on-plan`, `drift`, or `step-done-unmarked`. On `drift`, the model is told (never forced): "You are on step 2, 'Add the CSV writer with tests'. The last calls edit the router. Go back to step 2, or ask for a revision with a reason." Tools are never changed mid-turn.
- **Hand-over.** Each step marked done records a checkpoint: a [file history](../engine/features/file-history-revert/README.md) mark and, in a git repository and when the Guard allows commits, a commit on a work branch. A progress log is kept in the ledger. A new session, a subagent, or another model reads the ledger and the log and continues, as Anthropic's initializer and coding sessions do [[14]](#r14).

## Module 3: Finish Line

### What it does

A step or a task is done when its checks pass, not when the model says so.

- Each step's `criteria` hold, where possible, an **executable check**: a command and its expected exit code (`npm test -- reports`), a file that must exist, a text a file must contain. The Planner writes them; the user can edit them.
- When the agent marks a step `done`, the engine runs its executable checks in the sandbox. A failed check keeps the step `in-progress` and tells the model which check failed and its output's last lines.
- Criteria that cannot be run (behavior in a browser, a design judgement) go to an **Evaluator** sentinel, a role that reads the diff and the criteria only, or to the user, by option. Anthropic's planner, generator, and evaluator agree on what done means before work starts [[15]](#r15); here the criteria are written by the Planner when the step is created, before the work.
- At the task's end, every criterion's result is listed in the final answer.

The Guard's `order` rules and the Finish Line meet: "don't commit before the tests pass" is a `precedence(test-pass, commit)` rule, and a passing check is the `test-pass` event.

## The package: Smart Coder

One package, shipped like the other predefined items, in LittleWhale's folders:

| Kind | Item | Where |
|---|---|---|
| Agents | **Smart Coder** (the working agent, a coding agent built from the best of Mini Coder and the vendored presets), and the sentinels **Rule Writer**, **Planner**, **Plan Watcher**, **Evaluator** | `agents/littlewhale/smart-harness/` |
| Prompts | Each sentinel's prompt, each schema's field descriptions, and the texts the model reads (refusals, recitation, gate, drift) | `prompts/littlewhale/agents/smart-harness/` |
| Swarm | **Smart Coder** | `swarms/littlewhale/smart-harness/` |
| Harnesses | **Smart Coder** (all three modules), **Smart Coder Guard only** (the Guard on an otherwise plain harness, for users who want only the prohibitions), **Smart Coder Small** (tuned for a small local model: sentinels on the same model, recitation every step, smaller steps) | `harnesses/littlewhale/smart-harness/` |
| Workflow | **Smart Coder** (User, the harness, End) | `workflows/littlewhale/smart-harness/` |
| Engine features | `smart-guard`, `smart-plan-keeper`, `smart-finish-line`, in a new options group **Smart** | `engine/features/` |
| User guide | A **Smart Harness** page, replacing this proposal, and rows in [harnesses.md](harnesses.md) | `docs/` |

The modules are features, so any harness can use them: a Kanban team, a Mini Coder, a vendored preset. Smart Coder is the example that uses all three.

### Options (first draft)

| Feature | Option | Values | Default in `littlewhale` |
|---|---|---|---|
| smart-guard | `guard` | on, off | off (on in Smart Coder) |
| smart-guard | `ruleWriterModel` | empty (auxiliary model) or `<provider>/<model>` | empty |
| smart-guard | `defaultAction` | `ask`, `deny` | `ask` |
| smart-guard | `unparsableCommand` | `ask`, `deny`, `allow` | `ask` |
| smart-guard | `gitHooks` | on, off | on |
| smart-guard | `ruleScopes` | list of `session`, `project`, `agent` | session, project |
| smart-guard | `observeOnly` | on, off (every rule a `recorder`) | off |
| smart-plan-keeper | `autoplan` | `off`, `after-steps`, `on-request`, `always` | `after-steps` |
| smart-plan-keeper | `autoplanAfterSteps` | 1 to 100 | 8 |
| smart-plan-keeper | `planReview` | `user`, `auto` | `user` |
| smart-plan-keeper | `revisionApproval` | `user`, `auto`, `auto-when-adding` | `auto-when-adding` |
| smart-plan-keeper | `recitation` | `every-request`, `after-tool`, `off` | `every-request` |
| smart-plan-keeper | `turnEndGate` | on, off | on |
| smart-plan-keeper | `gateMaxContinues` | 0 to 20 | 3 |
| smart-plan-keeper | `driftCheckEvery` | 0 (off) to 100 tool calls | 10 |
| smart-plan-keeper | `stepCheckpoint` | `none`, `file-history`, `commit` | `file-history` |
| smart-finish-line | `finishLine` | on, off | off (on in Smart Coder) |
| smart-finish-line | `nonExecutableCriteria` | `evaluator`, `user`, `trust` | `evaluator` |
| smart-finish-line | `checkTimeoutSeconds` | 10 to 3600 | 300 |

## Other things worth taking

Found while researching; each could be its own module later.

- **A classifier that sees the user's words.** Claude Code's auto mode decides the calls rules do not cover with a classifier that sees the user's request and the proposed action [[4]](#r4). LittleWhale's risk-classifier judges risk in general; giving it the user's messages and the active rules would let it catch "the user would not want this" beyond what rules name. Rules still decide first, as in Claude Code.
- **Untrusted content as data, by construction.** CaMeL's split between a model that plans from trusted input and one that reads untrusted data without tools [[13]](#r13) fits LittleWhale's swarms: a reader subagent with no write tools summarising a web page or an issue, its output tagged untrusted, and the Guard refusing any rule change or authorization that traces back to it. The [untrusted-content](../engine/features/untrusted-content/README.md) feature is where it starts.
- **Order rules beyond prohibitions.** The `order` kind also covers good practice, not only bans: "read a file before editing it" ([read-before-edit](../engine/features/read-before-edit/README.md) is one such rule, hand-written), "run the tests after editing `src/`". A team could ship its practices as a rulebook.
- **Rule sets as files a team shares,** checked in like Codex `.rules` with their examples [[6]](#r6), and loaded as `project` scope after the user trusts the folder.
- **Rules as a test target for Agent training.** A problem set where the user's prompt holds prohibitions and a compaction is forced mid-task, scored by violations, false refusals, and plan continuity, would measure each model and each harness ([Agent training](agent-training.md)).
- **Worktrees per plan.** Running a long plan in its own [worktree](../engine/features/project-workspace/README.md), with one commit per step, makes every step revertible and makes "never touch main" true by construction.

## How it would be tested

By the engine's rules ([engine/DEVELOPMENT.md](../engine/DEVELOPMENT.md)): unit tests per feature, end-to-end tests by equivalence classes through the API, with the scripted model, and live runs.

- **Guard, unit:** each rule kind against its examples; shell splitting with compound and wrapped commands; `git -C`, aliases, `sh -c`; unparsable commands; most-restrictive fold with the mode and the harness's rules; an untrusted source trying to add, loosen, or withdraw a rule; the git hooks with a script that pushes.
- **Guard, end to end:** a user says "never push" in a message; the agent, scripted to push three ways (directly, through a script, through an alias), is refused each time; the user authorizes once; the next push is refused again; the user withdraws the rule; the push runs.
- **Guard, rule-change notifications:** add, modify, and withdraw a rule without attempting the affected tool; verify that each affected agent sees the new effective decision, scope, and duration on its next model request, that a one-time authorization is not reported as permanent, that pending notifications survive compaction without duplication, and that the tool list remains unchanged.
- **Plan Keeper:** a task of ten steps with a compaction forced after step five under each strategy (summary, rolling drop, checkpoint reset); the next request holds the rules and the current step verbatim; the turn-end gate continues a turn that stops with steps open and stops at its cap; a silent rewrite of the plan is refused.
- **Finish Line:** a step marked done with a failing check stays open; a passing one closes.
- **Measured, live:** on a local small model first, then paid models, as the [maxims](maxims.md#agent-training) and the training rules say: violations of user prohibitions after compaction with and without the Guard and the pinned block; steps completed in order after compaction with and without the Plan Keeper; false refusals per hundred calls; the sentinels' added latency and tokens. The published baselines to compare against are 30% violations after compaction [[1]](#r1) [[2]](#r2).

## Open points

Questions this research leaves open, to define before or during development.

1. **When the Rule Writer runs.** On every user message (simple, one small call each) or only after a keyword pre-filter (cheaper, misses indirect phrasings such as "leave the remote alone"). Proposal: every message on paid models, pre-filter plus every message over a length on local ones; measure both.
2. **Rules that start before confirmation.** Proposal: a new rule enforces at once and is shown in the journal, since a wrong refusal costs one question and a missed one can cost a push. The alternative is a rule card the user confirms first, safer against misreadings, slower.
3. **Ambiguous prohibitions.** "Be careful with the database" is not a rule. Proposal: the Rule Writer writes nothing and the sentence stays an instruction (pinned by instruction-pins). Whether it should instead ask the user "Should I refuse every call that changes the database?" is open.
4. **Project scope.** Where project rules live (engine home keyed by folder, as proposed, or a checked-in file the agent cannot write) and how a user moves a session rule to project scope.
5. **Git hooks through `GIT_CONFIG_*`.** Needs a test on every git version LittleWhale supports and on Windows; how to chain the repository's own `core.hooksPath` when it is set; whether the sandbox can stop a command from unsetting the variables.
6. **Plan ledger and `todo_write`.** Extend `todo_write`'s schema (criteria, evidence, status-only changes) or add a separate `plan_update` tool and keep `todo_write` as it is for harnesses without Plan Keeper. Proposal: one tool; the plain todo list is the ledger with no criteria.
7. **Autoplanning trigger.** Step count (deterministic, proposed) or a model's judgement on the first message (earlier, can misfire). Measure.
8. **Drift on a small model.** Whether a small Plan Watcher judges drift well enough, or the deterministic file-and-command check alone is better. Measure before shipping the sentinel.
9. **Interaction with goal-mode and boards.** A board's team already has a ticket as its plan. Whether Plan Keeper reads the ticket as its goal and the team's own plan as steps, or stays off on boards.
10. **Subagents.** Whether a subagent inherits the lead's rules (proposed: yes, always; rules only tighten) and whether it gets its own ledger or a step of the lead's.
11. **The working agent itself.** Whether Smart Coder is a new agent or Mini Coder with the Smart modules on. Proposal: start from Mini Coder and the vendored coding presets, and decide by measurement.
12. **Names.** "Smart Harness", "sentinel", "Guard", "Plan Keeper", "Finish Line" are working names.

## References

1. <a id="r1"></a>Zhiqi Wang et al., "Lost in Context Compaction: When LLM Systems Drop Side Constraints", arXiv 2608.11242, 2026. <https://arxiv.org/abs/2608.11242>
2. <a id="r2"></a>Shiyang Chen, "Governance Decay: How Context Compaction Silently Erases Safety Constraints in Long-Horizon LLM Agents", arXiv 2606.22528, 2026. <https://arxiv.org/abs/2606.22528>
3. <a id="r3"></a>Felix Woolford and Keisuke Suzuki, "Wait... what was I doing? How Context Compaction Methods Shape a Coding Agent's Task Continuity", arXiv 2611.38421, 2026. <https://arxiv.org/abs/2611.38421>
4. <a id="r4"></a>Anthropic, "Claude Code auto mode", engineering blog, 2026. <https://www.anthropic.com/engineering/claude-code-auto-mode>
5. <a id="r5"></a>Claude Code issue "Feature Request: Reliable session state persistence across context compactions", and community write-ups of the `PreCompact` and `SessionStart` (`compact`) pattern. <https://github.com/anthropics/claude-code/issues/43733>
6. <a id="r6"></a>OpenAI, "Rules", Codex documentation. <https://developers.openai.com/codex/rules>
7. <a id="r7"></a>nobuo-miura, PolicyApprovalGate (MIT). <https://github.com/nobuo-miura/PolicyApprovalGate>
8. <a id="r8"></a>askalot-io, ltl-harness (MIT), and its PyPI package. <https://github.com/askalot-io/ltl-harness>, <https://pypi.org/project/ltl-harness/>
9. <a id="r9"></a>Lillian Tsai and Eugene Bagdasarian, "Contextual Agent Security: A Policy for Every Purpose" (Conseca), HotOS 2025, arXiv 2501.17070. <https://arxiv.org/abs/2501.17070>
10. <a id="r10"></a>"Extending the Formalism and Theoretical Foundations of Cryptography to AI", arXiv 2603.02590, 2026 (critique of Conseca and Progent). <https://arxiv.org/abs/2603.02590>
11. <a id="r11"></a>Tianneng Shi et al., "Progent: Programmable Privilege Control for LLM Agents", arXiv 2504.11703, 2025. <https://arxiv.org/abs/2504.11703>
12. <a id="r12"></a>Haoyu Wang, Christopher M. Poskitt, and Jun Sun, "AgentSpec: Customizable Runtime Enforcement for Safe and Reliable LLM Agents", ICSE 2026, arXiv 2503.18666. <https://arxiv.org/abs/2503.18666>
13. <a id="r13"></a>Edoardo Debenedetti et al., "Defeating Prompt Injections by Design" (CaMeL), arXiv 2503.18813, 2025. <https://arxiv.org/abs/2503.18813>
14. <a id="r14"></a>Justin Young, "Effective harnesses for long-running agents", Anthropic engineering blog, 2025-11-26. <https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents>
15. <a id="r15"></a>Prithvi Rajasekaran, "Harness design for long-running application development", Anthropic engineering blog, 2026. <https://www.anthropic.com/engineering/harness-design-long-running-apps>
16. <a id="r16"></a>Yichao Ji, "Context Engineering for AI Agents: Lessons from Building Manus", 2025-07-18. <https://manus.im/en/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus>
17. <a id="r17"></a>Kiro, "From chat to specs: a deep dive into AI-assisted development with Kiro". <https://kiro.dev/blog/from-chat-to-specs-deep-dive/>
18. <a id="r18"></a>Lutfi Eren Erdogan et al., "Plan-and-Act: Improving Planning of Agents for Long-Horizon Tasks", ICML 2025, arXiv 2503.09572. <https://arxiv.org/abs/2503.09572>
