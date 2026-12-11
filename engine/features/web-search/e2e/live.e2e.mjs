// One real search through the web-search feature's default backend (DuckDuckGo's results page, Wikipedia as the
// fallback), which is skipped, saying why, when the search engine refuses or does not answer automated requests.
// Runs with LITTLEWHALE_E2E=live or all; it needs the network and no model.
import assert from "node:assert/strict";
import { test } from "node:test";
import { e2eMode } from "../../../testing/index.mjs";
import { searchWeb } from "../backend.mjs";

test("one real search through the default backend finds sources", { skip: e2eMode() === "scripted" ? "the real search runs with LITTLEWHALE_E2E=live or all" : false }, async (t) => {
  let found;
  try {
    found = await searchWeb({ query: "blue whale diet krill", settings: { backend: "duckduckgo", searchPageURL: "", encyclopediaURL: "", searchServerURL: "" }, signal: AbortSignal.timeout(30_000) });
  } catch (error) {
    if (error?.code === "RATE_LIMITED" || error?.code === "UNREACHABLE") {
      t.skip(`the search engine refused or did not answer this automated request: ${error.message}`);
      return;
    }
    throw error;
  }
  t.diagnostic(found.fallback ? "DuckDuckGo gave nothing usable; the results came from the Wikipedia fallback" : `DuckDuckGo answered with ${found.sources.length} sources`);
  for (const source of found.sources) t.diagnostic(`${source.title} — ${source.url}`);
  assert.ok(found.sources.length > 0, "no source came back");
  assert.ok(found.sources.every((source) => /^https?:\/\//.test(source.url) && !/duckduckgo\.com/.test(source.url)));
});
