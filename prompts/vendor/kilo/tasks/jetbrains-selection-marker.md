---
name: JetBrains editor selection marker
source: packages/kilo-jetbrains/frontend/src/main/kotlin/ai/kilocode/client/session/context/EditorContextGatherer.kt:140
kind: task
used: Added as a synthetic text part, followed by the selected range as a file part, when the user sends a prompt from JetBrains with a selection in the active editor and automatic editor context enabled.
---

`{{lines}}` is `line {{first}}` for a single line, otherwise `lines {{first}}-{{last}}`. The marker starts with two newlines.

<system-reminder>Note: The user selected {{lines}} from "{{relative}}" in the active editor. Treat this selected range as the primary referent when the user's prompt says "this", "this code", "these lines", or "the selection".</system-reminder>
