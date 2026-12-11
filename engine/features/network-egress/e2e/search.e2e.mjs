// The website policy and web_search: an agent with both web tools reads the policy once, and its search is scoped
// and filtered by it, against a search engine on the loopback interface (the web-search feature's search-site.mjs).
import assert from "node:assert/strict";
import { call, covers, harness, say, systemText, test } from "../../../testing/index.mjs";
import { startSearchSite } from "../../web-search/e2e/search-site.mjs";

test("an agent with web_search and web_fetch reads the website policy once, and its search is scoped to the allowed domains", async (t) => {
  covers(t, "network-egress#search-scoped");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: ["network-egress", "web-search"],
    options: { "network-egress": { websiteAllowedDomains: ["127.0.0.1"] }, "web-search": { searchPageURL: site.pageURL, encyclopediaURL: site.apiURL } },
    agents: [{ tools: ["web_search", "web_fetch"] }],
    script: [call("web_search", { queries: ["whales"] }), say("Done.")],
  });
  await h.send("Search for whales.");
  const system = systemText(h.requests()[0]);
  assert.equal(system.split("Website access limits are enforced by the application.").length, 2, system);
  assert.deepEqual(site.queries.page, ["whales (site:127.0.0.1)"]);
  const { text, error } = h.lastToolResult();
  assert.equal(error, false, text);
  assert.doesNotMatch(text, /ocean\.example\.org/);
});
