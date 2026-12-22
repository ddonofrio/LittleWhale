// The continue-after-compaction feature's rules: the message, and when a step needs it. Pure functions.
//
// The text is Kilo Code's (MIT, commit 7c44bcc), packages/opencode/src/session/compaction.ts.
import { isTurnStart } from "../compaction-strategy/surface.mjs";

/** Kilo Code's continue message. */
export const CONTINUE_TEXT = "Continue if you have next steps, or stop and ask for clarification if you are unsure how to proceed.";

/**
 * Whether a step after an automatic compaction needs the continue message: no message of the user's enters with it
 * (the runtime's own context reminder may), and the conversation ends with the summary or a drop's marker rather
 * than a tool result or the user's message.
 * @param {{ entering: { role?: string }[], ending: { role: string | null, marker: boolean }, startsTurn?: (message: object) => boolean }} input  `startsTurn`: turnStartOf the agent
 * @returns {boolean}
 */
export function needsContinue({ entering, ending, startsTurn = isTurnStart }) {
  if (entering.some(startsTurn)) return false;
  if (ending.role === "tool") return false;
  return ending.marker;
}
