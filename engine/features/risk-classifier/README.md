# risk-classifier

## What it does

Judges whether a tool call is high-risk, for the permission rules whose action is `classify` (the `auto` mode, and shells in the `off` mode). A high-risk call asks; another runs. No options.

## How it works

[`rule.mjs`](rule.mjs) judges a call from its tool's declaration. A shell command is split on its operators outside quotes, and high-risk when a command it runs is (privilege, destruction, processes and power, persistence, accounts, firewalls and mounts, remote access, containers), takes a destructive flag (recursive chmod, `find -delete` or `-exec` of a risky command, `curl -X DELETE`, an upload), pipes a download into an interpreter, or names a credential path. A call whose declared paths name a credential path is high-risk; a tool declared `readOnly` is not otherwise. An MCP tool (`mcp__<server>__<tool>`) is judged by its name's verbs and nouns, and fails closed on a name with no known verb; a tool nothing declares fails closed. [`plugin.mjs`](plugin.mjs) provides it as the `littlewhaleRiskClassifier` service. It judges the call it is given: the permission-rules feature gives it the call it decides, which for a [tool alias](../tool-aliases/README.md) is the target's call with the mapped arguments, so an alias is as risky as the call it makes.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070, `studio/backend/core/inference/tools.py`): the command lists, flags, forwarders, wrappers, the credential path expression, and the MCP name expressions, reduced.

## Limits

- Shell text is split, not parsed, unless the shell-command-policy feature is mounted, whose reader adds the commands inside substitutions and nested shells; variables, aliases, and functions are never expanded.
- Unsloth Studio's model review of a call and its Python classifier are not ported.
