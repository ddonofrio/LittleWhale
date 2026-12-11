// The web-search feature's backends through the public API, on the scripted model: web_search against the
// encyclopedia alone and against a SearXNG server on the loopback interface (search-site.mjs), and the search
// server backend without an address.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames } from "../../../testing/index.mjs";
import { startSearchSite } from "./search-site.mjs";

test("the encyclopedia backend searches Wikipedia's API alone", async (t) => {
  covers(t, "web-search.searchBackend:wikipedia", "web-search.searchPageURL:empty");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: ["web-search"],
    options: { "web-search": { searchBackend: "wikipedia", encyclopediaURL: site.apiURL } },
    agents: [{ tools: ["web_search"] }],
    script: [call("web_search", { queries: ["blue whale"] }), say("Found it.")],
  });
  await h.send("Search the encyclopedia for the blue whale.");
  const { text, error } = h.lastToolResult();
  assert.equal(error, false, text);
  assert.match(text, /\[Blue whale\]\(http:\/\/127\.0\.0\.1:\d+\/wiki\/Blue_whale\)/);
  assert.doesNotMatch(text, /Wikipedia-only/);
  assert.deepEqual(site.queries.page, []);
  assert.deepEqual(site.queries.api, ["blue whale"]);
});

test("the search server backend reads the user's SearXNG server", async (t) => {
  covers(t, "web-search.searchBackend:searxng", "web-search.searchServerURL:set", "web-search.encyclopediaURL:empty");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: ["web-search"],
    options: { "web-search": { searchBackend: "searxng", searchServerURL: site.serverURL } },
    agents: [{ tools: ["web_search"] }],
    script: [call("web_search", { queries: ["krill"] }), say("Found it.")],
  });
  await h.send("Search for krill.");
  const { text, error } = h.lastToolResult();
  assert.equal(error, false, text);
  assert.match(text, /\[Krill and the ocean\]\(http:\/\/127\.0\.0\.1:\d+\/pages\/krill\)/);
  assert.deepEqual(site.queries.server, ["krill"]);
  assert.deepEqual(site.queries.page, []);
});

test("the search server backend without an address is not offered, and a note says why", async (t) => {
  covers(t, "web-search.searchServerURL:empty", "web-search#server-unnamed");
  const h = await harness(t, {
    features: ["web-search"],
    options: { "web-search": { searchBackend: "searxng", searchServerURL: "" } },
    agents: [{ tools: ["web_search"] }],
    script: [say("No search.")],
  });
  assert.deepEqual(h.node.notes, ["The tool web_search is not offered to Lead: the search backend is your own search server, and searchServerURL names none."]);
  await h.send("Search.");
  assert.deepEqual(toolNames(h.requests()[0]), []);
});
