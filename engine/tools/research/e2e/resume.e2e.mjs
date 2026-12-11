// A research run outlives its node: its steps and sources are in the session log, and a node that continues the
// session continues the run after its last recorded step.
import assert from "node:assert/strict";
import { call, covers, hang, harness, say, test } from "../../../testing/index.mjs";
import { startSearchSite } from "../../../features/web-search/e2e/search-site.mjs";
import { audit, finish, finished, plan, planStep, QUESTION, records, report, researchRequests, search, userText } from "./scripts.mjs";

test("a node that continues the session continues an unfinished run after its last recorded step", async (t) => {
  covers(t, "deep-research-mode#resume");
  const site = await startSearchSite(t);
  const h = await harness(t, {
    features: ["deep-research-mode", "web-search"],
    options: { "deep-research-mode": { deepResearch: true, researchPlanApproval: false, researchMaxSteps: 3 }, "web-search": { searchPageURL: site.pageURL, encyclopediaURL: site.apiURL } },
    agents: [{ tools: ["deep_research"] }],
    script: [
      call("deep_research", { question: QUESTION }),
      say("Looking into it."),
      plan([planStep("Diet", "blue whale diet"), planStep("Amount", "krill tonnes")]),
      search("blue whale diet"),
      hang(),
      search("krill tonnes"),
      finish(),
      audit(`${site.base}/pages/blue-whale`),
      report("# Diet\n\nKrill."),
    ],
  });
  const session = h.node.session;
  await h.send(QUESTION);
  await h.seen("session", (event) => event.event?.type === "plugin:littlewhale/deep-research-mode" && event.event.data?.kind === "step");
  await h.requested(5);
  await h.node.close();
  assert.equal(records(h.sessionEvents(session), "finished").length, 0);

  await h.open({ session });
  const done = await finished(h);
  assert.equal(done.status, "completed", done.text);
  assert.deepEqual(site.queries.page, ["blue whale diet", "krill tonnes"]);
  const asked = researchRequests(h.requests());
  assert.equal(asked.planning.length, 1);
  const resumed = asked.decision.at(-2);
  assert.match(userText(resumed), /Actions remaining after this one: 1/);
  assert.match(userText(resumed), /### Searching \(search\)\nInput: blue whale diet/);
  assert.deepEqual(records(h.sessionEvents(session), "step").map((step) => step.position), [0, 1]);
});
