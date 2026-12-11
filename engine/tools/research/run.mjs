// One research run, as an algorithm over injected effects: plan the question in JSON, have the plan approved, decide
// and take one step at a time (search or read a page) within the run's budgets, then audit the evidence and write
// the report, recover a report the token limit cut, check its citations, and append the sources. Every effect (a
// model call, a search, a fetch, the user's approval, a record in the session log, a progress event) is a function
// the caller passes, so the whole run is testable without a runtime; plugin.mjs passes the real ones. A run that
// starts from a recorded state continues after its last recorded step.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/research_runs.py (`_plan`, `_research`:
// the forced reading of the question's links, the decision call, the fallbacks to the plan, the duplicate check, the
// step notes, the resume from recorded steps, the empty-evidence error, the audit and report calls, the recovery
// pass and the choice between the two reports, the truncation notice; and `_process`'s terminal texts). Left out:
// knowledge-base and MCP lookups beside each search, the optional reading of top results, the model waits and
// switches of a local server, and the lease, which a run inside one node does not need.
import { normalizeAudit, needsRecovery, nextPlanStep, normalizeResearchState, parseAction, parseJsonObject, parsePlan, questionUrls, selectReport } from "../../features/deep-research-mode/parsing.mjs";
import { citationTitle, validateReport } from "../../features/deep-research-mode/citations.mjs";
import { sanitizePublicQuery } from "../../features/deep-research-mode/redaction.mjs";
import {
  agentSystemPrompt, AUDIT_SYSTEM_PROMPT, auditUserMessage, CANCELLED_TEXT, decisionUserMessage, failedText, INCOMPLETE_REPORT, lengthLimitText, NO_ANSWERER_TEXT, NO_REPORT_ERROR,
  noEvidenceError, plannerSystemPrompt, plannerUserMessage, recoveryInstruction, REPORT_SYSTEM_PROMPT, reportUnderNotice, reportUserMessage, sourcesSection, withInstructions,
} from "../../features/deep-research-mode/prompts.mjs";
import {
  fitDecisionInputs, fitSourceCatalog, fitSynthesisCatalogs, fitSynthesisContext, MAX_CONTEXT_CHARS, MAX_EVIDENCE_CHARS, MAX_STEP_RESULT_CHARS, MIN_EVIDENCE_CHARS, MIN_QUESTION_CHARS,
  trimmableBudget,
} from "../../features/deep-research-mode/budget.mjs";
import { NO_RESULTS_TEXT } from "../../features/web-search/search.mjs";
import { urlRefusal } from "../../features/network-egress/rule.mjs";

/** The planner's token limit (`_plan`: `max_tokens 4096`). */
export const PLAN_MAX_TOKENS = 4096;

/** A decision's token limit (`_research`: `max_tokens 2048`). */
export const DECISION_MAX_TOKENS = 2048;

/** The audit's token limit (`_research`: `max_tokens 2048`). */
export const AUDIT_MAX_TOKENS = 2048;

/** The most characters of a fetched page's text (`_MAX_PAGE_CHARS`). */
export const MAX_PAGE_CHARS = 16_000;

/** The most characters of a step's error kept (`_research`: `clean_result[:500]`). */
const MAX_STEP_ERROR_CHARS = 500;

/** The error a cancelled run's effects throw. */
export class RunCancelled extends Error {
  constructor() {
    super(CANCELLED_TEXT);
    this.name = "RunCancelled";
    this.code = "CANCELLED";
  }
}

/**
 * The run's effects.
 * @typedef {object} RunEffects
 * @property {(call: { phase: string, messages: { role: string, text: string }[], json: boolean, maxTokens: number, thinking: boolean }) => Promise<{ text: string, reasoning: string, finish: string }>} complete
 * @property {(query: string) => Promise<{ content?: string, sources: { url: string, title: string, snippet?: string }[] }>} search  throws a sentence when the search fails
 * @property {(url: string) => Promise<{ text: string, failed: boolean }>} fetch
 * @property {(plan: object) => Promise<{ decision: "approve" | "edit" | "cancel" | "unanswerable", plan?: object }>} approve
 * @property {(data: object) => void} record  writes one record of the run to the session log
 * @property {(data: object) => void} progress  tells the client how the run goes
 * @property {() => void} check  throws RunCancelled once the run is cancelled
 */

/**
 * The run's settings.
 * @typedef {object} RunSettings
 * @property {number} maxSteps
 * @property {number} maxSources
 * @property {number} reportMaxTokens
 * @property {boolean} approval
 * @property {{ allowed: string[], blocked: string[] }} policy
 * @property {boolean} local  the model runs on this machine or a private network
 * @property {number | null} promptBudget  characters a call's prompt may take, or null when the window is unknown
 */

