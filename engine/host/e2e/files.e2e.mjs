// The files of a message through the public API: each reaches the lead as one text block in the attachment wrapper,
// after the message's text, and files that cannot be sent are refused before anything runs.
import assert from "node:assert/strict";
import { harness, say, test } from "../../testing/index.mjs";

test("a message's files reach the lead after its text, each in the attachment wrapper", async (t) => {
  const h = await harness(t, { script: [say("Read.")] });
  const answer = await h.send({ text: "Here are two files.", files: [{ name: "a.txt", text: "one" }, { name: "b.txt", text: "two" }] });
  assert.equal(answer.error, false, answer.text);
  const user = h.requests()[0].body.messages.find((message) => message.role === "user");
  assert.deepEqual(user.content.map((part) => part.text), ["Here are two files.", "<attachment name=a.txt>\none\n</attachment>", "<attachment name=b.txt>\ntwo\n</attachment>"]);
});

test("a message of files alone is sent, and a file without its text is refused", async (t) => {
  const h = await harness(t, { script: [say("Read.")] });
  const answer = await h.send({ files: [{ name: "a.txt", text: "one" }] });
  assert.equal(answer.error, false, answer.text);
  await assert.rejects(h.node.send({ text: "Look.", files: [{ name: "doc.pdf" }] }), (error) => error.code === "INVALID_REQUEST" && /needs its text/.test(error.message));
});
