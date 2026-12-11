import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import research, { PLUGIN, researchRefusal, researchTable, TOOL_PLUGIN } from "./family.mjs";

const LEAD = { id: "lead", name: "Lead", tools: ["deep_research"], prompt: "Be thorough.", models: [{ providerId: "local", modelId: "m", contextWindow: 16000 }] };
const DEFINITION = { providers: [{ id: "local", kind: "openai-compatible", api: "openai", baseURL: "http://127.0.0.1:8080/v1" }], agents: [LEAD, { id: "other", name: "Other", tools: [] }] };
const OPTIONS = { "deep-research-mode": { deepResearch: true, researchPlanApproval: true, researchMaxSteps: 5, researchMaxSources: 9, researchReportMaxTokens: 4000 } };

test("the research family is a sound declaration", () => {
  assert.deepEqual(problemsOfFamily(research), []);
});

test("an agent offered deep_research gets the tool in its preset and one root row that runs research for every such agent", () => {
  const out = research.compile({ definition: DEFINITION, agent: LEAD, tools: ["deep_research"], options: OPTIONS, client: { questions: true } });
  assert.deepEqual(out.preset, [{ id: "littlewhale-research-tool", name: TOOL_PLUGIN, config: { preset: "lw-lead" } }]);
  assert.deepEqual(out.surface, { deep_research: { from: "deep_research" } });
  assert.deepEqual(out.root, [{ id: "littlewhale-research", name: PLUGIN, config: { agents: researchTable(DEFINITION, OPTIONS, { questions: true }) } }]);
  assert.deepEqual(out.root[0].config.agents, {
    "lw-lead": {
      maxSteps: 5, maxSources: 9, reportMaxTokens: 4000, approval: true, policy: { allowed: [], blocked: [] },
      settings: { backend: "duckduckgo", searchPageURL: "", encyclopediaURL: "", searchServerURL: "" }, local: true, contextWindow: 16000, instructions: "Be thorough.",
    },
  });
});

test("deep_research is refused, with the reason, when off, when its plan needs answers no client gives, or when the network is denied", () => {
  assert.equal(researchRefusal(DEFINITION, LEAD, { "deep-research-mode": { deepResearch: false } }, { questions: true }), "Deep Research is off for it (deep-research-mode deepResearch)");
  assert.match(researchRefusal(DEFINITION, LEAD, OPTIONS, {}), /this node's client does not answer questions/);
  assert.equal(researchRefusal(DEFINITION, LEAD, { ...OPTIONS, "deep-research-mode": { ...OPTIONS["deep-research-mode"], researchPlanApproval: false } }, {}), null);
  assert.match(researchRefusal(DEFINITION, LEAD, { ...OPTIONS, "network-egress": { shellNetwork: "deny" } }, { questions: true }), /network is denied/);
  const out = research.compile({ definition: DEFINITION, agent: LEAD, tools: ["deep_research"], options: { "deep-research-mode": { deepResearch: false } }, client: {} });
  assert.deepEqual(out, { notes: ["The tool deep_research is not offered to Lead: Deep Research is off for it (deep-research-mode deepResearch)."] });
});