/**
 * The evidence text of a search, as Studio's `web_search` writes it: one `Title:`, `URL:`, `Snippet:` block per
 * source, the encyclopedia notice before them.
 * @param {{ content?: string, sources: { url: string, title: string, snippet?: string }[] }} found
 * @returns {string}
 */
export function searchResultText(found) {
  if (!found.sources.length) return found.content || NO_RESULTS_TEXT;
  const blocks = found.sources.map((source) => `Title: ${source.title || source.url}\nURL: ${source.url}\nSnippet: ${source.snippet ?? ""}`).join("\n\n---\n\n");
  return found.content ? `${found.content}\n\n${blocks}` : blocks;
}

/** A step's note, as the decision and synthesis calls read it (`_research`). */
const noteOf = (title, action, input, result) => `### ${title} (${action})\nInput: ${input}\nResult:\n${result.slice(0, MAX_STEP_RESULT_CHARS)}`;

/** Whether an error was a cancellation. */
const cancelled = (error) => error instanceof RunCancelled || error?.code === "CANCELLED" || error?.name === "AbortError";

/**
 * Run one research run to its end.
 * @param {import("../../features/deep-research-mode/state.mjs").RunState} run  as recorded so far
 * @param {RunSettings} settings
 * @param {RunEffects} io
 * @returns {Promise<{ status: "completed" | "cancelled" | "failed" | "stopped", text: string, sources: object[] }>}
 */
export async function runResearch(run, settings, io) {
  let sources = [];
  try {
    const plan = await planned(run, settings, io);
    if (plan.stop) return { ...plan.stop, sources: [] };
    const gathered = await researchSteps(run, plan.plan, settings, io);
    sources = gathered.sources;
    const text = await synthesize(run, plan.plan, gathered, settings, io);
    return { status: "completed", text, sources };
  } catch (error) {
    if (cancelled(error)) return { status: "cancelled", text: CANCELLED_TEXT, sources: [] };
    return { status: "failed", text: failedText(String(error?.message ?? error).replace(/[\r\n\v\f\u2028\u2029]+/g, " ").trim().slice(0, 500)), sources: [] };
  }
}

/** The plan, made and approved as the run's records require; or why the run stops. */
async function planned(run, settings, io) {
  let plan = run.plan;
  if (!plan) {
    io.check();
    io.progress({ phase: "planning" });
    const system = withInstructions(plannerSystemPrompt(settings.maxSteps, settings.policy), run);
    const question = run.question.slice(0, Math.max(MIN_QUESTION_CHARS, trimmableBudget(settings.promptBudget, system.length, MAX_EVIDENCE_CHARS)));
    const context = run.context.slice(0, trimmableBudget(settings.promptBudget, system.length + question.length, MAX_CONTEXT_CHARS));
    const answer = await io.complete({ phase: "planning", messages: [{ role: "system", text: system }, { role: "user", text: plannerUserMessage(context, question) }], json: true, maxTokens: PLAN_MAX_TOKENS, thinking: false });
    plan = parsePlan(answer.text, answer.reasoning, settings.maxSteps);
    io.record({ kind: "planned", plan });
    io.progress({ phase: "planned", plan });
  }
  if (run.approved) return { plan };
  if (settings.approval) {
    io.check();
    const answer = await io.approve(plan);
    if (answer.decision === "cancel") return { stop: { status: "cancelled", text: CANCELLED_TEXT } };
    if (answer.decision === "unanswerable") return { stop: { status: "stopped", text: NO_ANSWERER_TEXT } };
    if (answer.decision === "edit" && answer.plan) plan = answer.plan;
  }
  io.record({ kind: "approved", plan });
  io.progress({ phase: "approved", plan });
  return { plan };
}

