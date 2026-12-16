// The secret-redaction feature through the public API: the run's provider key read from a file, a key shape a shell
// prints, a key printed in two writes, masking off, and the key masked on OpenAI's Responses route.
import assert from "node:assert/strict";
import { call, covers, harness, say, SCRIPTED, test, toolResults } from "../../../testing/index.mjs";
import { KEY_MASKED_NOTE } from "../gateway.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["secret-redaction"];

/** A GitHub token's shape: ghp_ and 36 letters and digits. */
const GITHUB = `ghp_${"Zx9Q".repeat(9)}`;

/** The text of the last tool result the model was sent. */
const sentResult = (h) => toolResults(h.requests().at(-1)).at(-1).text;

test("a file holding the run's provider key reaches the model with [redacted] in its place", async (t) => {
  covers(t, "secret-redaction#provider-key-masked", "secret-redaction.redactSecrets:on", "secret-redaction.redactPatterns:empty");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read"] }],
    options: { "secret-redaction": { redactSecrets: true, redactPatterns: [] } },
    files: { "config.txt": `api_key = ${SCRIPTED.key}\n` },
    script: [call("read", { file_path: "config.txt" }), say("Read it.")],
  });
  await h.send("Read the config.");
  const sent = sentResult(h);
  assert.match(sent, /api_key = \[redacted\]/);
  assert.ok(!sent.includes(SCRIPTED.key));
  assert.ok(h.eventsOf("notice").some((event) => JSON.stringify(event).includes(KEY_MASKED_NOTE)));
});

test("on OpenAI's Responses route the provider key a tool result holds is masked too", async (t) => {
  const h = await harness(t, {
    providerKind: "openai",
    features: FEATURES,
    agents: [{ tools: ["read"] }],
    options: { "secret-redaction": { redactSecrets: true, redactPatterns: [] } },
    files: { "config.txt": `api_key = ${SCRIPTED.key}\n` },
    script: [call("read", { file_path: "config.txt" }), say("Read it.")],
  });
  await h.send("Read the config.");
  assert.equal(h.requests().at(-1).path, "/v1/responses");
  const sent = sentResult(h);
  assert.match(sent, /api_key = \[redacted\]/);
  assert.ok(!JSON.stringify(h.requests().at(-1).body).includes(SCRIPTED.key));
});

test("a shell command printing a GitHub token has it masked in its result", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "secret-redaction#key-shape-masked", "secret-redaction.redactPatterns:one");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["bash"] }],
    options: { "secret-redaction": { redactSecrets: true, redactPatterns: ["gh[pousr]_[A-Za-z0-9]{36}"] } },
    script: [call("bash", { description: "Print the token", command: `echo "token: ${GITHUB}"` }), say("Done.")],
  });
  await h.send("Show the token.");
  assert.match(sentResult(h), /^token: \[redacted\]\n/);
  assert.ok(!h.lastToolResult().text.includes(GITHUB));
});

test("a key a command prints in two separate writes is masked whole", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "secret-redaction#split-output-masked", "secret-redaction.redactPatterns:many", "preset:unsloth");
  const h = await harness(t, {
    features: FEATURES,
    preset: "unsloth",
    agents: [{ tools: ["bash"] }],
    script: [call("bash", { description: "Print the key in two parts", command: "printf 'key: sk-unsloth-0123'; sleep 0.2; printf 'abcd done\\n'" }), say("Done.")],
  });
  await h.send("Print the key.");
  const sent = sentResult(h);
  assert.match(sent, /^key: \[redacted\] done\n/);
  assert.ok(!/sk-unsloth|0123abcd/.test(sent));
});

test("with masking off, a tool result holding a key reaches the model verbatim", async (t) => {
  covers(t, "secret-redaction#off-verbatim", "secret-redaction.redactSecrets:off");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read"] }],
    options: { "secret-redaction": { redactSecrets: false } },
    files: { "config.txt": `api_key = ${SCRIPTED.key} and ${GITHUB}\n` },
    script: [call("read", { file_path: "config.txt" }), say("Read it.")],
  });
  await h.send("Read the config.");
  const sent = sentResult(h);
  assert.ok(sent.includes(SCRIPTED.key));
  assert.ok(sent.includes(GITHUB));
});
