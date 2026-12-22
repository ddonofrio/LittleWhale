# environment-context

## What it does

Tells an agent where it works:

- **Environment facts.** The environment folder, as the only place to read and write files, what the agent's commands, and those of the agents it may launch, may write and reach when the operating system confines them, and who approves its actions: in DeepSeek Harness's runtime context (a message after the history, sent again only when a fact changes) or in Kilo Code's `<env>` block in the system prompt, with the model, whether the folder is a git repository, and the platform.
- **Reference folders.** Folders inside the environment the agents may read, listed in the system prompt.
- **Per-message details.** Kilo Code's `<environment_details>` (the time a message was sent, the working directory, the environment folder) closing each user message.

The working directory itself is always sent by DeepSeek Harness's agent loop; this feature does not repeat it.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `environmentBlock` (per agent) | select `runtime-context` \| `system-env` \| `off` | `runtime-context` | `runtime-context` | `system-env` | `off` |
| `perMessageDetails` (per agent, advanced) | toggle | off | off | on | off |
| `references` | rules `{ name, path, description }`, up to 32 | none | none | none | none |

```js
options: { "environment-context": { environmentBlock: "runtime-context", perMessageDetails: false, references: [{ name: "docs", path: "docs", description: "The product manual." }] } }
```

The texts, from [`texts.mjs`](texts.mjs), by the agent's `promptStyle`:

| Style | Folder | The user is asked | The launching agent is asked | No one answers | Nothing asks |
|---|---|---|---|---|---|
| `deepseek` | `Current DSH file policy: workspace-write. Any available operation … under the session workspace: "<folder>". …` | `Approval prompts are enabled in this session: …` | as when the user is asked | `Approval prompts are disabled in this session: …` | as when the client answers, or does not |
| others | `Environment folder: "<folder>". Read and write files only inside it.` | `Some actions need the user's approval before they run; the user is asked.` | `Some actions need approval before they run; the agent that launched you allows or refuses them.` | `No one can approve actions in this session: an action that needs approval is refused, so do not try it another way.` | `Your actions wait for nobody's approval: each one runs, or is refused with the reason.` |

**Who approves.** [`approvals.mjs`](approvals.mjs) decides it for the agent as it is at that moment. `asksByMode` says, for each permission mode, whether any call of the agent can ask: by its permission rules, or by a feature that asks itself (sensitive paths, a path outside the folder, wider sandbox access, a plain `rm` among the blocked commands (only in a call without OS isolation under `commandBlocklist`'s `uncontained`), MCP servers, the browser's sites and history, the computer, repeated calls, hooks). `approverOf` is the one function that then chooses between the user, the agent that launched a subagent (approval-flow's `approvalsDecidedBy` is `agents`; a lead's own call then runs, so nothing asks), nobody (the host's `client.approvals` is off, or the agent is a subagent and approval-flow refuses subagents' approvals), and nothing that asks; an option that sends approvals elsewhere adds its case there and its words to `APPROVAL_TEXTS`.

**What the commands reach.** An agent that has a shell, whose commands run under OS isolation ([os-sandbox](../os-sandbox/README.md)), also reads, in every style but `deepseek`:

| When | Text |
|---|---|
| Always | `Your commands run in a sandbox: they write only inside the environment folder, and their temporary files go in $TMPDIR, not /tmp.` |
| [network-egress](../network-egress/README.md)'s `shellNetwork` is `public-only`, under Seatbelt | `They reach the internet, but no address of this computer (localhost, 127.0.0.1) or its network.`, and, with `browser_navigate`, `The project's own server opens with browser_navigate.` |
| `allowlist` | `On the network they reach only <hosts>.` |
| `deny`, or no host listed | `They have no network.` |

Under `allow` nothing is said of the network. An agent without a shell, or whose commands nothing confines, reads nothing of this about its own commands.

An agent that is offered `subagent`, and may launch agents whose commands are confined, is told of theirs as well, since it says in a brief where a command writes: `The commands of the agents you launch run in a sandbox: they write only inside the environment folder, and their temporary files go in $TMPDIR, not /tmp.`, with the sentence on the network when it is the same for all of them; or `The commands of the agents you launch run in the same sandbox.` after its own, when they reach what its own do.

A reference folder outside the environment stops the harness from opening, naming it. Under the `kilo` style references are listed in Kilo Code's `<available_references>` (those with a description, by name); otherwise as `Reference folders, to read when they help:` and one line each.

## How it works

[`plugin.mjs`](plugin.mjs) is mounted in each agent's preset. Runtime contexts are registered with DeepSeek Harness's prompt registry as `required`, so the baseline's suppression of optional runtime context leaves them; the agent loop folds them with the working directory into one `<system-reminder>` message and sends it again only when a text changes. The texts on commands and approvals are worked out at each request from the agent's tools, its session's permission mode, and the sandbox's launch plan, so a mode the client changes is told at the next one. The `<env>` block and the references are system-prompt sections in the `environment` and `references` slots of system-prompt-assembly. Per-message details are added in `agent/pre-step` as a second text part of each human message the step enters, before the message is logged.

## What it took from which project

- **DeepSeek Harness:** the runtime-context mechanism and the texts of the file policy (`packages/sandbox/sandbox-policy`) and the approval policy (`packages/interaction/user-approval`).
- **Kilo Code** (MIT, commit 7c44bcc): the `<env>` block (`kilocode/system-prompt.ts`), the references block (`session/system.ts`), and `<environment_details>` (`kilocode/editor-context.ts`), without the editor's open files.
- **Unsloth Studio:** none; its preset turns the facts off.

## Limits

- Kilo Code's details are ephemeral; here they are part of the logged message, so the log holds what the model read and later requests repeat it byte for byte.
- The `<env>` block leaves out Kilo Code's configuration lines and adds the environment-folder line.
- `asksByMode` holds a line for each feature that asks about a call itself: a new one adds its own there, or its agents are told that nothing asks.
- The `<env>` block and DeepSeek Harness's words say nothing of what commands reach.
