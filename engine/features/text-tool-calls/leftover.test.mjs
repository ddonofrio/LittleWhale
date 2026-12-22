// Which texts are leftover closing markup of a tool call, and how a streamed one is held.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOSINGS, createLeftoverHold, isLeftover, leftoverNote } from "./leftover.mjs";

test("closing tags of any dialect, with whitespace, are leftover markup", () => {
  assert.equal(isLeftover("\n</function>\n</tool_call>"), true);
  for (const tag of CLOSINGS) assert.equal(isLeftover(` ${tag}\n${tag}`), true, tag);
});

test("a text with anything else in it is not leftover markup", () => {
  for (const text of ["", "\n", "Done.</tool_call>", "</tool_call> Done.", "`</tool_call>`", "</tool_call", "<tool_call></tool_call>", "</div>", "</think>"]) assert.equal(isLeftover(text), false, JSON.stringify(text));
});

test("the note quotes the markup on one line", () => {
  assert.equal(leftoverNote("\n</function>\n</tool_call>"), "The model called a tool and left closing markup of a call as its answer's text, which was dropped: </function> </tool_call>");
});

test("a text is held while it may be leftover markup, and let out whole when it is not", () => {
  const hold = createLeftoverHold();
  assert.equal(hold.take("\n</func"), "");
  assert.equal(hold.take("tion>\n<"), "");
  assert.equal(hold.take("b>Bold"), "\n</function>\n<b>Bold");
  assert.equal(hold.take("</tool_call>"), "</tool_call>");
  assert.equal(hold.finish(), "");
});

test("when a call arrives, leftover markup stays held, and whitespace or the start of a tag is let out", () => {
  const markup = createLeftoverHold();
  markup.take("</tool_call>");
  assert.equal(markup.release(), "");
  assert.equal(markup.finish(), "</tool_call>");

  const space = createLeftoverHold();
  space.take("\n");
  assert.equal(space.release(), "\n");
  assert.equal(space.take("</tool_call>"), "");

  const start = createLeftoverHold();
  start.take("</tool");
  assert.equal(start.release(), "</tool");
  assert.equal(start.take("</tool_call>"), "</tool_call>");
});
