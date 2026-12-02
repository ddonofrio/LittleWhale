---
name: stagehand_tabs
source: packages/experimental/browser-use-stagehand-native/src/index.ts:170, packages/experimental/browser-use-stagehand-native/src/native.ts:59
kind: tool
used: Offered to the model when the experimental-browser-use-stagehand-native plugin is loaded.
---

List, create, select, or close a Stagehand browser tab.

## Parameters

The input schema is a union of three variants, discriminated by action:

- action: (no description) (one of: list)

- action: (no description) (one of: new)
- url: (no description)

- action: (no description) (one of: select, close)
- pageId: (no description)
