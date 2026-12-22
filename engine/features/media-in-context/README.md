# media-in-context

## What it does

Handles the images in an agent's conversation, from the user (`node.send({ images })`) and from tools (`read_image`, MCP tools):

- **Placement** of a tool's images: inside its tool message (`inToolResult`); where the provider cannot take images in a tool result, after it in a user message as the model adapter sends them (`userTurnIfUnsupported`; OpenAI-compatible Chat Completions cannot, so there they always follow); or always after it, captioned `Images returned by the tool call above:`, at most four a result, and merged into a user message right after it so two never touch (`userTurn`).
- **A cap** on the images kept: past `maxImagesInContext`, the oldest are offloaded half a cap at a time, and at least four (all of them under a cap below four), so the prompt stays the same between drops; an offloaded image is sent as a line of text naming it, the same from then on.
- **Stripping** after a compaction: the images older than the newest user message are offloaded.
- **A model that cannot see**: `refuse` ends the turn with an error naming the model; `placeholder` sends `[image <name>: this model cannot see images]` for each image, and `read_image` answers the same instead of an error.
- **A route's image budget** (pi-ai's `maxRequestImages`, 50 by default): a request past it offloads the oldest images and is sent again, in every preset.

## How to use it

| Option | Kind | Values | littlewhale | deepseek | kilo | unsloth |
|---|---|---|---|---|---|---|
| `toolImagesPlacement` | select, per agent | `inToolResult`, `userTurnIfUnsupported`, `userTurn` | userTurnIfUnsupported | userTurnIfUnsupported | userTurnIfUnsupported | userTurn |
| `maxImagesInContext` | number, per agent | 1 to 100, or no limit | 4 | no limit | no limit | 8 |
| `stripImagesAfterCompaction` | toggle, per agent | on, off | on | off | on | off |
| `imagesForTextOnlyModels` | select, per agent | `refuse`, `placeholder` | placeholder | refuse | refuse | refuse |

It needs `token-budget`; stripping needs the compaction features. A model that declares no input modalities is taken to see.

Behaviors: `user-turn`, `if-unsupported`, `in-tool-result`, `cap-in-steps`, `strip-after-compaction`, `text-only-placeholder`, `text-only-refuse`, `budget-offload`.

**What a cap costs.** A drop changes an early message, so the provider's prompt cache holds only up to there, and the model reads the rest again: on a local 35B model, 32,774 tokens and 18 seconds. A 1024×768 picture took that model about 790 tokens, so 16 of them take a tenth of a 131,072-token window. By that count, 40 pictures in a row with some 1,800 tokens of conversation for each, the picture included, cost:

| Cap | Go at once | Stay after a drop, the new one included | Drops | Tokens read again |
|---|---|---|---|---|
| 4 | 4 | 1 | 9 | about 438,000 |
| 8 | 4 | 5 | 8 | about 431,000 |
| 16 | 8 | 9 | 3 | about 177,000 |

So a cap is raised with the model's window; Mini Coder's is 16. A route takes 20 MiB of images in a request by default, which is 20 pictures at the most bytes it gives each.

## How it works

[plugin.mjs](plugin.mjs), at the root, hooks `agent/pre-step` (prepended) to refuse an image for a model that cannot see (its input modalities, from the model runtime) and to apply the cap; provides `littlewhaleMedia.afterCompaction`, which compaction-triggers calls after each compaction, to strip; sets the request fields `toolImages` (`{ mode, counts }`, each tool result's images by call id) and `textOnlyImages` (`{ names }`, each image's name by its digest) around each request; and rewrites `read_image`'s text-only error on `tools/post-execute`. An offload is DeepSeek Harness's durable `image/offload` event, whose projection every route reads; the feature mounts its own instance of DeepSeek Harness's image-offload plugin (row `lw-image-offload`), which keeps that projection and answers a route's `IMAGE_OFFLOAD_REQUIRED` by offloading and retrying. Each offload of this feature is recorded as `plugin:littlewhale/media-in-context` `{ kind: "offloaded", reason, images }`. The gateway transforms ([transforms.mjs](transforms.mjs)) move pi-ai's `Attached image(s) from tool result:` message as the placement says and name the text-only placeholders; the rules are [rules.mjs](rules.mjs).

## What it took from which project

The caption, its "(shown of total)" count, four images a result, the stepped drop (`stepped_keep`, steps of 4, and here of half the cap when that is more), and the merge into a following user turn are ported from Unsloth Studio's (AGPL-3.0, commit 2453070) `mcp_images.py`. Selecting the oldest images is DeepSeek Harness's (MIT) `offloadOldestImages`, and the reactive offload is its `compaction-image-offload` plugin, mounted as is. Stripping after a compaction follows Kilo Code's (MIT, commit 7c44bcc) historical media strip.

## Limits

- Placement and the named placeholders apply to Chat Completions routes; other routes send images as their adapter does.
- On Chat Completions `userTurnIfUnsupported` always moves the images, as DeepSeek Harness's adapter does; the `deepseek` preset uses it, since that is what DeepSeek Harness sends there.
- The cap counts the images of the message about to enter but offloads only images already on the surface: a single message with more images than the cap is sent whole once.
- A route's image budget is the route's own configuration; the feature does not set it.
