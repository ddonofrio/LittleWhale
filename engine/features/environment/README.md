# environment

## What it does

The folder a node's agents work in, and what happens when a tool call reaches outside it.

## How to use it

One option, `outside` (select):

| Choice | Effect | Preset |
|---|---|---|
| `refuse` | The call is refused; the model reads a sentence naming the folder | `littlewhale` |
| `ask` | The user is asked, under the `external_directory` permission with the call's folder as the pattern (`/away/*`): with the approval-flow feature, an `always` answer saves that folder. A client that cannot answer approvals gets no interaction, and the call is refused | `kilo`, `unsloth` |
| `allow-reads` | Reads pass; writes are refused | `deepseek` |

```js
options: { environment: { outside: "ask" } }
```

The texts the model reads, from [`rule.mjs`](rule.mjs):

- refused: `read was refused: /etc/hosts is outside this agent's folder, /work/site. Use a path inside /work/site.`
- refused write under `allow-reads`: `edit was refused: /etc/hosts is outside this agent's folder, /work/site, where it may read but not write. Write inside /work/site.`
- asked: `read wants to reach /etc/hosts, outside the folder /work/site.` (the approval's reason)

Behaviors: `inside-allowed` (a call inside the folder runs without asking, under every value), `traversal-outside` (`sub/../../x` is outside), `link-resolved` (a path through a link pointing outside is outside), `glob-prefix` (`/etc/*` is outside), `declared-paths` (every declared path argument, such as each of `present`'s `files[].path`), `shell-workdir` (a shell's working folder), `before-rules` (refused even when every permission rule allows), `always-folder` (an `always` answer saves the folder).

## How it works

[`rule.mjs`](rule.mjs) is a plain function of the tool, its arguments, its declaration, the folder, and the option. It reads the paths a call names from what its tool declares (`paths`; [architecture.md](../../docs/architecture.md#compile)), resolves relative paths against the folder and `~` against the home folder, and decides `allow`, `deny`, or `ask`; `allow-reads` lets through the tools declared `readOnly`. [`plugin.mjs`](plugin.mjs) resolves links in each path (the real path of its deepest existing part) and applies the rule on `tools/pre-execute` at the root, first of the permission rules: a call refused here is refused whatever they say. An `ask` lets the other rules refuse first, passes when the approval-flow feature's saved approvals cover the folder, and otherwise describes the call to that feature and goes through DeepSeek Harness's approval channel, which the host turns into an interaction. The folder is the environment's real path, as the tools resolve it. A call of a [tool alias](../tool-aliases/README.md) is judged as the call of its target it makes, with the mapped arguments ([`callAsDeclared`](../../definition/arguments.mjs), from each agent's tool declarations that compile gives the feature by preset, `declarations(agent)`): an alias of `read` whose template makes a path outside the folder is refused, or asked about, with `read`'s sentence.

## What it took from which project

The values reproduce DeepSeek Harness's workspace-write sandbox (reads anywhere, writes inside the workspace), Kilo Code's external-directory permission (ask), and Unsloth Studio's tool approval (ask).

## Limits

- A tool that declares no path is allowed and left to the sandbox; a shell command's own text is not read for paths, only its working folder.
- A link created between the check and the call is not seen.
