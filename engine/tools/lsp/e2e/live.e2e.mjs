// The lsp family on a live small model, against the word server put on the PATH as `typescript-language-server`:
// asked in plain words, the model finds a definition and the references of a function. Runs with
// LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { after, before } from "node:test";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { serverOnPath } from "./server-bin.mjs";

let off;
before(async () => {
  off = await serverOnPath();
});
after(() => off());

const SOURCE = "function greet(name) {\n  return `hi ${name}`;\n}\n\nconst a = greet('x');\nconst b = greet('y');\n";

liveTest("a live small model asks the language server for a definition and its references", async (t, live) => {
  covers(t, "tool.lsp:live");
  const h = await liveHarness(t, { agents: [{ tools: ["lsp"], prompt: "You are a coding assistant. Use the lsp tool to navigate code." }], files: { "src/main.ts": SOURCE } }, live);
  const answer = await h.send(
    "In src/main.ts, line 5 is `const a = greet('x');` and the word greet starts at column 11. Use the lsp tool to find where greet is defined, then find all its references. Tell me the line of the definition.",
  );
  assert.equal(answer.error, false, answer.text);
  const operations = h.sessionEvents().filter((event) => event.type === "tool/call" && event.data.name === "lsp").map((event) => JSON.stringify(event.data));
  assert.ok(operations.some((text) => /goToDefinition|findReferences/.test(text)), `the model asked ${operations.join(", ") || "nothing"}`);
  assert.match(answer.text, /\b1\b|line one/i);
});