/** The research loop (`_research`): the gathered sources, the steps' notes, and the research state. */
async function researchSteps(run, plan, settings, io) {
  const { maxSteps, maxSources, policy } = settings;
  const notes = [];
  const sources = [];
  const usedQueries = new Set();
  const fetchedUrls = new Set();
  const failedFetches = new Set();
  let researchState = {};
  let completed = 0;
  let stepError = "";

  for (const step of run.steps) {
    if (step.action === "fetch") fetchedUrls.add(step.input);
    else if (step.input) usedQueries.add(step.input);
    if (step.researchState) researchState = normalizeResearchState(step.researchState);
    for (const source of step.sources) if (sources.length < maxSources && !sources.some((item) => item.url === source.url)) sources.push(source);
    if (step.status !== "completed") {
      stepError = step.error ?? stepError;
      continue;
    }
    if (step.note) {
      completed += 1;
      notes.push(step.note);
    }
  }
  const linked = questionUrls(run.question).filter((url) => urlRefusal(url, policy) === null);
  const start = run.steps.reduce((last, step) => Math.max(last, step.position), -1) + 1;

  for (let position = start; position < maxSteps; position += 1) {
    io.check();
    const linkedUrl = sources.length < maxSources ? linked.find((url) => !fetchedUrls.has(url)) : undefined;
    let action;
    if (linkedUrl !== undefined) {
      action = { action: "fetch", title: "Reading the linked page", url: linkedUrl };
    } else {
      action = await decide({ run, plan, settings, io, position, sources, notes, usedQueries, researchState });
      if (action === null) break;
    }
    if (action.action === "finish") {
      if (notes.length) {
        const next = normalizeResearchState(action.researchState);
        if (Object.keys(next).length) researchState = next;
        break;
      }
      action = nextPlanStep(plan, usedQueries);
      if (action === null) break;
    }
    let input = action.query ?? action.url ?? "";
    if (action.action === "search") {
      try {
        input = sanitizePublicQuery(input);
        action.query = input;
      } catch {
        action = nextPlanStep(plan, usedQueries);
        if (action === null) break;
        input = action.query;
      }
    }
    if ((action.action === "search" && usedQueries.has(input)) || (action.action === "fetch" && fetchedUrls.has(input))) {
      action = nextPlanStep(plan, usedQueries);
      if (action === null) break;
      input = action.query;
    }
    const next = normalizeResearchState(action.researchState);
    if (Object.keys(next).length) researchState = next;
    io.progress({ phase: "step", position, action: action.action, title: action.title, input });

    let result;
    let failed;
    const found = [];
    if (action.action === "fetch") {
      fetchedUrls.add(input);
      ({ text: result, failed } = await io.fetch(input));
      if (!failed) found.push({ url: input, title: input, snippet: "" });
      else if (!failedFetches.has(input)) {
        failedFetches.add(input);
        fetchedUrls.delete(input);
      }
    } else {
      usedQueries.add(input);
      try {
        const answer = await io.search(input);
        result = searchResultText(answer);
        failed = !answer.sources.length;
        found.push(...answer.sources);
      } catch (error) {
        if (cancelled(error)) throw error;
        result = String(error?.message ?? error);
        failed = true;
      }
    }
    io.check();
    const added = [];
    for (const source of found) {
      if (sources.length >= maxSources) break;
      if (urlRefusal(source.url, policy) !== null || sources.some((item) => item.url === source.url)) continue;
      const entry = { url: source.url, title: source.title || source.url, snippet: source.snippet ?? "" };
      sources.push(entry);
      added.push(entry);
    }
    const note = noteOf(action.title, action.action, input, result);
    notes.push(note);
    if (failed) stepError = result.slice(0, MAX_STEP_ERROR_CHARS);
    else completed += 1;
    io.record({
      kind: "step", position, action: action.action, title: action.title, input, status: failed ? "failed" : "completed", sources: added, note,
      ...(Object.keys(researchState).length ? { researchState } : {}), ...(failed ? { error: result.slice(0, MAX_STEP_ERROR_CHARS) } : {}),
    });
    io.progress({ phase: failed ? "step-failed" : "step-completed", position, action: action.action, title: action.title, input, sourceCount: added.length });
  }
  io.check();
  if (!completed && !sources.length) throw new Error(noEvidenceError(stepError));
  return { sources, notes, researchState };
}

/** One decision call and its answer, or a plan step when the answer cannot be used; null when nothing is left. */
async function decide({ run, plan, settings, io, position, sources, notes, usedQueries, researchState }) {
  const catalog = sources.map((source) => `- ${citationTitle(source, source.url)} | ${source.url} | ${source.snippet ?? ""}`).join("\n");
  const evidence = notes.join("\n\n");
  const system = withInstructions(agentSystemPrompt(settings.policy), run);
  const total = settings.promptBudget;
  const fitted = fitDecisionInputs(run.question, plan, system.length, total);
  const fittedCatalog = fitSourceCatalog(catalog, trimmableBudget(total, system.length + fitted.question.length + fitted.plan.length + MIN_EVIDENCE_CHARS, catalog.length));
  const history = JSON.stringify([...usedQueries].sort());
  const state = JSON.stringify(researchState);
  const scaffold = system.length + fitted.question.length + fitted.plan.length + fittedCatalog.length + history.length + state.length;
  const evidenceChars = trimmableBudget(total, scaffold, MAX_EVIDENCE_CHARS);
  const context = run.context.slice(0, trimmableBudget(total, scaffold + evidenceChars, MAX_CONTEXT_CHARS));
  const answer = await io.complete({
    phase: "decision",
    messages: [
      { role: "system", text: system },
      { role: "user", text: decisionUserMessage({ context, question: fitted.question, plan: fitted.plan, remaining: settings.maxSteps - position - 1, history, state, catalog: fittedCatalog, evidence: evidenceChars ? evidence.slice(-evidenceChars) : "" }) },
    ],
    json: true,
    maxTokens: DECISION_MAX_TOKENS,
    thinking: false,
  });
  try {
    return parseAction(answer.text, answer.reasoning, new Set(sources.map((source) => source.url)), settings.policy);
  } catch {
    return nextPlanStep(plan, usedQueries);
  }
}

