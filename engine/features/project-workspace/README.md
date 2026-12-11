# project-workspace

## What it does

Says what "the project" is to a node. The environment's folder is the project's root. Each session works in a directory inside it: the folder itself at first, then wherever the client moves it with the `working-directory` command, never outside the folder or through a link that leads out. An agent whose `worktrees` option is on may move into a git worktree of the project with the worktrees family's tools.

## How to use it

One option, `worktrees` (toggle, per agent), off in every preset:

| Value | Effect |
|---|---|
| `true` | An agent that has `enter_worktree` may move into a git worktree, a checkout on a new branch under `.agents/worktrees/<name>`, and come back with `exit_worktree`, which keeps the branch |
| `false` | `enter_worktree` is refused; `exit_worktree` is never refused |

```js
options: { "project-workspace": { worktrees: false } },
agentOptions: { coder: { "project-workspace": { worktrees: true } } },
agents: [{ id: "coder", tools: ["read", "write", "enter_worktree", "exit_worktree"], … }]
```

The client reads and moves a session's directory ([api.md](../../docs/api.md#working-directory)):

```js
await node.command("working-directory", { session: node.session });                 // { session, directory }
await node.command("working-directory", { session: node.session, path: "site" });   // moves it to <folder>/site
```

The texts, from [`rule.mjs`](rule.mjs):

- a directory refused: `The working directory cannot be /etc: it is outside the environment's folder, /work/site. Choose a folder inside /work/site.`
- a folder that does not exist: `The working directory cannot be docs: no such folder exists. Create it first, or choose another.`
- a worktree refused, which the model reads: `enter_worktree was refused: this agent may not move into a git worktree here. Keep working in the current folder.`

Behaviors: `set-directory` (a session moved to a subfolder reads relative paths there), `outside-refused` (a directory outside the folder, or through a link leading out, is refused and nothing moves), `worktree-enter-exit` (with worktrees on, a branch and a checkout are made, writes land there, and leaving keeps the branch), `worktrees-off` (with worktrees off, `enter_worktree` is refused and no branch is made).

## How it works

[`rule.mjs`](rule.mjs) holds the plain functions: `checkDirectory` resolves a path as DeepSeek Harness's working-directory service does (relative to the session's current directory, `~` to the home folder), resolves its links with the function it is given, and accepts it only inside the folder (`isInside`, from the [environment](../environment/README.md) feature); `refusesWorktree` decides a call under the option. [`plugin.mjs`](plugin.mjs) is mounted at the root with the folder and each agent's options by preset ([`feature.mjs`](feature.mjs)):

| Hook or service | What it does |
|---|---|
| `littlewhale.command("working-directory")` | Reads the session's directory from DeepSeek Harness's `workingDirectory` service, or checks the new one with links resolved (`resolveLinks`, from the environment feature) and sets it through the service, which writes a `workspace-root/change` entry in the session's log and queues a notice for the model |
| `tools/pre-execute` | Denies `enter_worktree` for an agent whose `worktrees` is off |

The `working-directory` row of DeepSeek Harness's `sdk` profile stays as [compile/baseline.mjs](../../compile/baseline.mjs) sets it, with the environment as its default directory. The worktree tools themselves are the [worktrees](../../tools/worktrees/README.md) family's.

## What it took from which project

The working directory and its change notice are DeepSeek Harness's `dsh-working-directory` (MIT), and the worktrees its experimental `worktree` and `tool-worktree` (MIT). Refusing links that lead out of the project follows Unsloth Studio's project folders. The presets keep worktrees off as all three projects do by default: DeepSeek Harness's are experimental and in no profile, Kilo Code offers them only through its VS Code agent manager, and Unsloth Studio has none.

## Limits

- The [environment](../environment/README.md) feature resolves a relative path against the environment's folder, while the tools resolve it against the session's working directory. Inside a subfolder, a path that climbs (`../x`) is judged by the environment rule from the folder, not from the subfolder; a path that stays below the working directory is judged the same either way.
- A link created inside the folder after the session moved is not checked again; the OS sandbox still confines writes.
- The command moves one session only; it does not move the subagents that session already started.
- There are no extra roots besides the environment's folder and the temporary folders the sandbox allows.
