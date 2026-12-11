# lifecycle-hooks

## What it does

Runs commands a user attaches to moments of a run: a session's start, a prompt reaching the agent, before and after a tool call, a turn about to end, and a subagent's start and end. A hook may block a prompt or a tool call, ask the user about a call, add context the model reads, or keep a turn going one more step. Hooks come only from the harness's options; a hook file in the project runs only when the options list it.

## How to use it

| Option | Kind | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|
| `hooks` | rules, per agent: `event`, `matcher`, `command`, `timeoutSeconds` (1 to 3600) | [] | [] | [] | [] |
| `hookFormat` | select `claude-code` \| `codex` | `claude-code` | `claude-code` | `claude-code` | `claude-code` |
| `hookFiles` (advanced) | list of up to 16 paths | [] | [] | [] | [] |

```js
options: {
  "lifecycle-hooks": {
    hooks: [
      { event: "PreToolUse", matcher: "bash", command: "./checks/no-rm.sh", timeoutSeconds: 10 },
      { event: "Stop", matcher: "", command: "npm test --silent >&2 || exit 2", timeoutSeconds: 300 },
    ],
    hookFiles: [".claude/settings.json"],
  },
},
agentOptions: { reviewer: { "lifecycle-hooks": { hooks: [] } } },
```

- **`event`**: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `Stop`, `SubagentStart`, `SubagentStop`. The `codex` format has no subagent events; rows naming them do not run, and the node's notes say so.
- **`matcher`**: for tool events, the tool's library id (`bash`), ids joined by `|`, or a regular expression; empty matches every tool. `SessionStart` matches the start's source; `UserPromptSubmit` and `Stop` ignore it.
- **`command`**: a shell command. It reads the event as JSON on stdin, in the format's shape, and answers as that tool's hooks do: exit code 2 blocks with stderr as the reason; JSON on stdout may give a decision (`{"decision":"block"}`, or for `PreToolUse` `hookSpecificOutput.permissionDecision` `deny` or `ask`) or `additionalContext`.
- **`timeoutSeconds`**: a command still running then is stopped, and the run goes on as if it had not blocked.
- **`hookFiles`**: a Claude Code `hooks.json` or settings file (its `hooks` key), or a Codex `hooks.json`, in the hook format; relative paths are inside the environment. Their hooks run after the rows. A file that cannot be read is skipped with a notice: `The hook file /work/site/missing.json was not loaded: it does not exist. Its hooks do not run.`

What the model reads, in DeepSeek Harness's words: a refused call's result is `Error: blocked by PreToolUse hook`, or the hook's reason; a blocking Stop hook steers the next step with `continue: blocked by Stop hook`; a blocked prompt sends nothing and the turn ends `blocked`. A `PreToolUse` `ask` becomes an approval interaction.

Behaviors: `pre-tool-deny`, `pre-tool-ask`, `post-tool-context`, `stop-continues`, `prompt-blocked`, `session-start-context`, `logged-pairs` (each run writes `hook/invoked` then `hook/result` to the session log), `timeout-proceeds`, `project-not-loaded`.

## How it works

[`rules.mjs`](rules.mjs) turns the rows into a hook config, one matcher group per row (`configOfRows`), merges listed files after it (`mergeConfigs`), and words the notes. [`feature.mjs`](feature.mjs) mounts [`plugin.mjs`](plugin.mjs) once at the root when every agent has the same hooks, and otherwise in the preset of each agent that has some. The plugin reads the listed files, writes the merged config to `<engine home>/nodes/<node>/lifecycle-hooks/<preset or all-agents>.json`, outside the environment where an agent could change it, and loads DeepSeek Harness's bridge for the format on it as a child plugin: `hooks-claude-code` or `hooks-codex` (`vendor/deepseek/packages/experimental/`). The bridge listens on `agent/created`, `agent/pre-step`, `tools/pre-execute`, `tools/post-execute`, `agent/turn-stopping`, and `subagent/start|end`, and runs each hook through the `shell` service, in the session's working folder: with the os-sandbox feature mounted the hook process runs under its launcher, in the environment process-environment builds, like the agent's own commands. A notice about a hook file waits for the first session log entry, since a client listens only once the node has opened.

## What it took from which project

The bridges, the payloads, the decision fold (`deny > ask > allow`), and every text the model reads are DeepSeek Harness's (MIT), which model Claude Code's and Codex's hook formats. The events offered are those the bridges run. Kilo Code's hooks are JavaScript plugins run in its own process, with another interface; they are not reproduced, and the `kilo` preset has no hooks.

## Limits

- **No custom tool files, no extra plugins.** Kilo Code also loads tools from `.kilo/tool/*.ts` and plugins from its folders. A tool found in a folder when the node runs cannot be offered: an agent's tool surface is fixed when the definition is compiled, and compiling reads no file. A plugin row taken from a definition would run any code inside the runtime. Neither is offered.
- When agents' hooks differ, each agent's hooks are mounted in its preset, which an agent joins after its session started: their `SessionStart` hooks do not run for the lead. Hooks every agent shares are mounted at the root, where they do.
- The bridges' own limits hold: `SessionStart` runs beside the session's start, so its context can miss the first request; `PreToolUse` `allow` does not pre-approve and `updatedInput` is ignored; `PostToolUse` cannot replace the tool's output; a Stop hook that always blocks keeps the turn going until the step limit (a hook must stop blocking by itself); `transcript_path` is always empty.
- The `codex` format's payloads name the first agent's model when the hooks are mounted at the root.
