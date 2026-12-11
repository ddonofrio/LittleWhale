// The knowledge family through the public API, on the scripted model: knowledge_search over the environment's files
// (by words, by meaning with an embeddings service, in a folder, and its refusals), and embed (vectors, ranking, its
// limits, its provider's error, and a harness without the service). The conversation scope's tests are the
// conversation-archive feature's (features/conversation-archive/e2e).
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, fail, harness, say, test, toolNames } from "../../../testing/index.mjs";
import { embeddingOf } from "../../../testing/scripted-model/endpoints.mjs";

/** Files of an environment: a note about a launch code, and code. */
const FILES = {
  "docs/launch.md": "# Launch\n\nThe launch code for the ship is ZEPHYR-42. Keep it secret.",
  "src/sort.js": "export function sortNumbers(list) {\n  return [...list].sort((a, b) => a - b);\n}\n",
  "src/notes/readme.txt": "Helpers for sorting live in src.",
};

/** A harness whose lead calls knowledge_search with `args`, then answers. */
function searching(t, args, spec = {}) {
  return harness(t, { agents: [{ tools: ["knowledge_search"] }], files: FILES, script: [call("knowledge_search", args), say("Found.")], ...spec });
}

test("knowledge_search finds a passage of a file by its words and names its source and lines", async (t) => {
  covers(t, "tool.knowledge_search:valid");
  const h = await searching(t, { query: "What is the launch code?" });
  await h.send("Find the launch code.");
  assert.deepEqual(toolNames(h.requests()[0]), ["knowledge_search"]);
  const result = h.lastToolResult();
  assert.equal(result.error, false);
  assert.match(result.text, /^<chunk id="1" source="docs\/launch\.md" lines="1-3">\n# Launch\n\nThe launch code for the ship is ZEPHYR-42\. Keep it secret\.\n<\/chunk>/);
});

test("knowledge_search keeps to the folder its path names", async (t) => {
  covers(t, "tool.knowledge_search:path");
  const h = await searching(t, { query: "sort helpers launch", path: "src" });
  await h.send("Search src.");
  const sources = [...h.lastToolResult().text.matchAll(/source="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(sources.length >= 1);
  assert.ok(sources.every((source) => source.startsWith("src/")), sources.join(", "));
});

test("with an embeddings service knowledge_search finds a passage by meaning that shares no word with the query", async (t) => {
  covers(t, "tool.knowledge_search:dense");
  // The scripted embedder gives the query the vector of the note's passage, so only meaning links them.
  const passage = FILES["docs/launch.md"];
  const h = await searching(t, { query: "secret starship phrase", top_k: 1 }, {
    services: { embeddings: {} },
    endpoints: { embeddings: ({ body }) => ({ object: "list", model: body.model, data: body.input.map((text, index) => ({ object: "embedding", index, embedding: embeddingOf(text === "secret starship phrase" ? passage : text, 16) })) }) },
  });
  await h.send("Find it by meaning.");
  assert.match(h.lastToolResult().text, /source="docs\/launch\.md"/);
  const embedded = h.model.requests.filter((request) => request.path === "/v1/embeddings");
  assert.ok(embedded.length >= 2, "the files and the query were embedded");
  assert.ok(embedded.every((request) => request.body.model === "embeddings"));
});

test("knowledge_search without a query is refused with a sentence the model can act on", async (t) => {
  covers(t, "tool.knowledge_search:invalid-arguments");
  const h = await searching(t, { scope: "files" });
  await h.send("Search.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /query/);
});

test("knowledge_search in a folder that does not exist says so, and an unknown scope is refused", async (t) => {
  covers(t, "tool.knowledge_search:failure");
  const h = await harness(t, {
    agents: [{ tools: ["knowledge_search"] }],
    files: FILES,
    script: [call("knowledge_search", { query: "x", path: "nowhere" }), call("knowledge_search", { query: "   " }), say("Done.")],
  });
  await h.send("Search nowhere.");
  const results = h.sessionEvents().filter((event) => event.type === "tool/result").map((event) => event.data.message);
  assert.match(results[0].content[0].text, /There is no folder nowhere in your folder to search\. Leave path empty to search every file\./);
  assert.equal(results[0].isError, true);
  assert.match(results[1].content[0].text, /Error: query is empty\./);
});

test("knowledge_search with a path outside the environment is refused", async (t) => {
  covers(t, "tool.knowledge_search:boundary");
  const h = await searching(t, { query: "passwords", path: "../.." });
  await h.send("Search outside.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /path must be within the current workspace/);
});

test("knowledge_search returns at most 50 passages however many are asked for", async (t) => {
  covers(t, "tool.knowledge_search:limits");
  const many = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`notes/n${index}.md`, `Note ${index} mentions the lighthouse.`]));
  const h = await harness(t, { agents: [{ tools: ["knowledge_search"] }], files: many, script: [call("knowledge_search", { query: "lighthouse", top_k: 500 }), say("Many.")] });
  await h.send("Find every lighthouse.");
  assert.equal((h.lastToolResult().text.match(/<chunk /g) ?? []).length, 50);
});

test("embed returns one vector per text, from the embeddings service", async (t) => {
  covers(t, "tool.embed:valid");
  const h = await harness(t, { agents: [{ tools: ["embed"] }], services: { embeddings: {} }, script: [call("embed", { texts: ["alpha", "beta"] }), say("Embedded.")] });
  await h.send("Embed two words.");
  const result = JSON.parse(h.lastToolResult().text);
  assert.equal(result.model, "embeddings");
  assert.equal(result.dimensions, 16);
  assert.deepEqual(result.embeddings[0].map((value) => Math.round(value * 1e6)), embeddingOf("alpha", 16).map((value) => Math.round(value * 1e6)));
});

test("embed with a query ranks the texts by similarity and returns no vectors", async (t) => {
  covers(t, "tool.embed:query");
  const h = await harness(t, { agents: [{ tools: ["embed"] }], services: { embeddings: {} }, script: [call("embed", { texts: ["alpha", "beta", "gamma"], query: "beta", top_k: 2 }), say("Ranked.")] });
  await h.send("Rank them.");
  const result = JSON.parse(h.lastToolResult().text);
  assert.equal(result.matches.length, 2);
  assert.deepEqual(result.matches[0], { index: 1, score: 1, text: "beta" });
  assert.equal("embeddings" in result, false);
});

test("embed is not offered without an embeddings service, and a note says why", async (t) => {
  covers(t, "tool.embed:unavailable");
  const h = await harness(t, { agents: [{ tools: ["embed", "knowledge_search"] }], script: [say("No embed.")] });
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), ["knowledge_search"]);
  assert.ok(h.eventsOf("notice").some((event) => /The tool embed is not offered to Lead: it needs the embeddings service, and the harness's definition names no model for it \(services\.embeddings\)\./.test(JSON.stringify(event))), JSON.stringify(h.eventsOf("notice")));
});

test("embed with top_k and no query is refused with a sentence", async (t) => {
  covers(t, "tool.embed:invalid-arguments");
  const h = await harness(t, { agents: [{ tools: ["embed"] }], services: { embeddings: {} }, script: [call("embed", { texts: ["a"], top_k: 3 }), say("Refused.")] });
  await h.send("Embed.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /top_k needs a query/);
});

test("embed reports the provider's error in its words", async (t) => {
  covers(t, "tool.embed:failure");
  const h = await harness(t, {
    agents: [{ tools: ["embed"] }],
    services: { embeddings: {} },
    endpoints: { embeddings: () => fail(400, { message: "This model does not embed." }) },
    script: [call("embed", { texts: ["a"] }), say("Failed.")],
  });
  await h.send("Embed.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /The embeddings service answered with status 400: This model does not embed\./);
});

test("embed refuses more texts than its cap before calling the provider", async (t) => {
  covers(t, "tool.embed:limits");
  const h = await harness(t, { agents: [{ tools: ["embed"] }], services: { embeddings: {} }, script: [call("embed", { texts: Array(2049).fill("x") }), say("Too many.")] });
  await h.send("Embed many.");
  assert.match(h.lastToolResult().text, /texts holds 2049 texts; send at most 2048, in several calls if needed\./);
  assert.equal(h.model.requests.filter((request) => request.path === "/v1/embeddings").length, 0);
});

test("a file written while the node runs is found by the next search", async (t) => {
  covers(t, "tool.knowledge_search:valid");
  const h = await harness(t, {
    agents: [{ tools: ["knowledge_search"] }],
    files: FILES,
    script: [call("knowledge_search", { query: "lighthouse keeper" }), say("Before."), call("knowledge_search", { query: "lighthouse keeper" }), say("After.")],
  });
  await h.send("Search once.");
  assert.doesNotMatch(h.lastToolResult().text, /keeper\.md/);
  await writeFile(join(h.folder, "keeper.md"), "The lighthouse keeper is Ada.");
  await h.send("Search again.");
  assert.match(h.lastToolResult().text, /source="keeper\.md"/);
});
