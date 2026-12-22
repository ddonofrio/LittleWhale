# approval-flow

## What it does

What happens when a rule asks about a tool call: who decides it, the user or the agents themselves, and, when the user does, the answers offered, how long an "always" lasts, how long an approval waits, what happens when nobody can answer, and what a rejection does.

## How to use it

| Option | Kind | Effect | Presets |
|---|---|---|---|
| `approvalsDecidedBy` | select | Who decides: `user`, or `agents` ([below](#when-the-agents-decide)), with which no person is ever asked and the other options do nothing | all user |
| `approvalChoices` | list | The answers offered: `once`, `always`, `reject`, `reject-with-feedback`, `allow-rest-full`. `reject` is always offered; `always` only when the asking rule has something to save | `littlewhale`, `kilo`: once, always, reject, reject-with-feedback; `deepseek`: once, reject; `unsloth`: once, reject, allow-rest-full |
| `alwaysScope` | select | How long an `always` lasts: `once`, `turn`, `environment` (every node in this folder), `engine` (every node of this engine). An answer may give its own `lasts` | `littlewhale` environment, `kilo` engine, others once |
| `approvalParkSeconds` | number, 10–3600 or no limit | When an unanswered approval expires | `littlewhale` 300, `unsloth` 3600, others no limit |
| `noAnswererBehavior` | select | With a client that does not answer approvals: `reject` the call, or `run-ungated` | `unsloth` run-ungated, others reject |
| `rejectEndsTurn` | toggle, per agent | A plain rejection of a lead agent's call ends its turn (`blocked`) | `littlewhale`, `kilo` on |
| `rejectCancelsPending` | toggle | A rejection rejects the other approvals waiting in the lead agent's tree (its subagents') | `littlewhale`, `kilo` on |
| `subagentApprovals` | select | A subagent's approval is asked of the user (`forward`) or refused (`reject`) | all forward |

### When the agents decide

`approvalsDecidedBy: "agents"` is for work with nobody there: an approval is never put to a person, never waits for one, and reaches no client.

- **A subagent's call** is put to the agent that launched it, at any depth. That agent knows what it asked for, so it judges ([maxim 6](../../../docs/maxims.md#the-one-who-asked-judges)): it allows the call, which runs this once, or refuses it with a line the subagent reads (`This tool call was not run: the agent that launched you refused it. It says: <why>`).
- **A lead agent's own call** runs at once: above it there is only the absent user.
- **When the launching agent cannot be reached** (its model's request fails in a way that waiting does not cure, gives no answer in five minutes, not counting the time its provider is away, or decides nothing after one correction), the call is refused, and the subagent is told to do it another way or to go on with what it has and say what is missing.

What a rule refuses is refused as ever: this decides only what would ask. It decides whatever asks, since every ask goes through DeepSeek Harness's approval service: the permission modes, rules and sensitive paths, the risk classifier, the environment, the shell command policy's plain `rm`, the OS sandbox's git and escalation asks, repeated calls, MCP servers, skills a message mentions, hooks, and the browser's and the computer's own. A question an agent puts to the user on purpose (`ask_user_question`, a plan or a research plan to approve) is no approval and goes to the user as before: turn those tools off for unattended work.

Each decision is a record of the asking agent's log and a notice in the run's journal: who asked, which call, who decided, and why.

The texts the model reads, from [`rules.mjs`](rules.mjs): Kilo Code's rejection (`The user rejected permission to use this specific tool call.`, or `… with the following feedback: <text>`), Unsloth Studio's expiry (`This tool call was not run: nobody answered the approval request in time.`), and the engine's own when nobody can answer. What the agents read when they decide is in [`parent-question.mjs`](parent-question.mjs).

The interaction's fields and the answer's shape are in [api.md](../../docs/api.md#approvals).

## How it works

[`plugin.mjs`](plugin.mjs) answers DeepSeek Harness's `approval/request` waterfall first, whichever rule asked. It lets through a call a saved approval covers, and otherwise asks the host over the bridge (`approval`), with what the asking rule described through the `littlewhaleApprovals` service (`describe(callId, { permission, patterns, always })`); the host turns it into an interaction and times it ([`host/approvals.mjs`](../../host/approvals.mjs)). An `always` saves the patterns ([`store.mjs`](store.mjs): in memory for a turn, else in `<home>/approvals/environments/<hash of the folder>.json` or `<home>/approvals/engine.json`) and allows the other waiting approvals they cover; a cascading rejection or a covering answer closes the others with the notification `approval-close`. On `tools/post-execute` a refused call's result becomes the text above. Answers are recorded in the session's log (`plugin:littlewhale/approval-flow`). Other rules learn whether saved approvals cover a call with `allows(agent, permission, subjects)`. A call that makes another on its behalf, as a [tool alias](../tool-aliases/README.md) runs its target, says so with `passOn(callId, madeCallId)`: when an answer allowed the first call, the second runs without asking if it asks the same (the same permission and what it names, or, when no rule described either, the same reason); a later call asks again.

When the agents decide, the plugin answers before it reaches the host. [`parent.mjs`](parent.mjs) sends the launching agent's own model, with its reasoning effort, a side request labelled `approval` with two tools, `allow_call` and `refuse_call`, each with a `why`. It holds four things: that agent's part in this ([`parent-question.mjs`](parent-question.mjs)); what the subagent was asked, at most 12,000 characters; the call, each argument cut in its middle past 3,000; and the reason the rule gave. It does not hold the launching agent's conversation. The subagent works from its brief alone, so the brief is what the call is judged against; the whole conversation would be read again at each question, on a server that may keep the prompt of one conversation only, and a judge that carries earlier history drifts toward it ([maxim 7](../../../docs/maxims.md#the-attention-snapshot), and the evidence against it there). The launching agent's session gets nothing of the question: it goes on waiting for its subagent, or working if it launched it in the background. The request goes out under the subagent's session, held at its call, since request fields are kept by session and the launching agent may have a request of its own under way. Its tokens are counted with the subagent's.

What a subagent was asked is kept from its creation, since a compaction may cut it from its context, and the arguments of a call from `tools/pre-execute`, since an approval request names only the call. A tool that asks from its own body (the browser, the computer, a sandbox escalation) would say that the user declined, so a call the launching agent did not allow gets that agent's words as its whole result.

## What it took from which project

Kilo Code (MIT, commit 7c44bcc): once/always/reject with feedback, always saving patterns, a rejection cascading and ending the turn, covered approvals resolving. Unsloth Studio (AGPL-3.0, commit 2453070): expiry and its text, allow the rest with full access, an unattended run that is not gated. LittleWhale's own: approvals the agents decide. DeepSeek Harness: the approval channel and its fail-closed outcome.

## Limits

- Environment approvals are kept in the engine's home, not in the environment folder, where an agent could write them.
- Approvals lasting a turn are kept in memory, and end with the agent's turn.
- When the agents decide, an allowed call is allowed once: the same call asks again, with another request. Approvals the user saved earlier for the folder or the engine still let calls through without asking.
- A lead's own call that needs approval always runs, so give such a harness an OS sandbox and let its rules refuse what must not happen.
- The same line is shown once in a run's journal, however often the same call is decided the same way; the trace has every decision.
