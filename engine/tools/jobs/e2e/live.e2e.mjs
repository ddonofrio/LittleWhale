// The jobs family on a live small model: asked in plain words, the model follows and stops background commands
// with `job_output`, `job_list`, and `job_kill` unaided. Runs with LITTLEWHALE_E2E=live or all, and is skipped
// without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

const AGENT = { tools: ["bash", "job_output", "job_list", "job_kill"], prompt: "You are a helpful assistant with a shell in the current folder. You can run commands in the background and follow them as jobs." };

/** The tool calls a node's sessions logged, by name. */
function calledTools(h) {
  return h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
}

liveTest("a live small model reads the output of a background command it started", async (t, live) => {
  covers(t, "tool.job_output:live");
  if (process.platform === "win32") return t.skip("bash runs on POSIX");
  const h = await liveHarness(t, { agents: [AGENT] }, live);
  const answer = await h.send("Run the command `sleep 2; echo the-word-is-kelp` in the background, then read the job's output once it has finished and tell me the word it printed.");
  assert.equal(answer.error, false, answer.text);
  const calls = calledTools(h);
  assert.ok(calls.includes("job_output"), `the model called ${calls.join(", ") || "no tool"}`);
  assert.match(answer.text, /kelp/i);
});

liveTest("a live small model lists its background jobs and stops one", async (t, live) => {
  covers(t, "tool.job_list:live", "tool.job_kill:live");
  if (process.platform === "win32") return t.skip("bash runs on POSIX");
  const h = await liveHarness(t, { agents: [AGENT] }, live);
  const answer = await h.send("Start `sleep 600` in the background. Then list your background jobs, and stop that job.");
  assert.equal(answer.error, false, answer.text);
  const calls = calledTools(h);
  assert.ok(calls.includes("job_list"), `the model called ${calls.join(", ") || "no tool"}`);
  assert.ok(calls.includes("job_kill"), `the model called ${calls.join(", ") || "no tool"}`);
});