/** The audit, the report, its recovery, and the checks (`_research`'s synthesis). */
async function synthesize(run, plan, { sources, notes, researchState }, settings, io) {
  io.check();
  io.progress({ phase: "synthesis" });
  const webEntries = sources.map((source, index) => `${index + 1}. Title: ${citationTitle(source, source.url)}\n   URL: ${source.url}`);
  const total = settings.promptBudget;
  const question = run.question;
  const planJson = JSON.stringify(plan);
  const auditSystem = withInstructions(AUDIT_SYSTEM_PROMPT, run);
  const reportSystem = withInstructions(REPORT_SYSTEM_PROMPT, run);
  const catalogChars = webEntries.join("\n").length;
  const [catalog, documents] = fitSynthesisCatalogs(webEntries, [], catalogChars);

  const auditScaffold = auditSystem.length + question.length + planJson.length + catalog.length + documents.length;
  const auditFit = fitSynthesisContext(notes, [researchState], auditScaffold, total);
  const auditContext = run.context.slice(0, trimmableBudget(total, auditScaffold + auditFit.evidence.length + auditFit.payloads[0].length, MAX_CONTEXT_CHARS));
  const audited = await io.complete({
    phase: "synthesis_audit",
    messages: [{ role: "system", text: auditSystem }, { role: "user", text: auditUserMessage({ context: auditContext, question, plan: planJson, catalog, documents, state: auditFit.payloads[0], evidence: auditFit.evidence }) }],
    json: true,
    maxTokens: AUDIT_MAX_TOKENS,
    thinking: false,
  });
  let audit = {};
  for (const candidate of [audited.text, audited.reasoning]) {
    if (!String(candidate ?? "").trim()) continue;
    try {
      audit = normalizeAudit(parseJsonObject(candidate), new Set(sources.map((source) => source.url)), new Set());
      if (Object.keys(audit).length) break;
    } catch {
      // An audit that cannot be read leaves the report without it.
    }
  }

  const reportScaffold = reportSystem.length + question.length + planJson.length + catalog.length + documents.length;
  const reportFit = fitSynthesisContext(notes, [audit, researchState], reportScaffold, total);
  const reportContext = run.context.slice(0, trimmableBudget(total, reportScaffold + reportFit.evidence.length + reportFit.payloads[0].length + reportFit.payloads[1].length, MAX_CONTEXT_CHARS));
  const userText = reportUserMessage({ context: reportContext, question, plan: planJson, catalog, documents, state: reportFit.payloads[1], audit: reportFit.payloads[0], evidence: reportFit.evidence });
  const written = await io.complete({ phase: "synthesis", messages: [{ role: "system", text: reportSystem }, { role: "user", text: userText }], json: false, maxTokens: settings.reportMaxTokens, thinking: true });
  let report = selectReport(written.text, written.reasoning);
  let finish = written.finish;
  let notice = "";
  io.check();
  if (needsRecovery(report, finish)) {
    const why = finish === "length" ? "length" : "unidentified";
    let recovered = { text: "", reasoning: "", finish: null };
    try {
      recovered = await io.complete({ phase: "synthesis_recovery", messages: [{ role: "system", text: reportSystem + recoveryInstruction(why) }, { role: "user", text: userText }], json: false, maxTokens: settings.reportMaxTokens, thinking: false });
    } catch (error) {
      if (cancelled(error)) throw error;
      // A failed recovery keeps the first report.
    }
    const second = selectReport(recovered.text, recovered.reasoning);
    const comparableSecond = validateReport(second, sources);
    const comparableFirst = validateReport(report, sources);
    const whole = Boolean(comparableSecond) && recovered.finish === "stop";
    if (whole || comparableSecond.length >= comparableFirst.length) {
      report = second;
      finish = recovered.finish;
    }
    io.check();
    if (report && finish === "length") notice = lengthLimitText(settings.local);
  }
  report = validateReport(report, sources);
  if (!report) throw new Error(NO_REPORT_ERROR);
  if (notice) report = reportUnderNotice(report, INCOMPLETE_REPORT, `${notice}.`);
  const appendix = sourcesSection(sources.slice(0, settings.maxSources));
  return appendix ? `${report}\n\n${appendix}` : report;
}
