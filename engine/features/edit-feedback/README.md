# edit-feedback

## What it does

After a tool changes a file, formatters may run on it, and a language server's errors for it are added to the tool's result, so a model sees its own mistake at once instead of a turn later.

## How to use it

| Option | Kind | Effect | `littlewhale` | `deepseek` | `kilo` | `unsloth` |
|---|---|---|---|---|---|---|
| `formatAfterEdit` | select, per agent | `off`; `detected`: the built-in formatters whose program (and project file) are found; `custom`: the `formatters` rows | off | off | off | off |
| `formatters` | rules `{ name, command, extensions, env }` | Formatters for `custom`; `$FILE` in `command` is the file's path; `env` holds `NAME=value` | [] | [] | [] | [] |
| `diagnosticsAfterEdit` | toggle, per agent | Add the language server's errors to the result | on | off | off | off |
| `languageServers` | rules `{ id, command, args, extensions, env }` | Servers besides the built-ins found on the PATH; a row with a built-in's id replaces it | [] | [] | [] | [] |
| `maxDiagnosticsPerFile` (advanced) | number 1–200, per agent | Errors shown per file; the rest are counted | 20 | 20 | 20 | 20 |
| `maxOtherFiles` (advanced) | number 0–50, per agent | Other files whose errors a `write` shows | 3 | 5 | 5 | 5 |

```js
options: {
  "edit-feedback": {
    diagnosticsAfterEdit: true,
    formatAfterEdit: "custom",
    formatters: [{ name: "prettier", command: ["npx", "prettier", "--write", "$FILE"], extensions: [".ts"], env: [] }],
    languageServers: [{ id: "lua", command: "lua-language-server", args: [], extensions: [".lua"], env: [] }],
  },
},
```

The built-in servers are the lsp family's ([`tools/lsp/family.mjs`](../../tools/lsp/family.mjs), `SERVERS`): `typescript-language-server`, `pyright-langserver`, `gopls`, `rust-analyzer`, `clangd`, each used when its program is on the PATH. The built-in formatters are a subset of Kilo Code's ([`rules.mjs`](rules.mjs), `BUILT_IN_FORMATTERS`): gofmt, mix, prettier (a `package.json` that depends on it, and its `node_modules/.bin` program), biome (a `biome.json`), zig, clang-format (a `.clang-format`), ktlint, ruff (a `ruff.toml` or `[tool.ruff]`), rubocop, dart, terraform, gleam, shfmt, nixfmt, rustfmt.

What the model reads after the tool's own text, in Kilo Code's words:

```
The file /work/a.ts has been updated successfully.

LSP errors detected in this file, please fix:
<diagnostics file="/work/a.ts">
ERROR [3:5] Cannot find name 'x'.
... and 2 more
</diagnostics>
```

After `write`, other files the server reports errors for follow under `LSP errors detected in other files:`; after `apply_patch`, each changed file's errors come under `LSP errors detected in <relative path>, please fix:`. Only errors are shown, never warnings, information, or hints.

Behaviors: `errors-after-edit`, `errors-capped` (25 errors show 20 and `... and 5 more`), `other-files` (at most `maxOtherFiles`), `no-server` (a file no server reads gets the plain result, without waiting), `formatted-on-disk` (a `custom` formatter rewrites the file after the tool).

## How it works

[`feature.mjs`](feature.mjs) mounts [`plugin.mjs`](plugin.mjs) at the root, only when some agent formats or reads diagnostics, with each agent's values by preset id and the tools that change files: those whose family declares paths, is not `readOnly`, and declares no command ([`changingTools`](rules.mjs)), so `write`, `edit`, and `apply_patch` of the files family.

On `tools/post-execute`, after the listeners inside it, a successful call's changed files (apply_patch's `affectedPaths`, else the declared path arguments) are formatted, one formatter after another ([`formatter.mjs`](formatter.mjs)), then given to the language servers that read their extension ([`lsp-client.mjs`](lsp-client.mjs)): opened (`didOpen`) or changed (`didChange`), after which the plugin waits for the server's pushed errors (150 ms of quiet after a push, at most 5 s) or, for a server that offers it, asks for them (`textDocument/diagnostic`, at most 3 s). The text from [`feedbackText`](rules.mjs) is appended to the result's last text block. Each server starts at its first file and stops with the plugin; one that cannot start is not tried again and gives nothing.

Formatters and servers start in the environment's folder with the runtime's environment less credential-shaped variables ([`scrubbedEnv`](rules.mjs), process-environment's `isWithheld`), plus the row's `env`. A formatter is stopped after `FORMAT_TIMEOUT_MS` (60 s).

The tests use [`e2e/diag-server.mjs`](e2e/diag-server.mjs), a small server that reports errors by markers in a file's text, and [`e2e/fake-format.mjs`](e2e/fake-format.mjs), a formatter that marks the files it ran on, both given through the options; [`e2e/detected.e2e.mjs`](e2e/detected.e2e.mjs) puts the formatter on the PATH as `shfmt`.

## What it took from which project

Kilo Code (MIT, commit 7c44bcc):

- `packages/opencode/src/lsp/diagnostic.ts`: `pretty`, `report`, `MAX_PER_FILE`, the `... and N more` line;
- `src/tool/write.ts`, `edit.ts`, `apply_patch.ts`: the three introducing texts and `MAX_PROJECT_DIAGNOSTICS_FILES`;
- `src/lsp/client.ts`: the initialize request, the document notifications, the push and pull caches, `waitForFreshPush`, the document pull, and the timings (150 ms, 5 s, 3 s, 45 s);
- `src/format/formatter.ts` and `format/index.ts`: a subset of the built-in formatters, `$FILE`, every matching formatter run in turn, failures logged.

The table of built-in servers is the lsp family's. DeepSeek Harness's `lsp-stdio` host is not used: it ignores every notification a server sends, diagnostics included (`packages/lsp/lsp-stdio/src/connection.ts`).

## Limits

- Formatters and servers are started by the plugin itself, not through DeepSeek Harness's shell, so the os-sandbox and process-environment features do not confine them: they run with the runtime's own rights, credentials removed.
- DeepSeek Harness's tools do not return a diff, so nothing is recomputed after formatting; the model is not told the file was reformatted, which is why `formatAfterEdit` is off in every preset.
- Only Kilo Code's built-in formatters that need no other probe are ported (not oxfmt, air, uv, standardrb, htmlbeautifier, ocamlformat, latexindent, pint); of its 38 servers, only the lsp family's five are built in.
- Kilo Code's dynamic pull registrations and workspace-wide pulls are not ported; a server that only answers those gives no errors.
- A server's errors for other files are those it pushed while the plugin waited; a server that checks other files later is not waited for.
- Paths in the diagnostics blocks are absolute, as Kilo Code writes them.
