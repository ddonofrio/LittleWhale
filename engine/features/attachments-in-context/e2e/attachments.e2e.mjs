// The attachments-in-context feature through the public API: a file given with a message inline, with its path
// note, or as the note alone, and saved in the folder; a long text saved as a file; an attachment too long for the
// window cut to its whole lines, an older one to its path, the cut repeated byte for byte; the option off; the
// wrapper a client's file arrives in without the feature; and an agent's own options.
import assert from "node:assert/strict";
import { covers, harness, say, test } from "../../../testing/index.mjs";
import { contextOptions, smallAgent } from "../../compaction-strategy/e2e/helpers.mjs";

const FEATURES = ["token-budget", "attachments-in-context"];
const options = (own = {}) => contextOptions({ "attachments-in-context": { attachmentDelivery: "inlineWithPathNote", pastedTextAsFileOverChars: 4000, cutOversizedAttachments: true, ...own } }, FEATURES);

/** The text parts of the user message the request's last user turn sent, joined. */
const userParts = (request, from = -1) => {
  const users = request.body.messages.filter((message) => message.role === "user" && !JSON.stringify(message.content).includes("<system-reminder>"));
  const content = users.at(from).content;
  return typeof content === "string" ? [content] : content.map((part) => part.text ?? "");
};

/** A file of `count` numbered lines. */
const lines = (count) => Array.from({ length: count }, (_, index) => `line ${String(index + 1).padStart(5, "0")}`).join("\n");

async function open(t, { own = {}, features = FEATURES, agent = {}, agentOptions, preset, replies = 3 } = {}) {
  return harness(t, {
    features,
    ...(preset ? { preset } : {}),
    agents: [smallAgent({ contextWindow: 100000, ...agent })],
    options: features.length ? options(own) : {},
    ...(agentOptions ? { agentOptions } : {}),
    script: Array.from({ length: replies }, (_, index) => say(`Answer ${index}.`)),
  });
}

const NOTES = { name: "notes.md", text: "alpha\nbeta" };

test("inline with its path, the note names the saved file, then the whole text follows in its wrapper", async (t) => {
  covers(t, "attachments-in-context#inline-with-note", "attachments-in-context.attachmentDelivery:inlineWithPathNote", "preset:littlewhale");
  const h = await open(t, { preset: "littlewhale" });
  const answer = await h.send({ text: "Summarize the notes.", files: [NOTES] });
  assert.equal(answer.error, false, answer.text);
  const parts = userParts(h.requests()[0]);
  assert.equal(parts[0], "Summarize the notes.");
  assert.equal(parts[1], `[notes.md: its text is below, so answer from it. The read tool has the file at path = "attachments/notes.md"]\n<attachment name=notes.md>\nalpha\nbeta\n</attachment>`);
  assert.equal((await h.files())["attachments/notes.md"], "alpha\nbeta");
});

test("inline, the file's text arrives in its wrapper alone", async (t) => {
  covers(t, "attachments-in-context.attachmentDelivery:inline");
  const h = await open(t, { own: { attachmentDelivery: "inline" } });
  await h.send({ text: "Read it.", files: [NOTES] });
  assert.equal(userParts(h.requests()[0])[1], "<attachment name=notes.md>\nalpha\nbeta\n</attachment>");
});

test("as a path note, the request holds no text of the file, only where it is", async (t) => {
  covers(t, "attachments-in-context#path-note-only", "attachments-in-context.attachmentDelivery:pathNote");
  const h = await open(t, { own: { attachmentDelivery: "pathNote" } });
  await h.send({ text: "Read it.", files: [NOTES] });
  const parts = userParts(h.requests()[0]);
  assert.equal(parts[1], `[notes.md is saved at attachments/notes.md in your folder; open it with the read tool, where path = "attachments/notes.md"]`);
  assert.ok(!parts.join("").includes("alpha"));
});

test("a text longer than the limit is saved as a file and given as a pasted text", async (t) => {
  covers(t, "attachments-in-context#paste-as-file", "attachments-in-context.pastedTextAsFileOverChars:typical");
  const h = await open(t, { own: { attachmentDelivery: "inline" } });
  const text = `Quarterly figures\n${"9".repeat(6000)}`;
  await h.send(text);
  assert.equal(userParts(h.requests()[0])[0], `<pasted_text name=Quarterly figures.txt bytes=${text.length}>\n${text}\n</pasted_text>`);
  assert.equal((await h.files())["attachments/Quarterly figures.txt"], text);
});

