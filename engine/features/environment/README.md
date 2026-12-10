# environment

## What it does

The folder a node's agents work in, and what happens when a tool call reaches outside it.

## How to use it

One option, `outside` (select):

| Choice | Effect | Preset |
|---|---|---|
| `refuse` | The call is refused; the model reads a sentence naming the folder | `littlewhale` |
| `ask` | The user is asked: allowed once, or refused. A client that cannot answer approvals gets no interaction, and the call is refused | `kilo`, `unsloth` |
| `allow-reads` | Reads pass; writes are refused | `deepseek` |

```js
options: { environment: { outside: "ask" } }
```

The texts the model reads, from [`rule.mjs`](rule.mjs):

- refused: `read was refused: /etc/hosts is outside this agent's folder, /work/site. Use a path inside /work/site.`
- refused write under `allow-reads`: `edit was refused: /etc/hosts is outside this agent's folder, /work/site, where it may read but not write. Write inside /work/site.`
- asked: `read wants to reach /etc/hosts, outside the folder /work/site.` (the approval's reason)

Behavior `inside-allowed`: a call inside the folder runs without asking, under every value.

## How it works

[`rule.mjs`](rule.mjs) is a plain function of the tool, its arguments, the folder, and the option. It knows the file tools' path parameters (`file_path`; `path` and an absolute `pattern` prefix for `glob` and `grep`; the `*** Add/Update/Delete File:` and `*** Move to:` lines of `apply_patch`), resolves relative paths against the folder and `~` against the home folder, and decides `allow`, `deny`, or `ask`. [`plugin.mjs`](plugin.mjs) applies it on `tools/pre-execute` at the root; an `ask` goes through DeepSeek Harness's approval channel, which the host turns into an interaction. The folder is the environment's real path, as the tools resolve it.

## What it took from which project

The values reproduce DeepSeek Harness's workspace-write sandbox (reads anywhere, writes inside the workspace), Kilo Code's external-directory permission (ask), and Unsloth Studio's tool approval (ask).

## Limits

- A tool the rule does not know (none yet besides the files family) is allowed and left to the sandbox.
- Paths are compared without resolving links: a link inside the folder that points outside is inside for the rule (the sandbox still fences writes), and a path written through a link to the folder is outside.
- `ask` answers once; `always` is answered as once by the host.
