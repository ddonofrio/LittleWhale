// The guard of Agent training (web/training-guard.mjs): a change that names one problem, its answer, or the set's kind
// of work is flagged, and the refusal quotes only the change's own words.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { addedLines, guard, refusal, vocabulary } from "../training-guard.mjs";

const GENERAL = [
  "You are the architect of a team. Read the ticket, write the design of the work, and split it into tasks.",
  "Each task names the files it changes and how it is checked. Ask when the ticket leaves a doubt.",
  "A single page application opens in the browser with a double click and draws with the canvas.",
];
const BUILDING = {
  text: "# A 3D building\n\nA tower of twelve floors with a glass lobby and an elevator the visitor rides.",
  outputs: ["The design: the lobby is a glass box, the elevator moves between the twelve floors on a timer."],
  files: ["textures/marble.png"],
};
const HOUSE = {
  text: "# A small 3D house\n\nA cottage with a chimney, a porch and a garden the visitor walks around.",
  outputs: ["The design: the cottage has a porch, a chimney with smoke, and a fence around the garden."],
  files: [],
};
const KIND = "A single-page application that draws a small 3D world a person walks through.";

const flagged = (result) => result.flags.map((flag) => flag.words);

test("a word of one problem only is flagged", () => {
  const result = guard({ added: ["Put the elevator in the middle of the plan."], problems: [BUILDING, HOUSE], kind: KIND, general: GENERAL });
  assert.deepEqual(flagged(result), ["elevator"]);
  assert.equal(result.flags[0].type, "word");
});

test("a word every problem of the set shares, and the repository's texts lack, is flagged", () => {
  const result = guard({ added: ["Let the visitor see the design."], problems: [BUILDING, HOUSE], kind: KIND, general: GENERAL });
  assert.deepEqual(flagged(result), ["visitor"]);
});

test("the set's kind is not general vocabulary", () => {
  // "world" is in the kind only; "3D" is in the kind and in both problems; "walks" is in the kind and the house's text.
  const result = guard({ added: ["Draw the world in 3D."], problems: [BUILDING, HOUSE], kind: KIND, general: GENERAL });
  assert.deepEqual(flagged(result), ["world", "3D"]);
  const phrase = guard({
    added: ["Make an application that draws a small 3D world a person walks through, then check it."],
    problems: [],
    kind: KIND,
    general: [],
  });
  assert.ok(phrase.flags.some((flag) => flag.type === "phrase" && flag.words.startsWith("application that draws a small 3D world")));
});

test("a word of the repository's texts is not flagged", () => {
  const result = guard({
    added: ["Write the design of the work, split it into tasks, and ask when the ticket leaves a doubt."],
    problems: [BUILDING, HOUSE],
    kind: KIND,
    general: GENERAL,
  });
  assert.deepEqual(result.flags, []);
  assert.equal(result.refusal, null);
  // The repository's own guide is general: a word a problem shares with it is not particular.
  const maxims = readFileSync(new URL("../../docs/maxims.md", import.meta.url), "utf8");
  const problem = { text: "# A tool\n\nGive the harness one more tool for the context window.", outputs: [], files: [] };
  assert.deepEqual(guard({ added: ["Keep the context window small."], problems: [problem], kind: "", general: [maxims] }).flags, []);
});

test("a six-word phrase of a reference output is flagged", () => {
  const result = guard({
    added: ["Remember that the design: the lobby is a glass box when you plan."],
    problems: [BUILDING, HOUSE],
    kind: KIND,
    general: [...GENERAL, "lobby glass box, that"],
  });
  assert.deepEqual(result.flags, [{ type: "phrase", words: "the design: the lobby is a glass box" }]);
  // Five words in a row are not a phrase.
  const five = guard({ added: ["the lobby is a glass"], problems: [BUILDING], kind: "", general: ["the lobby, a glass is"] });
  assert.deepEqual(five.flags, []);
  // A run of six words the general texts hold is not particular.
  const known = guard({ added: ["the lobby is a glass box"], problems: [BUILDING], kind: "", general: ["Say: the lobby is a glass box."] });
  assert.deepEqual(known.flags, []);
});

