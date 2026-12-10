// The context family's model-facing texts. Each tool's description is the body of its prompt file under
// prompts/vendor/kilo/tools, so the prompt library shows exactly what the model reads; the results are Kilo Code's
// (MIT, commit 7c44bcc), packages/opencode/src/kilocode/tool/context.ts.
import { readFileSync } from "node:fs";
import { descriptionOf } from "../agents/texts.mjs";

/** The repository's root, which holds prompts/. */
const ROOT = new URL("../../../", import.meta.url);

/** The description of a tool, from its prompt file. */
const describe = (file) => descriptionOf(readFileSync(new URL(`prompts/vendor/kilo/tools/${file}`, ROOT), "utf8"));

export const COMPACT_DESCRIPTION = describe("compact.md");
export const CONTEXT_INFO_DESCRIPTION = describe("get-context-info.md");

/** Kilo Code's results of `compact`. */
export const SCHEDULED_TEXT = "Context compaction scheduled. The conversation history will be summarised into a summary when this turn finishes; continue with your next step.";
export const ALREADY_SCHEDULED_TEXT = "A context compaction is already scheduled and will summarise the conversation history when this turn finishes; no additional compaction was scheduled.";

/** LittleWhale's refusal when no compaction is mounted. */
export const UNAVAILABLE_TEXT = "Cannot compact: context compaction is not part of this harness.";
