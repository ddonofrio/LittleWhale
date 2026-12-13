// What the server answers, at once, to a board's run that asks for an approval or asks the person a question
// (runs-api.mjs `boardInteractionAnswer`): nobody answers on a board, so a plain delete in the team's own work folder
// is allowed once, and anything else is refused with a line a model can act on; a question is closed as cancelled.
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { BOARD_NO_ANSWER, boardInteractionAnswer, isBoardWorkFolder } from "../runs-api.mjs";

/** An approval as the run keeps it (run.js `openInteraction`), as the shell command policy asks for a plain rm. */
const deleting = (fields = {}) => ({ kind: "approval", tool: "bash", reason: "bash wants to delete package.json, notes.txt.", permission: null, patterns: [], choices: ["once", "reject"], feedback: true, ...fields });

test("a plain delete in a board's work folder is allowed once", () => {
  assert.deepEqual(boardInteractionAnswer(deleting(), { inWorkFolder: true }), { outcome: "allowed", response: { choice: "once" } });
});

test("a delete anywhere else is refused with the line, as is any other approval in a work folder", () => {
  const refused = { outcome: "rejected", response: { choice: "reject", feedback: BOARD_NO_ANSWER } };
  assert.deepEqual(boardInteractionAnswer(deleting(), { inWorkFolder: false }), refused);
  assert.deepEqual(boardInteractionAnswer(deleting({ reason: "bash wants to run curl." }), { inWorkFolder: true }), refused);
  assert.deepEqual(boardInteractionAnswer(deleting({ tool: "write" }), { inWorkFolder: true }), refused);
  assert.deepEqual(boardInteractionAnswer(deleting({ reason: "bash wants to delete a.txt. And more" }), { inWorkFolder: true }), refused, "only the policy's own sentence");
  assert.equal(BOARD_NO_ANSWER, "Nobody answers approvals on a board: do it another way, or use ticket_ask if the ticket cannot be done without it.");
  // An approval that takes no feedback is refused plainly.
  assert.deepEqual(boardInteractionAnswer(deleting({ feedback: false }), { inWorkFolder: false }), { outcome: "rejected", response: { choice: "reject" } });
});

test("a question to the person is closed as cancelled", () => {
  assert.deepEqual(boardInteractionAnswer({ kind: "question", questions: [{ id: "q1" }] }, { inWorkFolder: true }), { outcome: "cancelled", response: { cancelled: true } });
});

test("a board's work folder is <home>/boards/<board>/work/<ticket>, and nothing else", () => {
  const root = join("/home", "boards");
  assert.equal(isBoardWorkFolder(root, "b1", "/home/boards/b1/work/T-2"), true);
  assert.equal(isBoardWorkFolder(root, "b1", "/home/boards/b1/work/T-2/"), true);
  assert.equal(isBoardWorkFolder(root, "b1", "/home/boards/b1/work"), false);
  assert.equal(isBoardWorkFolder(root, "b1", "/home/boards/b1/work/T-2/src"), false);
  assert.equal(isBoardWorkFolder(root, "b1", "/home/boards/b2/work/T-2"), false);
  assert.equal(isBoardWorkFolder(root, "b1", "/home/boards/b1/work/../../b2/work/T-2"), false);
  assert.equal(isBoardWorkFolder(root, "b1", "/project"), false);
  assert.equal(isBoardWorkFolder(root, "b1", null), false);
});
