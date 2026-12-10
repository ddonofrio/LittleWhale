## Coverage

Every option, behavior, tool, and preset is split into equivalence classes ([testing.md](../docs/testing.md#equivalence-classes)), and each class needs an end-to-end test that names it.

[`covers.mjs`](covers.mjs) lists the classes, as `[{ id, on }]` with `on` one of `scripted`, `live`, `manual`:

| Function | Returns |
|---|---|
| `classesOfOption(featureId, option)` | `<feature>.<option>:<class>` for each class of the option's kind, plus `per-agent` when it is declared `perAgent`; all `scripted` |
| `classesOfFeature(feature)` | Its options' classes, then `<feature>#<behavior>` for each behavior, tested where the behavior says |
| `classesOfFamily(family)` | `tool.<tool>:<class>` for each class each tool declares in `tools[].classes` |
| `classesOfPresets()` | `preset:<id>` for each preset |
| `requiredClasses({ features, families })` | All of them, each once; the presets only once there is a feature |
| `covers(t, ...ids)` | Called in a `node:test` test to name the classes it covers. Throws at once, naming the id, when an id is not a required class of the registered features and families. `coversFor({ features, families })` makes one for other registries |

[`coverage.mjs`](coverage.mjs) compares them with the tests:

| Function | Returns |
|---|---|
| `findTestFiles(root)` | The `*.e2e.mjs` files under `<root>/engine`, outside `node_modules` |
| `declaredClasses(files)` | `[{ id, file, line }]`: each string literal passed to a `covers(` call, read without running the file. Calls in comments and strings are skipped, and so are template literals with `${…}` |
| `coverage({ root, features, families })` | `{ required, declared, missing, unknown, manual }`: `missing` holds the required classes no test names, manual ones aside; `unknown` the names that are no class; `manual` the classes tested by hand |
| `report(result)` | `{ text, exitCode }` |

`npm run test:e2e:coverage` runs `coverage.mjs` as a script. It prints the classes without a test, grouped by feature, by family, then the presets; the tests naming a class that does not exist, with file and line; and the manual classes separately, which [manual-tests.md](../docs/manual-tests.md) says how to test. It exits 1 when a class has no test or a test names a class that does not exist; manual classes never fail it.

Pass class ids to `covers` as string literals, so the script can read them.
