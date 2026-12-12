// The Workflow Creator Wizard: the user picks a model, says what a workflow is for, and the Workflow Wizard agent
// (agents/littlewhale/workflow-wizard/workflow-wizard.json) builds it: prompts, tools, agents, swarms, harnesses, and the workflow.
// The wizard is a run like any other: a run of the predefined Workflow Wizard workflow (workflows/littlewhale/workflow-wizard), the
// user and the Workflow Wizard harness with an arrow each way, launched through the runs API (runs-api.mjs) in an
// environment whose folder is LittleWhale's source. Its run shows on the desktop, logs to the "Workflow Wizard" log
// group, and is talked to, queued to, steered, interrupted, and stopped through /api/runs. The agent reaches the
// API through its shell and calls /finish when the workflow is ready; the run then finishes once it has answered.
//   GET  /api/wizard                    {run, model, folder, minContext}: the wizard's run in progress, else its
//                                       latest (null when none); the model last chosen; the source folder this
//                                       server runs from; and the smallest context window a model needs
//   POST /api/wizard/check              {providerId, modelId} -> {ok, contextWindow, tools, problems}: whether the
//                                       model can run the wizard
//   POST /api/wizard                    start one from {providerId, modelId, folder, goal, description} -> {run}
//   POST /api/wizard/<run id>/note      the agent tells the user how it is going, and goes on working: {text}
//   POST /api/wizard/<run id>/finish    the agent says the workflow is ready: {workflowId}
// See web/README.md, "Workflow Creator Wizard".
import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, normalize } from "node:path";
import { WIZARD, SOURCE_ROOT } from "./builtins.mjs";
import { checkProvider, probeModel } from "./model-listing.mjs";
import { isActive } from "./public/run.js";

/** The smallest context window, in tokens, of a model that runs the wizard. */
export const MIN_CONTEXT = 100_000;
export const WIZARD_LIMITS = { goal: 200, description: 12_000, folder: 1000 };
/** The log group and the environment the wizard's runs use, found by these names or made. */
export const WIZARD_PLACES = { logGroup: "Workflow Wizard", environment: "LittleWhale source" };

const FINISH_ROUTE = /^\/api\/wizard\/([a-f0-9-]{36})\/(finish|note)$/;
/** How long a model's check is remembered, so launching right after checking does not ask the provider again. */
const CHECK_TTL = 10 * 60 * 1000;

/**
 * Whether a model can run the wizard, from what is known of it: its context window and whether it calls tools.
 * @returns {string[]} what keeps it from running the wizard; empty when it can
 */
export function modelProblems({ contextWindow, tools, reason = null }) {
  const problems = [];
  if (contextWindow === null || contextWindow === undefined) problems.push(`Its context window is unknown; the wizard needs at least ${MIN_CONTEXT.toLocaleString("en")} tokens.`);
  else if (contextWindow < MIN_CONTEXT) problems.push(`Its context window is ${contextWindow.toLocaleString("en")} tokens; the wizard needs at least ${MIN_CONTEXT.toLocaleString("en")}.`);
  if (tools === false) problems.push(`It does not call tools, and the wizard is an agent that works through tools.${reason ? ` ${reason}` : ""}`);
  else if (tools !== true) problems.push(`Whether it calls tools could not be confirmed.${reason ? ` ${reason}` : ""}`);
  return problems;
}

/** What the user asked, as the chat shows it: the goal, then the description. */
export function firstMessage({ goal, description }) {
  return [`**${goal.trim()}**`, description.trim()].filter(Boolean).join("\n\n");
}

/** What only the agent reads with the first message: where and how it works, and how it finishes. */
export function firstContext({ id, folder, url, model }) {
  return [
    "---",
    `Wizard id: ${id}`,
    `LittleWhale API: ${url} (also in $LITTLEWHALE_URL)`,
    `LittleWhale source folder, your working folder: ${folder}`,
    `You run on: ${model.name} (providerId ${model.providerId}, modelId ${model.modelId})`,
    `To tell the user how it is going without stopping: curl -s -X POST -H 'content-type: application/json' --data '{"text": "<your note>"}' ${url}/api/wizard/${id}/note`,
    `When the workflow is ready: curl -s -X POST -H 'content-type: application/json' --data '{"workflowId": "<the workflow id>"}' ${url}/api/wizard/${id}/finish`,
  ].join("\n");
}

