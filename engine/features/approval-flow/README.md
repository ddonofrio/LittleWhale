# approval-flow

## What it does

What happens when a permission rule asks the user about a tool call: the answers offered, how long an "always" lasts, how long an approval waits, what happens when nobody can answer, and what a rejection does.

## How to use it

| Option | Kind | Effect | Presets |
|---|---|---|---|
| `approvalChoices` | list | The answers offered: `once`, `always`, `reject`, `reject-with-feedback`, `allow-rest-full`. `reject` is always offered; `always` only when the asking rule has something to save | `littlewhale`, `kilo`: once, always, reject, reject-with-feedback; `deepseek`: once, reject; `unsloth`: once, reject, allow-rest-full |
| `alwaysScope` | select | How long an `always` lasts: `once`, `turn`, `environment` (every node in this folder), `engine` (every node of this engine). An answer may give its own `lasts` | `littlewhale` environment, `kilo` engine, others once |
| `approvalParkSeconds` | number, 10–3600 or no limit | When an unanswered approval expires | `littlewhale` 300, `unsloth` 3600, others no limit |
| `noAnswererBehavior` | select | With a client that does not answer approvals: `reject` the call, or `run-ungated` | `unsloth` run-ungated, others reject |
| `rejectEndsTurn` | toggle, per agent | A plain rejection of a lead agent's call ends its turn (`blocked`) | `littlewhale`, `kilo` on |
| `rejectCancelsPending` | toggle | A rejection rejects the other approvals waiting in the lead agent's tree (its subagents') | `littlewhale`, `kilo` on |
| `subagentApprovals` | select | A subagent's approval is asked of the user (`forward`) or refused (`reject`) | all forward |

The texts the model reads, from [`rules.mjs`](rules.mjs): Kilo Code's rejection (`The user rejected permission to use this specific tool call.`, or `… with the following feedback: <text>`), Unsloth Studio's expiry (`This tool call was not run: nobody answered the approval request in time.`), and the engine's own when nobody can answer.

The interaction's fields and the answer's shape are in [api.md](../../docs/api.md#approvals).

## How it works

[`plugin.mjs`](plugin.mjs) answers DeepSeek Harness's `approval/request` waterfall first, whichever rule asked. It lets through a call a saved approval covers, and otherwise asks the host over the bridge (`approval`), with what the asking rule described through the `littlewhaleApprovals` service (`describe(callId, { permission, patterns, always })`); the host turns it into an interaction and times it ([`host/approvals.mjs`](../../host/approvals.mjs)). An `always` saves the patterns ([`store.mjs`](store.mjs): in memory for a turn, else in `<home>/approvals/environments/<hash of the folder>.json` or `<home>/approvals/engine.json`) and allows the other waiting approvals they cover; a cascading rejection or a covering answer closes the others with the notification `approval-close`. On `tools/post-execute` a refused call's result becomes the text above. Answers are recorded in the session's log (`plugin:littlewhale/approval-flow`). Other rules learn whether saved approvals cover a call with `allows(agent, permission, subjects)`. A call that makes another on its behalf, as a [tool alias](../tool-aliases/README.md) runs its target, says so with `passOn(callId, madeCallId)`: when an answer allowed the first call, the second runs without asking if it asks the same (the same permission and what it names, or, when no rule described either, the same reason); a later call asks again.

## What it took from which project

Kilo Code (MIT, commit 7c44bcc): once/always/reject with feedback, always saving patterns, a rejection cascading and ending the turn, covered approvals resolving. Unsloth Studio (AGPL-3.0, commit 2453070): expiry and its text, allow the rest with full access, an unattended run that is not gated. DeepSeek Harness: the approval channel and its fail-closed outcome.

## Limits

- Environment approvals are kept in the engine's home, not in the environment folder, where an agent could write them.
- Approvals lasting a turn are kept in memory, and end with the agent's turn.
