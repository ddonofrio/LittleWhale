# Old harnesses' tool-result pruning, and title requests in the Web's end-to-end test

- A harness saved before the engine keeps its pruning of long tool results instead of losing it with a note. [`convertOldHarness`](../../web/harness-definition.mjs) now maps these options to the [tool-result-pruning](../../engine/features/tool-result-pruning/feature.mjs) feature:
  - `pruneToolResults` becomes `headTail` when it was on, and `off` when it was off.
  - `pruneThresholdChars`, `pruneHeadChars`, and `pruneTailChars` keep their names.
  - `pruneWhen` is `underPressure`.
- [`web/tests/e2e/run.e2e.mjs`](../../web/tests/e2e/run.e2e.mjs) now answers session-title requests with a route chosen by what the request contains, and reads only the conversation's requests. Its script therefore no longer depends on the extra requests a preset makes.
