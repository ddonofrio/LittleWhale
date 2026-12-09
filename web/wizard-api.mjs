// The Workflow Creator Wizard: the user picks a model, says what a workflow is for, and the Workflow Wizard agent
// (agents/littlewhale/workflow-wizard.json) builds it: prompts, tools, agents, swarms, harnesses, and the workflow.
// The agent runs on DeepSeek Harness like a harness node of a run (runtime/runner.mjs), through the predefined
// Workflow Wizard harness, with LittleWhale's source folder as its working folder; it reaches LittleWhale's API
// through its shell and calls /finish when the workflow is ready. One wizard is open at a time, kept in
// wizard-session.json; its agent's trace goes to <home>/logs/workflow-wizard/<id>/.
//   GET  /api/wizard                    {session, folder, minContext}: the wizard in progress or last ended (null
//                                       when none), the source folder this server runs from, and the smallest
//                                       context window a model needs
//   POST /api/wizard/check              {providerId, modelId} -> {ok, contextWindow, tools, problems}: whether the
//                                       model can run the wizard
//   POST /api/wizard                    start one from {providerId, modelId, folder, goal, description}
//   POST /api/wizard/<id>/messages      the user answers the agent: {text}
//   POST /api/wizard/<id>/finish        the agent says the workflow is ready: {workflowId}
//   POST /api/wizard/<id>/stop          end it
// See web/README.md, "Workflow Creator Wizard".
import { randomUUID } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, normalize } from "node:path";
import { WIZARD, SOURCE_ROOT } from "./builtins.mjs";
import { checkProvider, probeModel } from "./model-listing.mjs";
import { createRunner } from "./runtime/runner.mjs";

/** The smallest context window, in tokens, of a model that runs the wizard. */
export const MIN_CONTEXT = 100_000;
export const WIZARD_LIMITS = { goal: 200, description: 20_000, message: 20_000, folder: 1000 };

const ROUTE = /^\/api\/wizard\/([a-f0-9-]{36})\/(messages|finish|stop)$/;
const NODE = "wizard";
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

