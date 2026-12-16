# A training's judge and adjuster run with reasoning on

Of the roles a training runs to measure and to adjust, only the reference ran with reasoning on. The judge, the adjuster and the Matter Lister took the set-up's effort, which the set-up never chooses, so nothing was sent and a provider whose models do not reason by default ran them without reasoning: a judge that contradicted itself on 16 % of its judgements, and an adjuster that made its change with 144 reasoning tokens.

- [`training-place.mjs`](../../web/training-place.mjs) `effortWithReasoning` resolves the effort a model runs at with reasoning on (`reasoningEffort`, over its capabilities with the user's declaration), for the reference's runs and for version 0's effort, as before.
- [`trainer.mjs`](../../web/trainer.mjs) `roleEfforts` resolves it, with it, for the reference, the judge and the adjuster when Train is pressed, and the sheet keeps it as `efforts` ([`training-store.mjs`](../../web/training-store.mjs)). Every call of the Matter Lister (on the reference model), the judge, the adjuster, and the reference's runs uses it, and a reference written to the library records it as its maker's effort. The model under training runs at the effort chosen for it.
- [`training-taken.mjs`](../../web/training-taken.mjs) compared the set-ups' judge efforts, always null; it now compares the efforts the judges ran at, from the sheets, so judgements made without reasoning are not taken by a training whose judge reasons. An earlier sheet without `efforts` gives no judgements.
- The sheet and the set-up preview name the roles' models without an effort, so neither needed a change.

Left open: the editors mark the level they take for a model's own as "(default)", and choosing it stores no effort. For a model with no level of its own, a declared one say, the provider's own then applies.