test("at the smallest limit a 600-character text is a file; at the largest, or with no limit, it stays inline", async (t) => {
  covers(t, "attachments-in-context.pastedTextAsFileOverChars:min", "attachments-in-context.pastedTextAsFileOverChars:max", "attachments-in-context.pastedTextAsFileOverChars:unlimited");
  const text = "w".repeat(600);
  for (const [limit, file] of [[500, true], [1000000, false], [null, false]]) {
    const h = await open(t, { own: { pastedTextAsFileOverChars: limit } });
    await h.send(text);
    assert.equal(userParts(h.requests()[0])[0].includes("<pasted_text"), file, String(limit));
  }
});

test("over the budget the newest attachment is cut to its first whole lines, and the cut is the same in the next request", async (t) => {
  covers(t, "attachments-in-context#newest-cut", "attachments-in-context#cut-stable", "attachments-in-context.cutOversizedAttachments:on");
  const h = await open(t, { agent: { contextWindow: 4000 } });
  await h.send({ text: "Look.", files: [{ name: "big.log", text: lines(5000) }] });
  const [first] = h.requests();
  const cut = userParts(first)[1];
  assert.match(cut, /^\[big\.log: its text is below/);
  assert.match(cut, /\n<\/attachment>\n\[big\.log is too long for the context window: only its first \d+ of 5000 lines are above\. The whole file is at path = "attachments\/big\.log" in your folder, so read the part you need with the read tool instead of answering from this excerpt\.\]$/);
  assert.ok(cut.includes("line 00001\n") && !cut.includes("line 05000"));
  await h.send("And?");
  assert.equal(userParts(h.requests()[1], -2)[1], cut);
  assert.equal((await h.files())["attachments/big.log"], lines(5000));
});

test("over the budget an older message's attachment shrinks to the note naming its path", async (t) => {
  covers(t, "attachments-in-context#older-path-only");
  const h = await open(t, { agent: { contextWindow: 4000 } });
  await h.send({ text: "First.", files: [{ name: "one.log", text: lines(5000) }] });
  await h.send({ text: "Second.", files: [{ name: "two.log", text: lines(5000) }] });
  const second = h.requests()[1];
  assert.equal(userParts(second, -2)[1], `[one.log (5000 lines) is too long for the context window to show. The whole file is at path = "attachments/one.log" in your folder, so read the part you need with the read tool.]`);
  assert.match(userParts(second)[1], /only its first \d+ of 5000 lines are above/);
});

test("with cutting off, an attachment is sent whole however long", async (t) => {
  covers(t, "attachments-in-context.cutOversizedAttachments:off", "preset:kilo");
  const h = await open(t, { agent: { contextWindow: 4000 }, own: { cutOversizedAttachments: false } });
  await h.send({ text: "Look.", files: [{ name: "big.log", text: lines(5000) }] });
  assert.ok(userParts(h.requests()[0])[1].includes("line 05000"));
});

test("without the feature, a client's file reaches the model inline in its wrapper", async (t) => {
  covers(t, "attachments-in-context#wrapper-without-feature");
  const h = await open(t, { features: [] });
  await h.send({ text: "Read it.", files: [NOTES] });
  assert.equal(userParts(h.requests()[0])[1], "<attachment name=notes.md>\nalpha\nbeta\n</attachment>");
  assert.deepEqual(await h.files(), {});
});

test("an agent's own delivery and cutting override the harness's", async (t) => {
  covers(t, "attachments-in-context.attachmentDelivery:per-agent", "attachments-in-context.cutOversizedAttachments:per-agent");
  const h = await open(t, { agent: { contextWindow: 4000 }, own: { attachmentDelivery: "inline", cutOversizedAttachments: false }, agentOptions: { lead: { "attachments-in-context": { attachmentDelivery: "inlineWithPathNote", cutOversizedAttachments: true } } } });
  await h.send({ text: "Look.", files: [{ name: "big.log", text: lines(5000) }] });
  const part = userParts(h.requests()[0])[1];
  assert.match(part, /^\[big\.log: its text is below/);
  assert.match(part, /only its first \d+ of 5000 lines are above/);
});
