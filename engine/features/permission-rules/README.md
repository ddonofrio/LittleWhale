# permission-rules

## What it does

The rule table that decides, for every tool call of every agent, whether it runs, asks, is refused, or is left to the risk classifier.

## How to use it

| Option | Kind | Effect |
|---|---|---|
| `permissionRules` | rules, per agent | `{ permission, pattern, action }`, action `allow`, `ask`, `deny`, or `classify`. Read after the mode's table; the last match wins; no match asks |
| `sensitivePaths` | list | Globs a call always asks about, and never saves |
| `protectedPaths` | list | Globs an `always` answer never saves |
| `ignoreFiles` | list | Files at the top of the folder whose `.gitignore`-style lines are deny rules (`!` allows) |

```js
options: { "permission-rules": { permissionRules: [{ permission: "bash", pattern: "*", action: "allow" }, { permission: "bash", pattern: "rm *", action: "deny" }] } }
```

A permission is a tool id, `*`, or a name tools share: `edit` (write, edit, apply_patch), `bash` (bash, pwsh), `read` (MCP resources), `external_directory` (the environment feature's). A pattern matches what the call names, from its tool's declaration: paths relative to the folder, addresses, or a shell command's whole text (each command it runs, with the shell-command-policy feature); `*` is any text, `?` one character, a trailing ` *` is optional. A refusal reads Kilo Code's text, prefixed `Error:` by DeepSeek Harness, with the rules that decided. A permission whose last rule denies `*` hides its tools.

A tool a feature declares as another, such as a [tool alias](../tool-aliases/README.md), has that tool's permission: a call of it is decided as the call of that tool it makes, with the arguments that tool receives, and a rule names it by that tool's permission. A rule for `read` with the pattern `pages/secret.md` decides an alias of `read` whose template makes that path, and a rule that denies `read` for `*` hides the alias with `read`. A rule whose permission matches the alias's own name and not its target's permission (`open_page`, `open_*`) would decide none of its calls, so it is refused when the node opens, with a sentence naming the permission to write instead ([`aliasRuleText`](rule.mjs)).

## How it works

[`rule.mjs`](rule.mjs) decides from the rules, the call, and its declaration. [`feature.mjs`](feature.mjs) gives the plugin each agent's tools' declarations as compile hands them to every feature (`declarations(agent)`: its library tools' and those its features register, such as an alias's `{ as: { tool, arguments } }`), and refuses an agent's rule that names an alias by its own name ([`aliasRuleProblems`](rule.mjs)). [`plugin.mjs`](plugin.mjs) runs on `tools/pre-execute` at the root, after the environment feature: it reads the call as its declarations give it ([`callAsDeclared`](../../definition/arguments.mjs): an alias's call becomes its target's, with the mapped arguments), the mode's table from the permission-modes feature's service, the agent's rules, and the ignore files read when the node opened; a `classify` asks the risk classifier's service about that call (without it, the call asks); an ask is described to the approval-flow feature and goes to DeepSeek Harness's approval channel, after the other rules had their say. Refusals and asks are recorded in the session's log (`plugin:littlewhale/permission-rules`) with the tool called, the rules that decided, and the reason given (the denial text, or what the person asked to approve reads).

## What it took from which project

Kilo Code (MIT, commit 7c44bcc): the rule model, wildcard matching, last match wins, default ask, `edit` covering every file change, its defaults (the `kilo` preset), its protected config files, `.kilocodeignore`, and its texts. Unsloth Studio (AGPL-3.0, commit 2453070): sensitive paths that always ask. DeepSeek Harness: workspace-write allows everything (the `deepseek` preset).

## Limits

- A shell command is matched on its whole text unless the shell-command-policy feature is mounted; then each command the line runs (`echo a && rm b` is `echo a` and `rm b`) is matched on its own, and the strictest decision wins.
- An ignore file is read when the node opens.
