// The deep-research-mode feature's options as the research family reads them, as plain functions: an agent's own
// research options over the harness's. Where a run searches is the web-search feature's (../web-search/rules.mjs).
// The family calls it at compile time; nothing here runs in the runtime.

/** The feature's id, under which a definition holds its options. */
export const FEATURE_ID = "deep-research-mode";

/**
 * The values the family uses when the feature is not mounted: the `littlewhale` preset's, with Deep Research on,
 * since an agent that lists the tool means to use it.
 */
export const DEFAULTS = { deepResearch: true, researchMaxSteps: 8, researchMaxSources: 20, researchPlanApproval: true, researchReportMaxTokens: 8192 };

/**
 * The feature's options for one agent: the harness's, with the agent's own over them.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {{ id: string }} agent
 * @param {Record<string, Record<string, unknown>>} options  every feature's options
 * @returns {typeof DEFAULTS}
 */
export function researchOptions(definition, agent, options) {
  return { ...DEFAULTS, ...options?.[FEATURE_ID], ...definition?.agentOptions?.[agent?.id]?.[FEATURE_ID] };
}