/** Whether a folder holds LittleWhale's source: the folder itself, resolved, or null with why not. */
export async function sourceFolder(value) {
  if (typeof value !== "string" || !value.trim() || value.length > WIZARD_LIMITS.folder) return { error: "Give the folder of LittleWhale's source code." };
  const typed = value.trim().replace(/^~(?=$|\/)/, homedir());
  if (!isAbsolute(typed)) return { error: "The folder must be an absolute path." };
  let folder;
  try {
    folder = await realpath(normalize(typed));
    if (!(await stat(folder)).isDirectory()) return { error: "That is not a folder." };
  } catch {
    return { error: "That folder does not exist." };
  }
  const has = (path) => stat(join(folder, path)).then(() => true, () => false);
  if (!(await has("AGENTS.md")) || !(await has("web/server.mjs"))) return { error: "That folder does not hold LittleWhale's source code (AGENTS.md and web/server.mjs)." };
  return { folder };
}

/** The wizard's run to show: the one in progress, else the latest. */
export const wizardRun = (runs) => {
  const mine = runs.filter((run) => run.workflowId === WIZARD.workflowId);
  return mine.find(isActive) ?? mine[0] ?? null;
};

/**
 * The wizard API, over the runs API (`runs`). It gets what the server shares: how it reads a request body and
 * answers, reads the providers (with keys) and workflows, and keeps the wizard's model, which the Workflow Wizard
 * agent then has.
 */