test("the refusal names only the change's words", () => {
  const result = guard({ added: ["Mind the Chimney and the ELEVATOR."], problems: [BUILDING, HOUSE], kind: KIND, general: GENERAL });
  assert.deepEqual(flagged(result), ["Chimney", "ELEVATOR"]);
  assert.equal(
    result.refusal,
    "Your change names something particular to the problems: 'Chimney', 'ELEVATOR'. Name the agent's job in its place, never this set's kind of work, one problem or its answer.",
  );
  for (const word of ["building", "house", "cottage", "tower", "3D", "marble"]) assert.ok(!result.refusal.includes(word), word);
  assert.equal(refusal([]), null);
});

test("a removed line flags nothing", () => {
  const before = "You are the architect.\nPut the elevator in the middle.\nAsk when in doubt.";
  const after = "You are the architect.\nAsk when in doubt.";
  assert.deepEqual(addedLines(before, after), []);
  assert.deepEqual(guard({ added: addedLines(before, after), problems: [BUILDING, HOUSE], kind: KIND, general: GENERAL }).flags, []);
  // A line added is all that is read: the lines kept around it are not.
  const added = addedLines(before, `${before}\nDraw the chimney.`);
  assert.deepEqual(added, ["Draw the chimney."]);
  assert.deepEqual(flagged(guard({ added, problems: [BUILDING, HOUSE], kind: KIND, general: GENERAL })), ["chimney"]);
});

test("a phrase split over added lines is flagged", () => {
  // Added lines in a row are one text, so a copied phrase is found across the line breaks.
  const before = "You are the architect.\nAsk when in doubt.";
  const after = "You are the architect.\nThen the lobby is\nmade of green glass\nand steel beams everywhere.\nAsk when in doubt.";
  const added = addedLines(before, after);
  assert.deepEqual(added, ["Then the lobby is\nmade of green glass\nand steel beams everywhere."]);
  const problem = { text: "# A tower", outputs: ["Then the lobby is made of green glass and steel beams everywhere."], files: [] };
  const result = guard({ added, problems: [problem], kind: "", general: ["Then the lobby is green, made of glass, steel and beams everywhere."] });
  assert.deepEqual(result.flags, [{ type: "phrase", words: "Then the lobby is\nmade of green glass\nand steel beams everywhere" }]);
  // Lines added apart, with a kept line between them, are two texts.
  assert.deepEqual(addedLines("a\nb", "one\na\ntwo\nb"), ["one", "two"]);
});

test("a word is found in another letter case, with accents, split, or spelled out", () => {
  const problems = [{ text: "# A skyscraper\n\nA skyscraper with an atrium.", outputs: [], files: [] }];
  const general = ["A sky is above, and a scraper scrapes. An at rium is no word."];
  for (const [added, words] of [
    ["Mind the SkyScraper.", "SkyScraper"],
    ["Mind the sky-scraper.", "sky-scraper"],
    ["Mind the sky scraper.", "sky scraper"],
    ["Mind the s k y s c r a p e r.", "s k y s c r a p e r"],
    ["Put a s k y s c r a p e r here.", "s k y s c r a p e r"],
    ["Mind the átrium.", "átrium"],
    ["Mind the at rium.", "at rium"],
  ]) {
    assert.deepEqual(flagged(guard({ added: [added], problems, kind: "", general })), [words], added);
  }
  // Pieces join across spaces or one hyphen only, never across punctuation.
  for (const added of ["Look at the sky, scraper of clouds.", "Look at the sky. Scraper of clouds.", "Look at the sky\nscraper."]) {
    assert.deepEqual(guard({ added: [added], problems, kind: "", general: [...general, "Look at the of clouds."] }).flags, [], added);
  }
});

test("the names of a problem's files are its material", () => {
  const result = guard({ added: ["Load marble from the textures folder."], problems: [BUILDING], kind: "", general: GENERAL });
  assert.deepEqual(flagged(result), ["marble", "textures"]);
});

test("a vocabulary built once answers as the texts it was built from", () => {
  const general = vocabulary(GENERAL);
  const added = ["Put the elevator in the plan.", "Remember that the design: the lobby is a glass box."];
  assert.deepEqual(guard({ added, problems: [BUILDING], kind: "", general }), guard({ added, problems: [BUILDING], kind: "", general: GENERAL }));
});
