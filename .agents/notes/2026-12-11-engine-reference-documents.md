# Complete the engine's reference documents

The engine's documents were completed, and the generated ones are now written by a script that a test keeps honest.

- `npm run docs` ([engine/scripts/docs.mjs](../../engine/scripts/docs.mjs)) writes [options.md](../../engine/docs/options.md) (every feature by group, each option with its kind, range or choices, whether it may differ per agent, and the four presets' values) and [tools.md](../../engine/docs/tools.md) (every family and tool, with its library file, whose it is, what it replaced according to `tools/consolidation.json`, what it needs, and whether it only reads), and the counts table of the [engine's README](../../engine/README.md). A unit test fails when a file is not what the script writes.
- [concepts.md](../../engine/docs/concepts.md) defines the engine's words once and walks through the definition, with two examples a test checks with `checkDefinition`.
- [api.md](../../engine/docs/api.md) gained every node command (a "Commands" section with each command's feature, parameters, answer, and error codes), the `feature` event and the four feature events, the channels events travel on and what that means for their order, the full `EngineError` table, and the definition's services. A unit test reads the modules for the commands and events they register and fails when api.md does not name one.
- [manual-tests.md](../../engine/docs/manual-tests.md) became one guide for the 13 manual classes, with a small driver program; the shell, notebooks, and browser READMEs link to it instead of holding their steps.
- The engine's README was rewritten as the first page for someone evaluating the engine; the root README, AGENTS.md, and architecture.md's runtime list and dependencies table were brought up to the code.
- A unit test follows every relative link of the engine's documents, `tools/README.md`, and `web/README.md`; the broken ones it found were fixed (the knowledge README's library links, the scripted model's note on a removed Web runtime file).

The defects the documents exposed were then fixed, tests first:

- `node.command` rejects with an `EngineError` carrying the runtime's code and message (`asEngineError`, [engine/errors.mjs](../../engine/errors.mjs)), as every other error the engine throws.
- Every tool that shows files (`present`, `python`, the media tools) emits one shape, built by [runtime/shown-files.mjs](../../engine/runtime/shown-files.mjs): `{ what: "file", session, files: [{ path, mediaType, description, size }] }`, each path absolute. `python` gave paths relative to the environment; the Web keeps a file inside the environment by its relative path and serves it, now tested with `python`'s shape.
- `chart` and `render_html` declare `needs: { shows: "chart" | "html" }`, which compile checks like every other need (`missingNeed`); the render family's own check is gone, and the Web's Tools view and tools.md read the need.
- api.md says what `engine.tools()` gives, `when` included, and the `computer` tool's texts say "this conversation" and "another conversation" where they said "chat".
