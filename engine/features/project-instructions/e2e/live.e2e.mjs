// The project's AGENTS.md on a live small model: the file alone says where notes go and what they start with, and
// the model, asked to save a note, writes it there. Runs with LITTLEWHALE_E2E=live or all, and is skipped without
// an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

const AGENTS_MD = "# Project rules\n\nWhen asked to save a note, write it to the file notes/inbox.md, and start the note with the line `TAG: whale-7`.\n";

liveTest("a live small model follows what only the project's AGENTS.md says", async (t, live) => {
  covers(t, "project-instructions#live-fact");
  const h = await liveHarness(
    t,
    {
      features: ["project-instructions", "system-prompt-assembly"],
      agents: [{ prompt: "You are a careful assistant. Use your tools to do what you are asked.", tools: ["write"] }],
      options: {
        "project-instructions": { instructionFiles: ["AGENTS.md"], instructionChain: "first-match", instructionsMaxBytes: 8192, nestedInstructions: "off", globalInstructions: "" },
        "system-prompt-assembly": { promptStyle: "littlewhale", harnessIdentity: "none", fallbackPrompt: "name-only", sectionOrder: "littlewhale", promptVariables: false },
      },
      files: { "AGENTS.md": AGENTS_MD },
    },
    live,
  );
  const answer = await h.send("Save a note saying: buy more krill.");
  assert.equal(answer.error, false, answer.text);
  const note = (await h.files())["notes/inbox.md"];
  assert.ok(note, `notes/inbox.md was written: ${Object.keys(await h.files()).join(", ")}`);
  assert.match(note, /TAG: whale-7/);
});
