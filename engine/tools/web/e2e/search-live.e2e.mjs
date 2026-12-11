// web_search live: a small live model searches unaided, against the fixture search engine. Runs with
// LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { startSearchSite } from "../../../features/web-search/e2e/search-site.mjs";

liveTest("a live small model asked to look something up on the web calls web_search", async (t, live) => {
  covers(t, "tool.web_search:live");
  const site = await startSearchSite(t);
  const h = await liveHarness(t, {
    features: ["web-search"],
    options: { "web-search": { searchPageURL: site.pageURL, encyclopediaURL: site.apiURL } },
    agents: [{ tools: ["web_search"], prompt: "You are a helpful assistant who can search the web." }],
  }, live);
  const answer = await h.send("Search the web for what blue whales eat, and tell me in one sentence.");
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  assert.ok(calls.includes("web_search"), `the model called ${calls.join(", ") || "no tool"}`);
  assert.ok(site.queries.page.length > 0, "the search engine received no query");
});
