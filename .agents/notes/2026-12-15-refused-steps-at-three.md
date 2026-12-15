# Allow three refused steps before an answer under LittleWhale's preset

LittleWhale's preset of `tool-call-caps.maxFruitlessSteps` ("Refused steps before an answer") was 2, copied from Unsloth Studio's `_MAX_FRUITLESS_TURNS`. In an Agent training run, a lead with one call refused in each of two steps in a row was brought to the final pass with most of its step budget left, and ended with nothing done. The rule for LittleWhale's preset is that nothing of the machine reacts to an agent repeating or being refused before its third attempt.

- The `littlewhale` preset is now 3 ([feature.mjs](../../engine/features/tool-call-caps/feature.mjs)); the `unsloth` preset keeps 2, and `deepseek` and `kilo` no limit. It stays an option of the harness.
- Every predefined harness that follows the `littlewhale` preset holds 3 ([harnesses/littlewhale](../../harnesses/littlewhale)); Unsloth Studio's keeps 2, and the Workflow Wizard keeps no limit.
- With LittleWhale's values, a model that makes the same failing call again and again runs it twice, has it denied and its tool taken at the third (`repeated-calls.repeatFailedTakeAwayAt`), and is brought to the final pass after the fifth: the sixth request ([interplay.e2e.mjs](../../engine/e2e/interplay.e2e.mjs)).
- The [feature's README](../../engine/features/tool-call-caps/README.md), [repeated-calls' README](../../engine/features/repeated-calls/README.md), and the user guide's [Harnesses](../../docs/harnesses.md) say so; `engine/docs/options.md` was regenerated.