/** The first message the agent gets: what the user asked, and where and how it works. */
export function firstMessage({ id, goal, description, folder, url, model }) {
  return [
    `Workflow goal: ${goal}`,
    "",
    "Description:",
    description.trim() || "(none)",
    "",
    "---",
    `Wizard id: ${id}`,
    `LittleWhale API: ${url} (also in $LITTLEWHALE_URL)`,
    `LittleWhale source folder, your working folder: ${folder}`,
    `You run on: ${model.name} (providerId ${model.providerId}, modelId ${model.modelId})`,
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

/**
 * The wizard API. It gets what the server shares: its home folder, how it reads a request body and answers, writes
 * a state file, serializes updates, reads the providers (with keys) and workflows, gathers what the runtime needs,
 * and saves the wizard's model, which the Workflow Wizard agent then has.
 */
export function wizardApi({ home, readJson, json, writeState, serialize, readProviders, readWorkflows, runtimeContext, setWizardModel, probe = probeModel, check = checkProvider, createRunnerFn = createRunner }) {
  const file = join(home, "wizard-session.json");
  const checks = new Map(); // `${providerId}\n${modelId}` -> {at, result}

  async function readSession() {
    try {
      const stored = JSON.parse(await readFile(file, "utf8"));
      return stored?.session && typeof stored.session.id === "string" ? stored.session : null;
    } catch (error) {
      if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
      return null;
    }
  }

  /** Apply a change to the wizard, one change at a time; `change` returns the new session, or null to keep it. */
  async function changeSession(change) {
    let result = null;
    await serialize(async () => {
      const session = await readSession();
      const next = change(session);
      if (!next) return;
      result = next;
      await writeState(file, { session: next });
    });
    return result;
  }

  const runner = createRunnerFn({
    home,
    logFolder: async (run) => join(home, "logs", "workflow-wizard", run.id),
    context: async () => {
      const session = await readSession();
      return { ...(await runtimeContext()), environments: session ? [{ id: NODE, name: "Workflow Wizard", folder: session.folder }] : [] };
    },
    onAnswer: async (id, nodeId, answer) => {
      const session = await changeSession((current) => {
        if (!current || current.id !== id || current.status === "stopped") return null;
        const message = { from: "wizard", text: answer.text, at: new Date().toISOString(), ...(answer.error ? { error: true } : {}) };
        return {
          ...current,
          messages: [...current.messages, message],
          sessionId: answer.sessionId ?? current.sessionId,
          status: current.status === "finished" ? "finished" : "waiting",
          pending: null,
        };
      });
      if (session?.status === "finished") await runner.close(id);
    },
  });

  /** The runner's view of a wizard: a run with one harness node, the Workflow Wizard harness. */
  const runOf = (session) => ({
    id: session.id,
    environmentId: NODE,
    workflow: { nodes: [{ id: NODE, kind: "harness", harnessId: WIZARD.harnessId, label: "Workflow Wizard" }] },
    sessions: session.sessionId ? { [NODE]: session.sessionId } : {},
  });

  // A wizard that was working when the server stopped goes on with what it was told last.
  readSession()
    .then((session) => {
      if (session?.status === "working" && session.pending) runner.send(runOf(session), NODE, session.pending);
    })
    .catch((error) => console.error("LittleWhale: could not resume the wizard.", error));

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
    const current = await readSession();
    if (current && (current.status === "working" || current.status === "waiting")) return { status: 409, error: "A wizard is already open." };
    const { folder, error } = await sourceFolder(typedFolder);
    if (error) return { status: 400, error };
    const checked = await checkModel(providerId, modelId);
    if (!checked.ok) return { status: checked.status ?? 400, error: checked.problems.join(" ") };
    await setWizardModel(checked.model);
    const id = randomUUID();
    const url = process.env.LITTLEWHALE_URL ?? "http://127.0.0.1:5173";
    const pending = firstMessage({ id, goal: goal.trim(), description, folder, url, model: checked.model });
    const now = new Date().toISOString();
    const session = await changeSession(() => ({
      id,
      status: "working",
      folder,
      model: checked.model,
      goal: goal.trim(),
      description: description.trim(),
      messages: [{ from: "user", text: [goal.trim(), description.trim()].filter(Boolean).join("\n\n"), at: now }],
      pending,
      sessionId: null,
      workflowId: null,
      startedAt: now,
    }));
    runner.send(runOf(session), NODE, pending);
    return { status: 201, session };
  }

  const view = (session) => session && { ...session, pending: undefined, working: runner.busy(session.id, NODE), activity: runner.activityOf(session.id)[NODE] ?? null };

  async function handle(req, res, path) {
    if (path === "/api/wizard" && req.method === "GET") {
      json(res, 200, { session: view(await readSession()), folder: SOURCE_ROOT.replace(/\/$/, ""), minContext: MIN_CONTEXT });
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
      if (result.error) json(res, result.status, { error: result.error });
      else json(res, 201, { session: view(result.session) });
      return true;
    }
    const route = ROUTE.exec(path);
    if (!route || req.method !== "POST") return false;
    const [, id, action] = route;
    const body = await readJson(req, 64 * 1024);
    if (action === "finish") {
      if (!text(body?.workflowId, 100)) {
        json(res, 400, { error: 'Expected {"workflowId": "<the workflow id>"}.' });
        return true;
      }
      if (!(await readWorkflows()).some((workflow) => workflow.id === body.workflowId)) {
        json(res, 404, { error: `No workflow has the id ${body.workflowId}; check GET /api/workflows and call again.` });
        return true;
      }
    }
    let failure = null;
    let send = null;
    const session = await changeSession((current) => {
      if (!current || current.id !== id) {
        failure = [404, "No such wizard."];
        return null;
      }
      if (action === "stop") return current.status === "finished" ? null : { ...current, status: "stopped", pending: null };
      if (action === "finish") {
        if (current.status === "stopped") {
          failure = [409, "This wizard was stopped."];
          return null;
        }
        return { ...current, status: "finished", workflowId: body.workflowId };
      }
      // A message from the user.
      if (current.status !== "waiting") {
        failure = [409, current.status === "working" ? "The wizard is working; wait for its answer." : "This wizard has ended."];
        return null;
      }
      if (!text(body?.text, WIZARD_LIMITS.message) || !body.text.trim()) {
        failure = [400, 'Expected {"text": "..."}.'];
        return null;
      }
      send = body.text.trim();
      return { ...current, status: "working", pending: send, messages: [...current.messages, { from: "user", text: send, at: new Date().toISOString() }] };
    });
    if (failure) {
      json(res, failure[0], { error: failure[1] });
      return true;
    }
    if (action === "stop") await runner.close(id);
    if (action === "finish" && !runner.busy(id, NODE)) await runner.close(id);
    if (send) runner.send(runOf(session), NODE, send);
    json(res, 200, { session: view(session ?? (await readSession())) });
    return true;
  }

  handle.closeAll = () => runner.closeAll();
  return handle;
}
