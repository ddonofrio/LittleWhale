// The code family on a live small model: with its tools presented as programs and asked in plain words, the model
// writes a run_code program that reads a file through its read binding. Runs with LITTLEWHALE_E2E=live or all, and
// is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

liveTest("a live small model with its tools as programs reads a file through run_code", async (t, live) => {
  covers(t, "tool.run_code:live");
  const h = await liveHarness(
    t,
    {
      features: ["tool-presentation"],
      agents: [{ tools: ["read"], prompt: "You are a helpful assistant who works on files in the current folder." }],
      options: { "tool-presentation": { toolPresentation: "ptc" } },
      files: { "secret.txt": "The password is whale-42." },
    },
    live,
  );
  const answer = await h.send("What does the file secret.txt in the current folder say? Read it and tell me.");
  assert.equal(answer.error, false, answer.text);
  const dispatched = h.sessionEvents().filter((event) => event.type === "tool/ptc-dispatch").map((event) => event.data.name);
  assert.ok(dispatched.includes("read"), `the programs called ${dispatched.join(", ") || "no tool"}`);
});