export function wizardApi({ json, readJson, runs, readProviders, readWorkflows, readWizardModel = async () => null, setWizardModel, probe = probeModel, check = checkProvider }) {
  const checks = new Map(); // `${providerId}\n${modelId}` -> {at, result}

  /** Whether a model can run the wizard, asking its provider when the listing does not say. */
  async function checkModel(providerId, modelId) {
    const key = `${providerId}\n${modelId}`;
    const known = checks.get(key);
    if (known && Date.now() - known.at < CHECK_TTL) return known.result;
    const provider = (await readProviders()).find((item) => item.id === providerId);
    if (!provider) return { ok: false, status: 404, problems: ["No such provider."] };
    const listing = await check(provider);
    if (!listing.online) return { ok: false, status: 409, problems: ["The provider is not online."] };
    const model = listing.models?.find((item) => item.id === modelId);
    if (!model) return { ok: false, status: 404, problems: ["The provider does not list this model."] };
    let contextWindow = model.contextWindow;
    let tools = model.tools ?? null;
    let reason = null;
    if (tools === null || contextWindow === null) {
      const probed = await probe(provider, modelId);
      contextWindow ??= probed.contextWindow;
      tools ??= probed.tools;
      reason = probed.reason;
    }
    const problems = modelProblems({ contextWindow, tools, reason });
    const result = { ok: !problems.length, contextWindow, tools, problems, model: { providerId, modelId, name: model.name, vendor: model.vendor, providerName: provider.name, effort: null } };
    // Only a definite answer is remembered; a provider that did not answer is asked again.
    if (tools !== null) checks.set(key, { at: Date.now(), result });
    return result;
  }

  const text = (value, max) => typeof value === "string" && value.length <= max;

  async function start(body) {
    const { providerId, modelId, folder: typedFolder, goal, description = "" } = body ?? {};
    if (!text(providerId, 100) || !text(modelId, 400) || !text(goal, WIZARD_LIMITS.goal) || !goal.trim() || !text(description, WIZARD_LIMITS.description)) {
      return { status: 400, error: 'Expected {"providerId", "modelId", "folder", "goal", "description"}.' };
    }
    const current = wizardRun(await runs.readRuns());
    if (current && isActive(current)) return { status: 409, error: "A wizard is already open." };
    const { folder, error } = await sourceFolder(typedFolder);
    if (error) return { status: 400, error };
    const checked = await checkModel(providerId, modelId);
    if (!checked.ok) return { status: checked.status ?? 400, error: checked.problems.join(" ") };
    await setWizardModel(checked.model);
    // The wizard's runs share one log group and work in an environment whose folder is LittleWhale's source.
    const group = (await runs.readLogGroups()).find((item) => item.name === WIZARD_PLACES.logGroup);
    const place = (await runs.readEnvironments()).find((item) => item.folder === folder);
    const launched = await runs.launch({
      workflowId: WIZARD.workflowId,
      name: `Wizard: ${goal.trim()}`.slice(0, 120),
      logGroup: group ? { id: group.id } : { name: WIZARD_PLACES.logGroup },
      environment: place ? { id: place.id } : { name: WIZARD_PLACES.environment, folder },
    });
    if (!launched.run) return { status: launched.status === 409 ? 409 : launched.status, error: launched.status === 409 ? "A wizard is already open." : launched.error };
    const url = process.env.LITTLEWHALE_URL ?? "http://127.0.0.1:5173";
    const sent = await runs.message(launched.run.id, firstMessage({ goal, description }), firstContext({ id: launched.run.id, folder, url, model: checked.model }));
    return sent.run ? { status: 201, run: sent.run } : { status: sent.status, error: sent.error };
  }

  /** The agent says the workflow is ready: the run finishes once the agent has answered. */
  async function finish(id, body) {
    if (!text(body?.workflowId, 100)) return { status: 400, error: 'Expected {"workflowId": "<the workflow id>"}.' };
    if (!(await readWorkflows()).some((workflow) => workflow.id === body.workflowId)) return { status: 404, error: `No workflow has the id ${body.workflowId}; check GET /api/workflows and call again.` };
    const run = (await runs.readRuns()).find((item) => item.id === id && item.workflowId === WIZARD.workflowId);
    if (!run) return { status: 404, error: "No such wizard." };
    if (!isActive(run)) return { status: 409, error: "This wizard has ended." };
    return runs.setOutcome(id, { workflowId: body.workflowId });
  }

  /** The agent tells the user how it is going; its turn goes on. */
  async function note(id, body) {
    if (!text(body?.text, 16000)) return { status: 400, error: 'Expected {"text": "<your note>"}.' };
    const run = (await runs.readRuns()).find((item) => item.id === id && item.workflowId === WIZARD.workflowId);
    if (!run) return { status: 404, error: "No such wizard." };
    const result = await runs.note(id, WIZARD.wizardNode, body.text);
    return result.run ? { status: 200, run: result.run } : { status: 409, error: result.error };
  }

  const withActivity = (run) => run && { ...run, activity: runs.activityOf(run.id) };

  async function handle(req, res, path) {
    if (path === "/api/wizard" && req.method === "GET") {
      json(res, 200, { run: withActivity(wizardRun(await runs.readRuns())), model: await readWizardModel(), folder: SOURCE_ROOT.replace(/\/$/, ""), minContext: MIN_CONTEXT });
      return true;
    }
    if (path === "/api/wizard/check" && req.method === "POST") {
      const body = await readJson(req);
      if (!text(body?.providerId, 100) || !text(body?.modelId, 400)) {
        json(res, 400, { error: 'Expected {"providerId", "modelId"}.' });
        return true;
      }
      const { status, ...result } = await checkModel(body.providerId, body.modelId);
      json(res, 200, result);
      return true;
    }
    if (path === "/api/wizard" && req.method === "POST") {
      const result = await start(await readJson(req, 64 * 1024));
      json(res, result.status, result.run ? { run: withActivity(result.run) } : { error: result.error });
      return true;
    }
    const route = FINISH_ROUTE.exec(path);
    if (!route || req.method !== "POST") return false;
    const result = route[2] === "note" ? await note(route[1], await readJson(req, 64 * 1024)) : await finish(route[1], await readJson(req, 4096));
    json(res, result.status, result.run ? { run: withActivity(result.run) } : { error: result.error });
    return true;
  }

  return handle;
}
