// The checkpoint-reset feature: when an agent compacts by checkpoint, its context resets to the system prompt, the
// user's earlier instructions carried forward word for word, and the newest turn. The rules are rules.mjs;
// plugin.mjs provides the `littlewhaleCheckpoint` service the compaction-strategy feature runs; transforms.mjs puts
// the block in the system message when the request is built. It has no options: compactionStrategy turns it on.
import { blockTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "checkpoint-reset",
  title: "Checkpoint reset",
  summary: "Resetting an agent's context to the system prompt, the user's earlier instructions word for word, and the newest turn.",
  options: [],
  behaviors: [
    { id: "reset-shape", text: "After a reset the request is the system prompt with the block, then the newest user turn and what fits of its tool exchanges; no other earlier message.", on: "scripted" },
    { id: "block-caps", text: "The block lists at most 8 items within min(1024, 10% of the budget) tokens, oldest first, each the user's own words.", on: "scripted" },
    { id: "no-continuations", text: "Messages such as continue, ok, and thanks are never items.", on: "scripted" },
    { id: "opening-pair", text: "The first instruction and the one after it are carried together or not at all.", on: "scripted" },
    { id: "merged-block", text: "A second reset leaves one block holding the first block's items.", on: "scripted" },
    { id: "delimiters-defanged", text: "A user message holding <carried_forward> is quoted with ‹ in the block.", on: "scripted" },
    { id: "search-sentence", text: "Without the conversation archive the block's last sentence says the dropped turns cannot be retrieved on this turn; with it, the sentence names knowledge_search and its conversation scope.", on: "scripted" },
    { id: "transcript-path", text: "With the conversation archive's transcript file, the block's opening paragraph names the transcript's path.", on: "scripted" },
    { id: "previous-answer", text: "When the turn before the newest ended in an answer after a tool loop, a reset that is not manual keeps that turn's question and final answer, without its tool exchanges, if they fit under the hold target.", on: "scripted" },
    { id: "block-survives-restart", text: "A session a restarted node continues still carries its block.", on: "scripted" },
    { id: "epoch", text: "The next request after a reset that fits causes no new reset.", on: "scripted" },
    { id: "too-large-falls-back", text: "A turn too large for a reset is a rolling drop instead.", on: "scripted" },
  ],
  compile() {
    return { root: [{ id: "littlewhale-checkpoint-reset", name: PLUGIN, config: {} }], gateway: [blockTransform] };
  },
};
