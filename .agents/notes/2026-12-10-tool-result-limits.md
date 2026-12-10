# Add the engine's tool-result-limits feature

Added [`engine/features/tool-result-limits`](../../engine/features/tool-result-limits/README.md): how much of one tool result an agent's model reads.

- A result over the agent's size, line, window-share, or room limit, or over the hard cap of 256,000 characters that holds in every preset, is cut to its head, its tail, or both, in `tools/post-execute`, the one place the pipeline keeps a changed result. The old runtime's `cutOutput` changed it in `tools/execute`, where the change was lost.
- The whole result is saved inside the environment, under `.littlewhale/tool-output/<agent>/`, where the agent's file tools may read it, and bash's own full-output files are moved there from the system's temporary folder. The notice uses DeepSeek Harness's, Kilo Code's, or Unsloth Studio's words by `continuationHint`, and names the next part as a call the agent can make with its own tools.
- With no room left in the window, the result is Unsloth's one-line stub and the no-room note.
- The `littlewhaleToolResultLimits` service lets the context features fit a result to a room they measure (`fit`, `roomSource`).
- A live test shows a small model following each of the three notices to the saved file to find a fact past the cut.
