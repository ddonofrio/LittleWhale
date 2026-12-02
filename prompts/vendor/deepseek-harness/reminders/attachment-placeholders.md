---
name: Image and file attachment placeholders
source: packages/llm/llm/src/content.ts:111, packages/llm/llm/src/content.ts:79, packages/llm/llm/src/content.ts:94, packages/llm/llm/src/content.ts:154, packages/llm/llm/src/content.ts:68
kind: context
used: Substituted for attachment blocks when a request is assembled: offloaded images (after compaction-image-offload drops the oldest images to fit request limits), every image for a text-only model, request-image handles beside images, and every file attachment.
---

## Offloaded image, no readable path

[image omitted to fit request image limits; {{imageIdentity}}. No local normalized image path is available; ask the user to attach it again if needed.]

## Offloaded image, readable path available

[image omitted to fit request image limits; {{imageIdentity}}.{{normalizedAccessText}}]

## Image for a text-only model

[image omitted because this model accepts text only; attachment sha256:{{digest}}]

## Request image handle, no readable path

Image {{imageIdentity}}; request preview {{width}}x{{height}}px. It may be resized or re-encoded; source dimensions, format, and byte size may differ.

## Request image handle, readable path available

Image {{imageIdentity}}; request preview {{width}}x{{height}}px.{{normalizedAccessText}}

## File attachment, no readable path

[File {{JSON.stringify(ref.name)}} ({{ref.bytes}} bytes, sha256:{{digest}}) was uploaded, but the current execution environment cannot access a readable path. Report that limitation if its contents are needed; do not claim to have read it.]

## File attachment, readable path available

[File {{JSON.stringify(ref.name)}} ({{ref.bytes}} bytes, sha256:{{digest}}): verbatim read-only copy saved at {{JSON.stringify(readonlyPath)}}. Read that path with your file tools when its contents are needed; copy it to a writable location before modifying it. When delegating file work, include this saved path in the delegation prompt; only subagents sharing this execution environment can read it.]

## Placeholders

{{imageIdentity}}: the attachment id, or `"<name>" (<attachment id>)` when the image has a name.
{{normalizedAccessText}}: ` Normalized copy (read-only; may be resized or re-encoded): {{JSON.stringify(access.readonlyPath)}} ({{ref.width}}x{{ref.height}}px, {{ref.mediaType}}). Source dimensions, format, and byte size may differ. Copy to a writable path ending in {{extension}} before editing.` where {{extension}} is `.png`, `.jpg`, `.webp`, or `.gif`.
{{digest}}: the first 8 hex characters of the attachment's sha256.
{{width}}, {{height}}: the exact request-image dimensions.
