// deep_research live: a small live model hands a question to deep_research unaided, and the run, on the same model,
// plans, searches the fixture search engine, and reports with a gathered source. Runs with LITTLEWHALE_E2E=live or
// all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { startSearchSite } from "../../../features/web-search/e2e/search-site.mjs";
import { finished, records } from "./scripts.mjs";

liveTest("a live small model hands a research question to deep_research, and the run reports with a gathered source", async (t, live) => {
  covers(t, "tool.deep_research:live", "deep-research-mode#live-research");
  const site = await startSearchSite(t);
  const h = await liveHarness(t, {
    features: ["deep-research-mode", "web-search"],
    options: { "deep-research-mode": { deepResearch: true, researchPlanApproval: false, researchMaxSteps: 3, researchReportMaxTokens: 4096 }, "web-search": { searchPageURL: site.pageURL, encyclopediaURL: site.apiURL } },
    agents: [{ tools: ["deep_research"], prompt: "You are a research assistant." }],
  }, live);
  const answer = await h.send("Please research this for me: what do blue whales eat, and how much do they eat in a day?");
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  assert.ok(calls.includes("deep_research"), `the model called ${calls.join(", ") || "no tool"}`);
  const done = await finished(h, 300_000);
  for (const event of h.events.filter((item) => item.type === "feature" && item.name === "research")) t.diagnostic(`${event.data.phase}${event.data.input ? `: ${event.data.input}` : ""}`);
  assert.equal(done.status, "completed", done.text);
  assert.ok(site.queries.page.length > 0, "the run searched nothing");
  assert.ok(done.sources.some((source) => source.url.startsWith(site.base)), `the run gathered ${done.sources.map((source) => source.url).join(", ")}`);
  assert.match(done.text, new RegExp(`\\]\\(${site.base.replace(/[.]/g, "\\.")}/`));
  t.diagnostic(`the run made ${records(h.sessionEvents(), "step").length} steps`);
});
