# The reminders feature: texts of one's own at a chosen moment

Every reminder the harness sent had its text in code, so the words a model read at a moment could not be changed for one agent, and Agent training could not change them. The engine feature [`reminders`](../../engine/features/reminders/README.md) was added: a per-agent option `reminders`, rules `{ when, text, tool, percent }`, whose text is put before the model at one of five moments.

- **The moments.** `session-start`, with the person's message the session opens with; `after-tool` and `after-tool-error`, after each call of `tool` (every tool when it is empty) that did not fail or that failed; `steps-left`, on the last result of the step after which the step limit warns that steps are few (`step-limit.stepsLeftNotice`); `context-over`, at the first call after which the context is over `percent` of the window, once per session.
- **Where.** After a call, where `nudges.noticePlacement` says, with the nudges feature's `withNotice`, as every notice goes.
- **No field of its own for steps-left.** The moment is the step limit's: its warning count is already an option that may differ per agent, so the feature counts steps with that feature's own rule instead of a second count that could disagree with it.
- **No limit.** The option has no cap on its rules or its texts.

The feature was not registered in `engine/features/index.mjs`, nor its classes in the generated documents: the wave's last module does that for all four new features. Until then its end-to-end tests load it from its folder and check their classes against the registry with the feature added.

Tests: [`rules.test.mjs`](../../engine/features/reminders/rules.test.mjs), [`feature.test.mjs`](../../engine/features/reminders/feature.test.mjs), [`e2e/reminders.e2e.mjs`](../../engine/features/reminders/e2e/reminders.e2e.mjs).
