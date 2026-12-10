// Where a notice the harness adds for the model goes: appended to the tool result it follows, or as a user message
// of its own. Every feature that tells the model something after a tool call imports this module, so that one
// option (`nudges.noticePlacement`) decides it for all of them. It also names the error info a feature puts on a
// refusal that is a harness notice rather than a tool's failure, so the tool-error nudge leaves it alone. Plain
// functions of values; the caller passes DeepSeek Harness's `createUserMessage`. It sends nothing itself.

/** The values of `nudges.noticePlacement`. */
export const PLACEMENTS = ["tool-result", "user-message"];

/** The placement a definition takes when it says none. */
export const DEFAULT_PLACEMENT = "tool-result";

/**
 * The `info.name` of a refusal (a `tools/pre-execute` deny) that is a harness notice, such as a skipped repeat or a
 * tool cap: the tool-error nudge is not added to it, and it does not count as a tool that ran.
 */
export const NOTICE_INFO_NAME = "LittleWhaleNotice";

/**
 * Where a definition puts its notices.
 * @param {{ options?: Record<string, Record<string, unknown>> }} definition  a checked definition
 * @returns {"tool-result" | "user-message"}
 */
export function placementOf(definition) {
  const value = definition?.options?.nudges?.noticePlacement;
  return PLACEMENTS.includes(value) ? value : DEFAULT_PLACEMENT;
}

/**
 * Whether a tool result is a harness notice: a refusal whose error info a feature named with `NOTICE_INFO_NAME`.
 * @param {{ isError?: boolean, error?: { info?: { name?: string } } } | undefined} result
 * @returns {boolean}
 */
export function isNoticeResult(result) {
  return result?.isError === true && result.error?.info?.name === NOTICE_INFO_NAME;
}

/**
 * Content blocks with a text appended: to the last block when it is text, else as a block of its own.
 * @param {ReadonlyArray<{ type: string, text?: string }>} content
 * @param {string} text  appended as it is, so it carries its own leading blank line
 * @returns {Array<{ type: string, text?: string }>}
 */
export function appendText(content, text) {
  const blocks = [...(content ?? [])];
  const last = blocks.at(-1);
  if (last?.type === "text") blocks[blocks.length - 1] = { ...last, text: `${last.text ?? ""}${text}` };
  else blocks.push({ type: "text", text: text.replace(/^\s+/, "") });
  return blocks;
}

/**
 * A `tools/post-execute` decision with a notice added where the placement says. With `tool-result` the notice is
 * appended to the result the model reads (a block's feedback, or the content the decision already replaced, or the
 * result's own); with `user-message` it rides the decision's `additionalContexts`, which DeepSeek Harness logs as a
 * user message after the tool results of the step.
 * @param {object} input
 * @param {{ kind?: string, content?: object[], feedback?: object[], additionalContexts?: object[] }} input.decision  what the inner listeners decided
 * @param {{ content?: object[] }} input.result  the result the hook received
 * @param {string} input.text  the notice, with a leading blank line when it is appended to a result
 * @param {"tool-result" | "user-message"} input.placement
 * @param {(text: string) => object} input.message  makes the user message of a notice placed on its own
 * @returns {object}  the new decision
 */
export function withNotice({ decision, result, text, placement, message }) {
  const base = decision ?? { kind: "accept" };
  if (placement === "user-message") return { ...base, additionalContexts: [...(base.additionalContexts ?? []), message(text.trim())] };
  if (base.kind === "block") return { ...base, feedback: appendText(base.feedback, text) };
  return { ...base, kind: "accept", content: appendText(base.content ?? result?.content, text) };
}

/**
 * The text a decision leaves the model reading in the tool result: the block's feedback, the replaced content, or
 * the result's own.
 * @param {{ kind?: string, content?: object[], feedback?: object[] } | undefined} decision
 * @param {{ content?: object[] } | undefined} result
 * @returns {string}
 */
export function resultText(decision, result) {
  const content = decision?.kind === "block" ? decision.feedback : (decision?.content ?? result?.content);
  return (content ?? []).filter((block) => block?.type === "text").map((block) => block.text ?? "").join("");
}
