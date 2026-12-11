// The knowledge family on a live small model, with OpenRouter's embeddings model as the harness's embeddings service:
// asked in plain words about something only a document of its folder says, the model searches with knowledge_search
// unaided and gets the document's passage; asked to rank sentences by meaning, it calls embed. Runs with
// LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

/** The tools a session called, by name. */
const calledTools = (h) => h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);

liveTest("a live small model asked about something only a document says searches the knowledge index and gets the passage", async (t, live) => {
  covers(t, "tool.knowledge_search:live");
  const h = await liveHarness(t, {
    agents: [{ tools: ["knowledge_search"], prompt: "You are a helpful assistant. Look up facts in the files of your folder before you answer." }],
    services: { embeddings: {} },
    files: {
      "handbook/security.md": "# Security\n\nThe vault on deck three opens with the passphrase CORAL-LANTERN-58. Only the quartermaster may change it.",
      "handbook/meals.md": "# Meals\n\nBreakfast is served at seven, dinner at eight.",
    },
  }, live);
  const answer = await h.send("What is the passphrase of the vault on deck three? Look it up in the handbook.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("knowledge_search"), `the model called ${calledTools(h).join(", ") || "no tool"}`);
  const results = h.sessionEvents().filter((event) => event.type === "tool/result").map((event) => JSON.stringify(event.data.message.content));
  assert.ok(results.some((text) => text.includes("CORAL-LANTERN-58")), "a search returned the passage that holds the answer");
});

liveTest("a live small model asked to rank sentences by meaning calls embed", async (t, live) => {
  covers(t, "tool.embed:live");
  const h = await liveHarness(t, { agents: [{ tools: ["embed"], prompt: "You are a helpful assistant." }], services: { embeddings: {} } }, live);
  const answer = await h.send('Use the embed tool to rank these sentences by how close they are in meaning to "a large sea animal": "The whale surfaced.", "I bought bread.", "Dolphins swim fast."');
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("embed"), `the model called ${calledTools(h).join(", ") || "no tool"}`);
  assert.equal(h.lastToolResult()?.error, false, h.lastToolResult()?.text);
});
