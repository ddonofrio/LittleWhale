# environment-context

## What it does

Tells an agent where it works:

- **Environment facts.** The environment folder, as the only place to read and write files, and whether actions can be approved: in DeepSeek Harness's runtime context (a message after the history, sent again only when a fact changes) or in Kilo Code's `<env>` block in the system prompt, with the model, whether the folder is a git repository, and the platform.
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

| Style | Folder | Approvals answered | No one answers |
|---|---|---|---|
| `deepseek` | `Current DSH file policy: workspace-write. Any available operation … under the session workspace: "<folder>". …` | `Approval prompts are enabled in this session: …` | `Approval prompts are disabled in this session: …` |
| others | `Environment folder: "<folder>". Read and write files only inside it.` | `Some actions need the user's approval before they run; the user is asked.` | `No one can approve actions in this session: an action that needs approval is refused, so do not try it another way.` |

Whether approvals are answered is the host's `client.approvals`. A reference folder outside the environment stops the harness from opening, naming it. Under the `kilo` style references are listed in Kilo Code's `<available_references>` (those with a description, by name); otherwise as `Reference folders, to read when they help:` and one line each.

## How it works

[`plugin.mjs`](plugin.mjs) is mounted in each agent's preset. Runtime contexts are registered with DeepSeek Harness's prompt registry as `required`, so the baseline's suppression of optional runtime context leaves them; the agent loop folds them with the working directory into one `<system-reminder>` message and sends it again only when a text changes. The `<env>` block and the references are system-prompt sections in the `environment` and `references` slots of system-prompt-assembly. Per-message details are added in `agent/pre-step` as a second text part of each human message the step enters, before the message is logged.

## What it took from which project

- **DeepSeek Harness:** the runtime-context mechanism and the texts of the file policy (`packages/sandbox/sandbox-policy`) and the approval policy (`packages/interaction/user-approval`).
- **Kilo Code** (MIT, commit 7c44bcc): the `<env>` block (`kilocode/system-prompt.ts`), the references block (`session/system.ts`), and `<environment_details>` (`kilocode/editor-context.ts`), without the editor's open files.
- **Unsloth Studio:** none; its preset turns the facts off.

## Limits

- Kilo Code's details are ephemeral; here they are part of the logged message, so the log holds what the model read and later requests repeat it byte for byte.
- The `<env>` block leaves out Kilo Code's configuration lines and adds the environment-folder line.
- The approval sentence reflects whether the client answers approvals, not each permission mode's rules.
