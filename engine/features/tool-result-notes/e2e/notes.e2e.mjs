// The tool-result-notes feature through the public API, on the scripted model: the "it will not change" note at each
// class of identicalResultLimit, a same result for other arguments, and the "no room" note on an empty result of a
// call made with the window nearly full. A test family's `echo_text` stands in for a result squeezed to nothing.
// It
// declares no `readOnly`, so it is a tool that acts. repeated-calls is not mounted, so identical calls run.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { identicalResultNote, noRoomNote } from "../rules.mjs";

/** A test family whose one tool, `echo_text`, returns its text argument. */
const echo = {
  id: "echo-fixture",
  title: "Echo fixture",
  tools: [{ id: "echo_text", classes: [] }],
  compile: () => ({ preset: [{ id: "littlewhale-echo-text-fixture", name: new URL("./fixture-plugin.mjs", import.meta.url).href }], surface: { echo_text: { from: "echo_text" } } }),
};

const READ_A = call("read", { file_path: "a.txt" });

/**
 * A harness whose lead reads, searches, and echoes, with the notes' options given. `nudges`, which decides where
 * notices go, is mounted only when its options are given; without it a note goes into the tool result.
 */
const lead = (t, script, notes = {}, nudges = null) =>
  harness(t, {
    features: nudges ? ["tool-result-notes", "nudges"] : ["tool-result-notes"],
    agents: [{ tools: ["read", "grep", "echo_text"] }],
    families: [echo],
    files: { "a.txt": "alpha\n" },
    options: { "tool-result-notes": notes, ...(nudges ? { nudges } : {}) },
    script,
  });

/** The text of the last tool result each request carries, from the second request on: the result of each call in turn. */
const lastResults = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1)?.text ?? null);

/** The indexes of the results that end with a note. */
const noted = (results) => results.map((text, index) => (text?.includes("returned exactly this") ? index : -1)).filter((index) => index >= 0);

test("the third identical result in a row is noted, the fourth is not, the sixth is again", async (t) => {
  covers(t, "tool-result-notes#identical-noted", "tool-result-notes.identicalResultLimit:typical");
  const h = await lead(t, [...Array.from({ length: 6 }, () => READ_A), say("Done.")], { identicalResultLimit: 3 });
  await h.send("Read a.txt.");
  const results = lastResults(h);
  assert.deepEqual(noted(results), [2, 5]);
  assert.ok(results[2].endsWith(identicalResultNote("read", 3)), results[2]);
  assert.ok(results[2].startsWith(results[0]), "the note follows the tool's own result");
});

test("a tool that acts and returns the same text each time gets no note, and a tool that reads does", async (t) => {
  covers(t, "tool-result-notes#acting-not-noted", "tool-result-notes#identical-noted");
  const ACT = call("echo_text", { text: "The page, as before." });
  const h = await lead(t, [ACT, ACT, ACT, ACT, READ_A, READ_A, READ_A, say("Done.")], { identicalResultLimit: 3 });
  await h.send("Press it, then read a.txt.");
  const results = lastResults(h);
  assert.deepEqual(results.slice(0, 4), Array(4).fill("The page, as before."));
  assert.deepEqual(noted(results), [6]);
});

test("a call that acts between reads starts their count over", async (t) => {
  covers(t, "tool-result-notes#acting-not-noted");
  const ACT = call("echo_text", { text: "The page, as before." });
  const h = await lead(t, [READ_A, READ_A, ACT, READ_A, READ_A, ACT, READ_A, say("Done.")], { identicalResultLimit: 3 });
  await h.send("Press it and read a.txt.");
  assert.deepEqual(noted(lastResults(h)), []);
});

test("with a limit of 2, the second identical result is noted", async (t) => {
  covers(t, "tool-result-notes.identicalResultLimit:min");
  const h = await lead(t, [READ_A, READ_A, say("Done.")], { identicalResultLimit: 2 });
  await h.send("Read a.txt.");
  assert.ok(lastResults(h)[1].endsWith(identicalResultNote("read", 2)));
});

test("with a limit of 100, four identical results get no note", async (t) => {
  covers(t, "tool-result-notes.identicalResultLimit:max");
  const h = await lead(t, [READ_A, READ_A, READ_A, READ_A, say("Done.")], { identicalResultLimit: 100 });
  await h.send("Read a.txt.");
  assert.deepEqual(noted(lastResults(h)), []);
});

test("with no limit, identical results get no note", async (t) => {
  covers(t, "tool-result-notes.identicalResultLimit:unlimited");
  const h = await lead(t, [READ_A, READ_A, READ_A, READ_A, say("Done.")], { identicalResultLimit: null });
  await h.send("Read a.txt.");
  assert.deepEqual(noted(lastResults(h)), []);
});

test("the same result for different arguments gets no note", async (t) => {
  covers(t, "tool-result-notes#other-arguments-not-noted");
  const h = await lead(t, [call("grep", { pattern: "alpha" }), call("grep", { pattern: "alph" }), call("grep", { pattern: "alp" }), say("Done.")], { identicalResultLimit: 3 });
  await h.send("Search.");
  const results = lastResults(h);
  assert.equal(results[0], results[2], "the three results are the same");
  assert.deepEqual(noted(results), []);
});

test("an empty result of a call made with under 64 tokens of room gets the no-room note", async (t) => {
  covers(t, "tool-result-notes#no-room-noted", "tool-result-notes.noRoomNote:on");
  // The scripted model's window is 32,000 tokens; the answer that makes the call reports 31,950 in and 10 out.
  const full = { usage: { prompt_tokens: 31950, completion_tokens: 10 } };
  const h = await lead(t, [call("echo_text", { text: "" }, full), call("echo_text", { text: "" }), say("Done.")], { noRoomNote: true });
  await h.send("Echo.");
  const [squeezed, roomy] = lastResults(h);
  assert.equal(squeezed, noRoomNote("echo_text"), "the note follows the empty result");
  assert.doesNotMatch(roomy, /No room/, "the same empty result with room to spare is not noted");
});

test("with the no-room note off, an empty result with no room is left empty", async (t) => {
  covers(t, "tool-result-notes.noRoomNote:off");
  const full = { usage: { prompt_tokens: 31950, completion_tokens: 10 } };
  const h = await lead(t, [call("echo_text", { text: "" }, full), say("Done.")], { noRoomNote: false });
  await h.send("Echo.");
  assert.doesNotMatch(lastResults(h)[0], /No room/);
});

test("under user-message, the note is a user message after the result", async (t) => {
  covers(t, "tool-result-notes#identical-noted");
  const h = await lead(t, [READ_A, READ_A, say("Done.")], { identicalResultLimit: 2 }, { noticePlacement: "user-message" });
  await h.send("Read a.txt.");
  const messages = h.requests()[2].body.messages;
  const last = messages.at(-1);
  assert.equal(messages.at(-2).role, "tool");
  assert.doesNotMatch(messages.at(-2).content, /returned exactly this/);
  assert.equal(last.role, "user");
  assert.equal(last.content.map((part) => part.text).join(""), identicalResultNote("read", 2).trim());
});
