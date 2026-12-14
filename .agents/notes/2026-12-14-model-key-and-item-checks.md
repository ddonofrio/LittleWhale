# One model key, and the item checks out of the server

A model's key was given one module that the browser and the server share, [`web/public/model-key.js`](../../web/public/model-key.js): `modelKey(vendor, modelId)`, the vendor and the id without the provider's prefixes, in lower case. The server's list of models (`listModels` in [`web/server.mjs`](../../web/server.mjs)) and the model settings (`modelSettingsKey` in [`web/harness-definition.mjs`](../../web/harness-definition.mjs)) were made to call it, where each had written the same expression; a training is matched to its model by the same key.

The checks of an agent's fields (`toAgentFields`) and of a harness's option values (`optionProblems`) were moved, unchanged, out of `web/server.mjs` into [`web/item-checks.mjs`](../../web/item-checks.mjs), which the server imports, so that a training checks the items a version makes with the validators the server saves by. The routes' behaviour did not change: the existing agent and harness route tests passed untouched.

- [`web/tests/model-key.test.mjs`](../../web/tests/model-key.test.mjs) proves the key on a server with two providers listing one model under two ids that differ in prefix and case: it is listed once, under `modelKey`, and settings saved under that key reach the model through each provider.

Left for later: `toAgentFields` kept reading an agent saved with a single `systemPrompt` and moving tool paths the library's consolidation replaced (`migrateToolPaths`, `toolChanges`). Both read an earlier state of saved data, against the standing order of no backward compatibility; the move kept them because it was to change no behaviour. Removing them, with their tests, the `toolChanges` note of the agent form and its API row, is a change of its own.
- [`web/tests/item-checks.test.mjs`](../../web/tests/item-checks.test.mjs) proves the agent's limits and the engine's refusals of an unknown option and of an agent's own value of an option the same for every agent.
