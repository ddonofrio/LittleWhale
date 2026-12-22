import assert from "node:assert/strict";
import { test } from "node:test";
import { pageAgentSource, wordsBeyondName } from "./page-agent.js";

test("the words a control shows and its name leaves out are told", () => {
  assert.equal(wordsBeyondName("Camera height", "23 m"), "23 m");
  assert.equal(wordsBeyondName("Camera height", "  23\n m "), "23 m");
  assert.equal(wordsBeyondName("Open the map", "Las Eras"), "Las Eras");
  // Part of another word is not the same word.
  assert.equal(wordsBeyondName("Height 123 m", "23 m"), "23 m");
  assert.equal(wordsBeyondName("Altura", "-5 m"), "-5 m");
});

test("words its name already says are not told twice, whatever their case and their ending signs", () => {
  assert.equal(wordsBeyondName("Buy now", "Buy now"), "");
  assert.equal(wordsBeyondName("Buy now, one krill", "BUY  NOW"), "");
  assert.equal(wordsBeyondName("Height: 23 m.", "23 m"), "");
});

test("a control that shows nothing, or only a sign, tells nothing more", () => {
  for (const text of ["", " ", "×", "x", "→", "…"]) assert.equal(wordsBeyondName("Close", text), "", text);
});

test("the script sent to a page carries the comparison with it", () => {
  assert.ok(pageAgentSource().endsWith(`)(${wordsBeyondName.toString()});`));
  assert.doesNotThrow(() => new Function(pageAgentSource()), "and is one program");
});
