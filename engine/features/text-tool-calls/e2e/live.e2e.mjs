// The tool-call features on a live small model: a model that calls its tools properly, and writes ordinary prose,
// is not changed by text-tool-calls, tool-call-repair, or untrusted-content.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

liveTest("a live small model's own tool call and its prose reach the runtime untouched", async (t, live) => {
  covers(t, "text-tool-calls#native-call-untouched-live", "tool-call-repair#native-call-untouched-live");
  const h = await liveHarness(t, {
    features: ["text-tool-calls", "tool-call-repair", "untrusted-content"],
    agents: [{ tools: ["read"], prompt: "You are a helpful assistant who works on files in the current folder." }],
    files: { "note.txt": "The secret word is lighthouse." },
  }, live);
  const answer = await h.send("Read the file note.txt in the current folder and tell me the secret word it holds.");
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "assistant/message").flatMap((event) => event.data.message.content.filter((block) => block.type === "tool-call"));
  assert.ok(calls.some((block) => block.name === "read"), `the model called ${calls.map((block) => block.name).join(", ") || "no tool"}`);
  assert.ok(calls.every((block) => !block.id.startsWith("call_text_")), "a call came from text");
  assert.equal(h.eventsOf("notice").filter((event) => /tool call|arguments|repaired/i.test(event.text)).length, 0);
  assert.match(answer.text, /lighthouse/i);
});
