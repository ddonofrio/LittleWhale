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
import { modelChecker, modelProblems as problemsOf } from "./model-check.mjs";
import { checkProvider, probeModel } from "./model-listing.mjs";
import { isActive } from "./public/run.js";

/** The smallest context window, in tokens, of a model that runs the wizard. */
export const MIN_CONTEXT = 100_000;
export const WIZARD_LIMITS = { goal: 200, description: 12_000, folder: 1000 };
/** The log group and the environment the wizard's runs use, found by these names or made. */
export const WIZARD_PLACES = { logGroup: "Workflow Wizard", environment: "LittleWhale source" };

const FINISH_ROUTE = /^\/api\/wizard\/([a-f0-9-]{36})\/(finish|note)$/;
/** What the wizard asks of a model, in the sentences that say what it lacks. */
const REQUIREMENTS = { minContext: MIN_CONTEXT, who: "the wizard", why: "the wizard is an agent that works through tools" };

/**
 * Whether a model can run the wizard, from what is known of it: its context window and whether it calls tools.
 * @returns {string[]} what keeps it from running the wizard; empty when it can
 */
export const modelProblems = (known) => problemsOf(known, REQUIREMENTS);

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
 * answers, reads the providers (with keys) and workflows, and keeps the wizard's model: the server keeps it as the
 * Workflow Wizard workflow's option, which the Workflow Wizard agent, having no model of its own, runs on.
 */
export function wizardApi({ json, readJson, runs, readProviders, readWorkflows, readWizardModel = async () => null, setWizardModel, probe = probeModel, check = checkProvider }) {
  /** Whether a model can run the wizard, asking its provider when the listing does not say. */
  const checkModel = modelChecker({ readProviders, requirements: REQUIREMENTS, probe, check });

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
    const kept = await setWizardModel(checked.model);
    if (kept?.error) return { status: 400, error: kept.error };
    // The wizard's runs share one log group and work in an environment whose folder is LittleWhale's source.
    const group = (await runs.readLogGroups()).find((item) => item.name === WIZARD_PLACES.logGroup);
    const place = (await runs.readEnvironments()).find((item) => item.folder === folder);
    const launched = await runs.launch({
      workflowId: WIZARD.workflowId,
      name: `Wizard: ${goal.trim()}`.slice(0, 120),
      logGroup: group ? { id: group.id } : { name: WIZARD_PLACES.logGroup },
      environment: place ? { id: place.id } : { name: WIZARD_PLACES.environment, folder },
    });
    // A 409 is a wizard in progress, but when the launch asks for the model: then its own sentence says why.
    if (!launched.run) return { status: launched.status, error: launched.status === 409 && !launched.needsModel ? "A wizard is already open." : launched.error };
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
