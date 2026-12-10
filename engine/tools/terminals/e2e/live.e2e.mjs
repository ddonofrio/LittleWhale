// The terminals family on a live small model: asked in plain words, the model works in a persistent terminal
// session unaided. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

const AGENT = {
  tools: ["terminal_open", "terminal_send", "terminal_read", "terminal_signal", "terminal_close", "terminal_list"],
  prompt: "You are a helpful assistant who works in persistent terminal sessions. Open sessions of type \"shell\".",
};

/** The tool calls a node's sessions logged, by name. */
function calledTools(h) {
  return h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
}

liveTest("a live small model keeps a variable across commands of one terminal session, reads it back, and closes the session", async (t, live) => {
  covers(t, "tool.terminal_open:live", "tool.terminal_send:live", "tool.terminal_read:live", "tool.terminal_close:live");
  if (process.platform === "win32") return t.skip("the terminal backend's tests run on POSIX");
  const h = await liveHarness(t, { agents: [AGENT] }, live);
  const answer = await h.send(
    "Open a terminal session. In it, first run `export WHALE=narwhal`, then, as a separate command, run `echo $WHALE`. Then read the session's output with terminal_read, close the session, and tell me what was printed.",
  );
  assert.equal(answer.error, false, answer.text);
  const calls = calledTools(h);
  for (const tool of ["terminal_open", "terminal_send", "terminal_read", "terminal_close"]) assert.ok(calls.includes(tool), `the model called ${calls.join(", ") || "no tool"}`);
  assert.match(answer.text, /narwhal/i);
});

liveTest("a live small model lists its terminal sessions and interrupts a running command", async (t, live) => {
  covers(t, "tool.terminal_list:live", "tool.terminal_signal:live");
  if (process.platform === "win32") return t.skip("the terminal backend's tests run on POSIX");
  const h = await liveHarness(t, { agents: [AGENT] }, live);
  const answer = await h.send("Open a terminal session and run `sleep 600` in it. Then list your terminal sessions, and interrupt the sleep by sending SIGINT to that session.");
  assert.equal(answer.error, false, answer.text);
  const calls = calledTools(h);
  assert.ok(calls.includes("terminal_list"), `the model called ${calls.join(", ") || "no tool"}`);
  assert.ok(calls.includes("terminal_signal"), `the model called ${calls.join(", ") || "no tool"}`);
});
