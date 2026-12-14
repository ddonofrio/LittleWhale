# Developing the engine

How to change the engine's code: the rules every file under `engine/` follows, its tests, its documents, and the steps for adding a feature or a tool family. They exist so that modules written by different people read as one codebase and can be tested, documented, and replaced one at a time. [Architecture](docs/architecture.md) explains how the pieces fit; this page says how to write one. The change itself, its development-log entry, and its pull request follow the repository's [DEVELOPMENT.md](../DEVELOPMENT.md).

## Commands

Run them at the repository root. `npm test` runs the unit tests, `npm run test:e2e` the end-to-end tests on the scripted model (`LITTLEWHALE_E2E=live` or `all` adds the live ones), `npm run test:e2e:coverage` checks that every equivalence class has a test, and `npm run docs` writes the generated documents again after a feature or a tool changes.

## Code

- **Plain ES modules, no build step.** Files are `.mjs`. A file the browser also loads is `.js` and imports nothing from Node. The engine runs on the Node version in the root `package.json` and uses Node's built-in modules.
- **No new dependencies without a decision.** A module that needs a package says which one and why in its README, and the package is added in the same change that records the decision in [architecture.md](docs/architecture.md#dependencies). Packages already installed under `vendor/deepseek/node_modules` are imported through [`runtime/dsh.mjs`](runtime/dsh.mjs), never by a path of their own.
- **One job per module.** A file starts with a comment that says, in sentences, what the module is and what it does not do. If the comment needs "and also", split the file.
- **Logic apart from glue.** Rules, parsers, and decisions are plain functions that take values and return values. Cordis plugins, file access, processes, and network calls live in thin files that call them. A rule must be testable without starting a runtime.
- **No module-level state in plugins.** Cordis may run a plugin's `apply` many times. Keep state in the closure of `apply`, key it by agent id, and drop it on `agent/disposed`.
- **Nothing on stdout inside the runtime.** Stdout carries the SDK protocol. Report through the bridge or write to stderr.
- **Types as JSDoc.** Every export has a JSDoc block: one sentence on what it is for, then `@param` and `@returns` with types. Shapes shared by several files are `@typedef`s in the module's `types.mjs`.
- **Errors a reader can act on.** An error message says what is wrong and what to do about it. A failure a model will read is a sentence addressed to the model that says what to do next.
- **Text a model reads is data.** Notices, nudges, reminders, and refusals are named constants (or small functions) at the top of their module, each with a comment on when it is sent. Tests assert the exact text.
- **Limits have names.** A number that shapes behavior is an option of the feature, or a named constant with a comment giving its reason and its source.
- **Style.** Two spaces, double quotes, semicolons, trailing commas in multi-line literals. Lines may run long when breaking them would hurt reading. Follow the file you are in.

## Vendored code

The engine reuses DeepSeek Harness (`vendor/deepseek`), Kilo Code (`vendor/kilo`), and Unsloth Studio (`vendor/unsloth`).

- Do not edit a vendored tree to make engine code work. If a vendored behavior blocks you, stop and report it with the file and line.
- Code ported from Kilo Code or Unsloth Studio keeps a header naming the source file, its commit, and its license, and the module's README lists what was ported. Kilo Code is MIT; Unsloth Studio is AGPL-3.0, as the engine is.
- Do not use APIs DeepSeek Harness marks `@deprecated`. The session log is read through `session.surface`, `deriveMessages()`, and projections.
- Engine records in a session log are written with `appendPluginRecord` under a `plugin:littlewhale/…` type, so a session stays readable on resume.

## Tests

Tests are written first. A change without a failing test that it makes pass is not done.

- **Unit tests** are `<name>.test.mjs` next to the code, on `node:test` and `node:assert/strict`. `npm test` at the repository root runs them. They start no runtime and call no network.
- **End-to-end tests** are `<name>.e2e.mjs` in the module's `e2e/` folder. They drive the engine only through its public API ([api.md](docs/api.md)) with the helpers in [`testing/`](testing/README.md), against the scripted model or a live model. `npm run test:e2e` runs them.
- A test's name is the behavior as a sentence: `a tool call past the limit is refused`. One behavior per test.
- A test never depends on another test, on the clock, on a fixed port, or on the user's home folder. Each uses its own temporary folders and removes them. A test that acts while an agent works waits for the event it means (a scripted step's `until`), not for a delay.
- **An end-to-end test runs exactly the features it names** (`harness(t, { features: [...] })`), and names a second feature only when it really depends on it. A module's tests must not change when another module's default does. The tests of the whole harness, with every feature, are in [`e2e/`](e2e/). [testing.md](docs/testing.md#a-test-runs-exactly-the-features-it-names) gives the rule.
- **Equivalence classes.** Every option, every tool, and every behavior a module declares is split into classes, and each class has at least one end-to-end test that names it with `covers("<class id>")`. `npm run test:e2e:coverage` fails when a class has no test. [testing.md](docs/testing.md) defines the classes.
- **How the tests are organised.** [docs/testing.md](docs/testing.md) defines the equivalence classes and their ids, the scripted and live models, and the rule that a test runs exactly the features it names: read it before writing an end-to-end test or a class. [docs/manual-tests.md](docs/manual-tests.md) says how to run by hand the classes marked `manual`: read it when a change touches a tool that needs a real screen, PowerShell, Jupyter, or Unreal Editor.

## Documentation

- Every module has a `README.md` with these sections, in order: what it does; how to use it (its options or its tools, with examples); how it works (the hooks it uses, its state, its files); what it took from which project; its limits.
- Document the present. Say what the code does, not what it used to do or will do.
- English, plain words, complete sentences. Name things as the code names them and link the file.
- [options.md](docs/options.md), [tools.md](docs/tools.md), the counts table of the [engine's README](README.md), and the lists of [features/README.md](features/README.md) and [tools/README.md](tools/README.md) are generated from the registries and the tool library. Never edit them by hand: run `npm run docs` after changing a feature's options, a tool family, or the library, and commit what it writes. A unit test fails until you do, and another fails on a relative link of the repository's own documents that leads nowhere.
- [api.md](docs/api.md) names every command a module registers and every event it emits; a unit test fails when a new one is not there.
- A change that alters behavior, structure, or tooling adds an entry to the [development log](../.agents/notes/README.md) in the same commit.
- A change a user sees in the Web interface (an option a form shows, a preset's value they would notice, a tool family, a new kind of approval or question) updates the [user guide](../docs/README.md) in the same commit; [docs/DEVELOPMENT.md](../docs/DEVELOPMENT.md) says which page.

## Adding a feature

A feature is one harness behavior with its options: a folder under [`features/`](features/README.md).

1. Write `feature.mjs`: the feature's id, title, summary, options (kind, range, the value each preset starts with, what each source project calls it), its behaviors, and `compile`, which turns a definition into the rows the runtime mounts. A feature that registers tools of its own declares what each tool's arguments name with `declareTools`, as a family declares its tools, so the permission features judge them as they judge a library tool ([architecture](docs/architecture.md)).
2. Write the rule as plain functions, test-first.
3. Write `plugin.mjs`, the Cordis plugin that applies the rule through hooks.
4. Write the end-to-end tests, one or more per class.
5. Write the README.
6. Run `npm run docs`, and add the feature to its group's table in the user guide's [harnesses.md](../docs/harnesses.md#the-option-groups).

The architect adds the feature to [`features/index.mjs`](features/index.mjs).

**What a form shows.** An option's label, a choice's label, and a field's label say what the thing does, never which project it came from: a user chooses a behavior, and the presets are what carry the projects' names. A help text says the behavior in its first sentence and may end with the project whose behavior a choice reproduces, in parentheses: `(Kilo Code)`. Two kinds of choice are named after a project or product because the name is what they are: whose wording a text takes (`promptStyle`), and a file format a product defines (`hookFormat`).

## Adding a tool family

A tool family is a set of tools that share an implementation: a folder under [`tools/`](tools/README.md).

1. Each tool has a JSON file in the repository's [tool library](../tools/README.md) and a prompt file with the description the model sees; [`e2e/library.e2e.mjs`](e2e/library.e2e.mjs) fails until the library shows exactly the description and parameters a model receives, and until each tool the defaults withhold declares `when`, the words that say when the engine offers it.
2. Write `family.mjs`: the family's id, the tools it runs, what each needs (`needs`: a program on the PATH, a platform, a provider, a service, a client that answers `questions` or `approvals`, or a client that shows a kind of [show event](docs/api.md#show-events), `shows`), and `compile`, which returns the rows that mount them for an agent.
3. Write the implementation test-first, as a Cordis plugin that registers the tools, or as rows that mount a DeepSeek Harness plugin.
4. Write the end-to-end tests: for each tool, its classes on the scripted model, and one test where a live small model calls it unaided.
5. Write the README.
6. Run `npm run docs`, and add the family to the user guide's list in [libraries.md](../docs/libraries.md#tool-families); when its tools need a service, a platform, or an option, say so there and in [troubleshooting.md](../docs/troubleshooting.md#a-tool-is-left-out-in-a-run) if a user may meet it.

The architect adds the family to [`tools/index.mjs`](tools/index.mjs).
