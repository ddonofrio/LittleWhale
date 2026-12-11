// The shell family on a live small model: asked in plain words, the model runs a command through `bash` unaided.
// Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

/** The tool calls a node's sessions logged, by name. */
function calledTools(h) {
  return h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
}

liveTest("a live small model asked to count a file's lines runs a shell command", async (t, live) => {
  covers(t, "tool.bash:live");
  if (process.platform === "win32") return t.skip("bash runs on POSIX");
  const h = await liveHarness(t, { agents: [{ tools: ["bash"], prompt: "You are a helpful assistant with a shell in the current folder." }], files: { "numbers.txt": "1\n2\n3\n4\n5\n6\n7\n" } }, live);
  const answer = await h.send("Use the shell to count the lines of numbers.txt, then tell me the number.");
  assert.equal(answer.error, false, answer.text);
  const calls = calledTools(h);
  assert.ok(calls.includes("bash"), `the model called ${calls.join(", ") || "no tool"}`);
  assert.match(answer.text, /7|seven/i);
});
