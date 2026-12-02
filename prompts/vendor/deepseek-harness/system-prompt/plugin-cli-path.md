---
name: Plugin CLI path
source: packages/connector/cli-account/src/context.ts:29, packages/connector/cli-account/src/context.ts:60, packages/connector/cli-account/src/index.ts:91
kind: context
used: Registered as required runtime context `<name>:cli` (order PLUGIN_CLIS, 220) by the cli-account service for each app plugin that ships a CLI (e.g. `feishu:cli`); renders while the CLI is installed, and stays even when optional runtime context is disabled.
---

## On POSIX hosts

{{product}} CLI: run `{{program}}` by its absolute path {{JSON.stringify(executable)}}; the bare name may resolve to another installation or to none.

When the plugin's skill has scripts, a second line follows:

Scripts in the {{product}} skill call `{{program}}` by name; prefix only the commands that run them with PATH={{JSON.stringify(executableDir + ":$PATH")}}, and never export PATH or run `{{program}}` by name yourself.

## On Windows hosts

{{product}} CLI: run `{{program}}` by its absolute path with the call operator, & {{pwshLiteral(executable)}}; the bare name may resolve to another installation or to none.

When the plugin's skill has scripts, a second line follows:

Scripts in the {{product}} skill call `{{program}}` by name; start only the commands that run them with $env:PATH = {{pwshLiteral(executableDir + ";")}} + $env:PATH, and never run `{{program}}` by name yourself.

## When the CLI is not installed

The context renders empty text.

## Placeholders

{{product}}: product name, e.g. `Feishu`.
{{program}}: the name the CLI's guides and skills run it by.
{{JSON.stringify(executable)}}: JSON-quoted absolute path of the executable.
{{executableDir}}: the executable's directory.
{{pwshLiteral(...)}}: the value as a PowerShell single-quoted literal (embedded quotes doubled).
