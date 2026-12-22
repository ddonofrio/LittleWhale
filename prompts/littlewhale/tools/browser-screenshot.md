---
name: browser_screenshot tool
source: engine/tools/browser/texts.mjs; Unsloth Studio's description (prompts/vendor/unsloth-studio/tools/browser-screenshot.md) with `path`
kind: tool
used: Sent as the description of the `browser_screenshot` tool.
---

Look at the visible part of the page as an image. Only for what the text snapshot cannot show, such as pictures, charts or a canvas. With path, the picture is also kept in that file, to compare it later or for others to see.

## Parameters

- path: A file in the workspace to keep the picture in, such as shots/before.png. Its folders are made.
