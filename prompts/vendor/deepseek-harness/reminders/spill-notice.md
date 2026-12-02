---
name: Spilled tool result notice
source: packages/spill/spill-policy/src/notice.ts:21, packages/spill/spill-policy/src/index.ts:42, packages/spill/spill-policy/src/index.ts:87, packages/spill/spill-local/src/index.ts:160, packages/util/output-retention/src/index.ts:412
kind: context
used: Replaces an over-budget tool result in the model context: the spill policy saves the full result to a file and keeps a head and tail preview followed by this notice.
---

{{head}}

[...]

{{tail}}

({{omitted}}{{imageNotice}} Full formatted result stored at: {{ref.locator}}. {{ref.retrievalHint}})

## When no text fits the budget

({{omitted}}{{imageNotice}} Full formatted result stored at: {{ref.locator}}. {{ref.retrievalHint}})

## Image marker inside the saved file

[Image: {{JSON.stringify(access.readonlyPath)}}; {{mediaType}}; {{width}}x{{height}}. Use read_image to view it.]

## Placeholders

{{omitted}}: `Omitted {{count}} bytes.` (or `More bytes were omitted.` when the count is unknown).
{{imageNotice}}: ` Omitted {{images}} images.` when whole images were dropped, otherwise empty.
{{ref.locator}}: the path of the saved full result.
{{ref.retrievalHint}}: the spill store's guidance; for the local store: `Use read with offset/limit, or grep this path to search within it.`
