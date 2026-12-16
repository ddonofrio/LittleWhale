// The trainer of Agent training: it runs a training's loop in the server's process, on the server's engine (design
// 3.3 to 3.9, 4.2 to 4.6, 5.6). Train freezes the sheet (training-store.mjs) and, unless asked to measure again, takes
// each problem's reference from the reference library and what the person's earlier trainings measured with the same
// inputs (training-taken.mjs), which round 0 copies in and then finds done; then round 0 runs the reference twice on
// every problem whose reference it did not take, has the reference list its matters once and writes that reference to
// the person's library (training-references.mjs), judges each reference run against
// the other for the ceiling, and measures version 0, every run judged twice, which measures the noise. Each later round
// calls the adjuster again on its one session, with a note of what the round before gave; its change, edited in the
// version/ of a folder that holds no problem kept aside, is read back, checked, validated, and passed through the
// guard and the judge's check, and a refused change goes back to it on the same session; the change is measured, and a
// win on the side that decides becomes the best only once confirmed on more runs. It stops after the set-up's rounds,
// after its rounds in a row without gain, or on Stop; a closing measure on fresh runs of version 0 and of the best
// decides whether the best applies. The loop is a function of what the training's directory holds: at each step it
// reads what is done and does what comes next, so a training stopped anywhere resumes at its first unfinished step.
// Rounds, runs and patience are the set-up's; the trainer limits nothing of its own. See web/README.md.
import { createHash, randomUUID } from "node:crypto";
import { appendFile, cp, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { TOOL_NAMES as BOARD_TOOLS } from "./board-tools.mjs";
import { SOURCE_ROOT, readBuiltins } from "./builtins.mjs";
import { harnessDefinition } from "./harness-definition.mjs";
import { optionRegistry } from "./public/harness-options.js";
import { modelKey } from "./public/model-key.js";
import { openInteraction } from "./public/run.js";
import { readProblemSet, readSetFolder } from "./problem-sets.mjs";
import { readPrompt } from "./prompt-library.mjs";
import { createRunNodes, engineNodeId } from "./run-nodes.mjs";
import { addCosts, boardInteractionAnswer } from "./runs-api.mjs";
import { readTool } from "./tool-library.mjs";
import { nodeTools, toolSheets } from "./tool-sheets.mjs";
import { applyTrainings, toolLibrary, trainingsThatApply } from "./trained-versions.mjs";
import { guard as guardChange, vocabulary } from "./training-guard.mjs";
import { anchorAfter, band, better, closingDecision, decidingSide, judgeFlips, markOf, nearnessOf, pooledNoise } from "./training-measure.mjs";
import { arrivalProblem, effortWithReasoning, momentText, placeDefinitions, runInPlace } from "./training-place.mjs";
import {
  ADJUSTER_SCHEMA,
  MATTERS_SCHEMA,
  NAMES_SCHEMA,
  ROLES as ROLE_ITEMS,
  adjusterFirstMessage,
  adjusterRoundMessage,
  roundFindings,
  judgeMessage,
  judgeSchema,
  judgementFrom,
  mattersMessage,
  namesMessage,
  namesRefusal,
  prepareJudgeFolder,
  prepareMattersFolder,
  withSchema,
} from "./training-roles.mjs";
import { ROLES as MODEL_ROLES, TrainingStoreError, appendRound, createTraining, fingerprintOf, freezeTraining, indexKey, leadsNode, listTrainings, optionKeysOf, perAgentKeysOf, placeOf, problemPrint, readRounds, readTraining, readingPrintOf, trainingDir, updateTraining } from "./training-store.mjs";
import { keptWhole, madeByOf, writeReference } from "./training-references.mjs";
import { takeInto, takenFor } from "./training-taken.mjs";
import { checkVersion, diffVersions, folderIds, readVersion, startVersion, versionFiles, versionReadme, writeVersion } from "./training-version.mjs";

/** Who does what, as the line of what is happening now says it, in the order the line names them. */
const DOING = {
  trained: "the model under training",
  reference: "the reference",
  matters: "the reference listing the matters",
  taking: "taking what was measured before",
  judge: "the judge",
  names: "the judge reading the change",
  adjuster: "the adjuster",
};

/** A step the training cannot go on from: it stops, with this sentence, until Continue. */
class Halt extends Error {}
/** The server closed: the loop writes nothing more. */
class Closed extends Error {}
/** A call not started, because its step failed or Stop was pressed. */
class Skipped extends Error {}

/** The run a call works on: `run 2 of 3`, or `the reference's run 1 of 2` for a judgement of a reference run. */
const runWords = ({ run = null, of = null, reference = false }) => (run ? `${reference ? "the reference's run" : "run"} ${run} of ${of}` : null);
/** The call of the team a run on a board is on: `the team's call 4`. */
const callWords = ({ call = null }) => (call ? `the team's call ${call}` : null);

/**
 * The sentence of what a training is doing now, from the calls under way: one call as `Round 3 · A desk lamp · run 2
 * of 3 · the model under training`, with the call of the team a run on a board is on (`the team's call 4`); several
 * as one clause per role, each naming its one problem and run (and call) or counting them. The same calls give the
 * same sentence, whatever order they started in. Pure.
 * @param {{ round: number | "closing", problem?: string | null, run?: number | null, of?: number | null, call?: number | null, reference?: boolean, role: string }[]} calls
 */
export function nowText(calls) {
  const rounds = [...new Set(calls.map((call) => call.round))];
  return rounds
    .map((round) => {
      const head = round === "closing" ? "Closing measure" : `Round ${round}`;
      const here = calls.filter((call) => call.round === round);
      if (here.length === 1) return [head, here[0].problem, runWords(here[0]), callWords(here[0]), DOING[here[0].role] ?? here[0].role].filter(Boolean).join(" · ");
      const clauses = [head];
      for (const role of [...Object.keys(DOING), ...new Set(here.map((call) => call.role).filter((name) => !DOING[name]))]) {
        const group = here.filter((call) => call.role === role);
        if (!group.length) continue;
        const who = DOING[role] ?? role;
        const distinct = new Set(group.map((call) => JSON.stringify([call.problem ?? null, call.run ?? null, Boolean(call.reference)]))).size;
        if (distinct === 1) {
          const what = [group[0].problem, runWords(group[0]), callWords(group[0])].filter(Boolean).join(", ");
          clauses.push(what ? `${who} ${role === "matters" ? "of" : "on"} ${what}` : who);
        } else clauses.push(role === "matters" ? `${who} of ${distinct} problems` : `${who} on ${distinct} runs at once`);
      }
      return clauses.join(" · ");
    })
    .join(" · ");
}

/** The string values of a JSON value, in order, every depth. */
function stringsOf(value, into = []) {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const item of value) stringsOf(item, into);
  else if (value && typeof value === "object") for (const item of Object.values(value)) stringsOf(item, into);
  return into;
}

/** The lines of `after` that `before` does not hold, joined in runs, as the guard reads them. */
function newLines(before, after) {
  const kept = new Map();
  for (const line of String(before ?? "").split("\n")) kept.set(line, (kept.get(line) ?? 0) + 1);
  const added = [];
  let run = [];
  const close = () => {
    if (run.some((line) => line.trim())) added.push(run.join("\n").trim());
    run = [];
  };
  for (const line of String(after ?? "").split("\n")) {
    const left = kept.get(line) ?? 0;
    if (left) {
      kept.set(line, left - 1);
      close();
    } else run.push(line);
  }
  close();
  return added;
}

/**
 * The texts a version adds to another: the new lines of every agent's prompt, and every string value of the other
 * files that the version before does not hold. Keys are the files' shape, not text. Pure.
 * @param {object} before
 * @param {object} after
 * @returns {string[]}
 */
export function addedTexts(before, after) {
  const added = [];
  const prompts = (version) => new Map(Object.entries(version.agents ?? {}).map(([slug, entry]) => [slug, entry.prompt ?? ""]));
  const was = prompts(before);
  for (const [slug, text] of prompts(after)) added.push(...newLines(was.get(slug) ?? "", text));
  const withoutPrompts = (version) => ({ ...version, agents: Object.values(version.agents ?? {}).map((entry) => ({ ...entry, prompt: null })) });
  const known = new Set(stringsOf(withoutPrompts(before)));
  const rest = stringsOf(withoutPrompts(after));
  for (const text of rest) if (text.trim() && !known.has(text)) added.push(text.trim());
  return [...new Set(added)];
}

/** The text of a message's content blocks of one type. */
const blocksOf = (message, type) => (Array.isArray(message?.content) ? message.content.filter((block) => block?.type === type) : []);
const textOf = (message) => (typeof message?.content === "string" ? message.content : blocksOf(message, "text").map((block) => block.text ?? "").join("\n"));

/**
 * A run's trace written out for reading: per session (the agent's name), per step, the model's reasoning, its text,
 * each tool call with its arguments, and each result. Pure.
 * @param {{ sessionId: string, type: string, data: object }[]} events
 * @returns {string}
 */
export function traceText(events) {
  const names = new Map();
  const steps = new Map();
  const out = [];
  let current = null;
  const head = (sessionId) => {
    if (current === sessionId) return;
    current = sessionId;
    out.push(`# ${names.get(sessionId) ?? sessionId}`, "");
  };
  for (const { sessionId, type, data = {} } of events) {
    if (type === "littlewhale/agent") names.set(sessionId, data.name ?? sessionId);
    else if (type === "user/message") {
      head(sessionId);
      out.push("## Message", "", textOf(data).trim(), "");
    } else if (type === "step/start") {
      head(sessionId);
      steps.set(sessionId, (steps.get(sessionId) ?? 0) + 1);
      out.push(`## Step ${steps.get(sessionId)}`, "");
    } else if (type === "assistant/message") {
      head(sessionId);
      for (const block of data.message?.content ?? []) {
        if (block.type === "reasoning" && block.text?.trim()) out.push("Reasoning:", block.text.trim(), "");
        else if (block.type === "text" && block.text?.trim()) out.push("Text:", block.text.trim(), "");
      }
    } else if (type === "tool/call") {
      head(sessionId);
      out.push(`Call ${data.name}: ${typeof data.arguments === "string" ? data.arguments : JSON.stringify(data.arguments ?? {})}`, "");
    } else if (type === "tool/result") {
      head(sessionId);
      out.push(`Result${data.message?.isError ? " (error)" : ""}:`, textOf(data.message).trim(), "");
    } else if (type === "turn/end" && data.reason?.kind === "error") {
      head(sessionId);
      out.push(`The turn ended with an error: ${data.reason.error?.message ?? data.reason.error?.code ?? ""}`, "");
    }
  }
  return `${out.join("\n").trimEnd()}\n`;
}

/**
 * A run of the workflow's trace written out for reading: each node's part, in the order the nodes first worked, under
 * its label, as `traceText` writes it. Pure.
 * @param {{ node?: string, sessionId: string, type: string, data: object }[]} events  trace.jsonl's, each with its node
 * @param {{ worked: { id: string, label: string }[] } | null} run  run.json's
 * @returns {string}
 */
export function workflowTraceText(events, run) {
  const order = [...new Set([...(run?.worked ?? []).map((node) => node.id), ...events.map((event) => event.node)])].filter(Boolean);
  if (!order.length) return traceText(events);
  const label = (id) => run?.worked?.find((node) => node.id === id)?.label ?? id;
  const parts = order.map((id) => `# Node ${label(id)}\n\n${traceText(events.filter((event) => event.node === id))}`);
  return parts.join("\n");
}

/**
 * The workflow of a version for the adjuster, in the fewest words: its start and ends, where the agent trained is, each
 * node with the folders of its harness, swarms and agents, and the arrows. Pure.
 * @param {object} version
 * @param {{ nodeId: string, trainedFolder?: string }} trained  the node and the agent's folder trained
 * @returns {string}
 */
export function workflowText(version, { nodeId, trainedFolder }) {
  const { nodes, edges, startId } = version.workflow;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const named = (id) => `${byId.get(id)?.label ?? id} (\`${id}\`)`;
  const ends = nodes.filter((node) => node.kind === "user" && !edges.some((edge) => edge.from === node.id));
  const out = [
    "# The workflow",
    "",
    `It starts at ${named(startId)}, where the problem arrives; ${ends.length ? `it ends at ${ends.map((node) => named(node.id)).join(", ")}, where its result goes` : "its answer goes back to the user who asked"}. These stay; everything else is version/.`,
    "",
    `Look first at the node ${named(nodeId)}${trainedFolder ? `, the agent you train: version/agents/${trainedFolder}/` : ""}.`,
    "",
    "## Nodes",
    "",
  ];
  for (const node of nodes) {
    if (node.kind === "user") {
      out.push(`- ${named(node.id)}: a user.`);
      continue;
    }
    const harness = version.harnesses[node.harness];
    const swarms = (harness?.harness.swarms ?? []).map((slug) => {
      const swarm = version.swarms[slug]?.swarm;
      const agents = (swarm?.agents ?? []).map((member) => `${member.agent}${member.starts ? " (starts)" : ""}`).join(", ");
      return `swarms/${slug}/ [${agents}]`;
    });
    out.push(`- ${named(node.id)}: harnesses/${node.harness}/, ${swarms.join("; ") || "no swarm"}.`);
  }
  out.push("", "## Arrows", "", ...edges.map((edge) => `- ${named(edge.from)} → ${named(edge.to)}${edge.on === "plan" ? ", its plan" : ""}${edge.fresh ? ", each in a new conversation" : ""}`), "");
  return out.join("\n");
}

const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const exists = (path) => stat(path).then(() => true, (error) => (error.code === "ENOENT" ? false : Promise.reject(error)));
const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));
const writeJson = (path, value) => writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
const readText = (path) => readFile(path, "utf8").catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error)));

/** Every file under a folder, path (relative, with `/`) → text; empty when it does not exist. */
async function filesIn(folder) {
  const files = new Map();
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch((error) => (error.code === "ENOENT" ? [] : Promise.reject(error)));
  for (const entry of entries.filter((item) => item.isFile())) {
    const path = relative(folder, join(entry.parentPath, entry.name)).split(sep).join("/");
    files.set(path, await readFile(join(entry.parentPath, entry.name), "utf8"));
  }
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** Every text file under a folder (Markdown and JSON), for the guard's general vocabulary. */
async function textsUnder(folder) {
  const files = await readdir(folder, { recursive: true, withFileTypes: true }).catch((error) => (error.code === "ENOENT" ? [] : Promise.reject(error)));
  const texts = [];
  for (const entry of files.filter((item) => item.isFile() && /\.(md|json)$/.test(item.name))) texts.push(await readFile(join(entry.parentPath, entry.name), "utf8"));
  return texts;
}

/** Runs jobs with at most `size` at a time, in the order they asked; a job that ends hands its place to the next. */
function limiter(size) {
  let active = 0;
  const waiting = [];
  return async (job) => {
    if (active >= size) await new Promise((resolve) => waiting.push(resolve));
    else active += 1;
    try {
      return await job();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}

/**
 * The settled ends of promises: waits for every one, then throws the first failure that is not a call skipped, else
 * the first skipped. Answers their values.
 */
async function allEnded(promises) {
  const results = await Promise.allSettled(promises);
  const failed = results.find((result) => result.status === "rejected" && !(result.reason instanceof Skipped)) ?? results.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
  return results.map((result) => result.value);
}

/** What a reference run kept for its measure only says in place of its trace, for the one who reads it. */
const KEPT_FOR_MEASURE = "This run is kept for its measure only: its output, the files it made and its numbers are here; its trace is not kept. The other reference run is kept whole.\n";

/** The names of the tools a training's runs are offered by the client: a board's, when its problems arrive on one (training-place.mjs). */
const clientToolsOf = (ctx) => (ctx.set.arrives.on === "board" ? BOARD_TOOLS : []);
/** Models named for a person, with their vendors: `A (V)`, `A (V) and B (W)`. */
const modelsText = (models) => models.map((model) => `${model.name || model.modelId} (${model.vendor})`).join(" and ");
/** A model of a sheet as a run's model. */
const runModelOf = (model) => ({ providerId: model.providerId, modelId: model.modelId, name: model.name || model.modelId, vendor: model.vendor ?? "", providerName: model.providerName ?? "", effort: model.effort ?? null });

/**
 * The trainer of a server.
 * @param {object} deps  see .build design's trainer-interface.md: home, engine, engineHome, runtime, items, readBoard,
 *   onChange, root; and the stand-ins tests pass: place, role, checkDefinition, general, random, now
 */
/**
 * What the adjuster is told of how the person is played in this training (`setup.answer`, `setup.answered`): whether
 * and with what the person's questions are answered, and that a run that ended on a question ended rightly.
 */
export function personText(setup) {
  const answered = setup.answer.trim()
    ? `In this training, the person answers up to ${setup.answered} ${setup.answered === 1 ? "question" : "questions"} of a run with: "${setup.answer.trim()}" The answer comes as a person's would, and the run goes on; a question past them ends the run.`
    : "In this training, nobody answers the person's questions: a question ends the run.";
  return ["## Questions to the person", "", answered, "", "A run that ended on a question ended rightly: asking the person is a legitimate end of the work, not a fault to train away.", ""];
}

/**
 * What a run's `asked.md` says of the questions it put to the person (its stats' `asked`), or null when it put none.
 * @param {{ answered: number, endedOnQuestion: boolean } | undefined} asked
 */
export function askedText(asked) {
  const answered = asked?.answered ?? 0;
  if (asked?.endedOnQuestion) {
    if (!answered) return "It asked the person a question and ended on it, unanswered. Asking is a legitimate end of a run, not a fault.";
    return `It asked the person ${answered + 1} questions: ${answered} ${answered === 1 ? "was" : "were"} answered, and it ended on the next one. Asking is a legitimate end of a run, not a fault.`;
  }
  if (!answered) return null;
  return `It asked the person ${answered} ${answered === 1 ? "question, which was" : "questions, which were"} answered.`;
}

export function createTrainer({
  home,
  engine: getEngine,
  engineHome,
  runtime,
  items,
  readBoard = async () => null,
  onChange = () => {},
  root = SOURCE_ROOT,
  place = runInPlace,
  role = null,
  checkDefinition = null,
  general = null,
  random = Math.random,
  now = () => new Date(),
}) {
  const loops = new Map(); // id → the promise of its loop
  const nows = new Map(); // id → what it is doing now
  let closed = false;
  const askRole = role ?? engineRole;
  const checkItems = checkDefinition ?? engineCheck;
  let repositoryTexts = null;

  const changed = (id) => {
    try {
      onChange(id);
    } catch (error) {
      console.error("LittleWhale: could not tell of a training's change.", error);
    }
  };
  const alive = () => {
    if (closed) throw new Closed();
  };

  // ---- The roles on the engine ------------------------------------------------------------------------------

  const roleItems = new Map();
  /** A role's predefined workflow, harness, swarm and agent, its prompts' texts and its tools' ids. */
  async function roleItemsOf(name) {
    if (roleItems.has(name)) return roleItems.get(name);
    const ids = ROLE_ITEMS[name];
    const [agents, swarms, harnesses, workflows] = await Promise.all(["agents", "swarms", "harnesses", "workflows"].map((kind) => readBuiltins(kind, root)));
    const agent = agents.find((item) => item.id === ids.agentId);
    const prompts = new Map();
    for (const prompt of agent.prompts) if (prompt.path) prompts.set(prompt.path, (await readPrompt(prompt.path))?.text ?? "");
    const toolIds = new Map();
    for (const path of agent.tools) toolIds.set(path, (await readTool(path))?.id ?? path);
    const found = { ids, agent, swarm: swarms.find((item) => item.id === ids.swarmId), harness: harnesses.find((item) => item.id === ids.harnessId), workflow: workflows.find((item) => item.id === ids.workflowId), prompts, toolIds };
    roleItems.set(name, found);
    return found;
  }

  /**
   * One call of a role on the engine, in `folder`, on `model`: its answer parsed, or the error its turn ended with.
   * Nobody answers it: an approval is refused and a question cancelled. A session given is continued (the
   * adjuster's); the others' sessions are removed after the call.
   */
  async function engineRole({ role: name, folder, message, schema, model, session = null, id, logs }) {
    const engine = await getEngine();
    const served = await runtime();
    const { ids, agent, swarm, harness, workflow, prompts, toolIds } = await roleItemsOf(name);
    const real = await realpath(folder);
    let answered;
    const ended = new Promise((resolve) => (answered = resolve));
    const run = { id, workflowId: workflow.id, workflow, environmentId: id, sessions: session ? { [ids.nodeId]: session } : {}, memoryScope: id };
    const nodes = createRunNodes({
      engine: async () => engine,
      logFolder: async () => logs,
      context: async () => ({
        harnesses: [withSchema(harness, schema)],
        swarms: [swarm],
        agents: [agent],
        providers: served.providers ?? [],
        prompts,
        toolIds,
        modelSettings: served.modelSettings ?? {},
        env: served.env ?? {},
        listings: served.listings,
        mcpSecrets: {},
        workflowOptions: { [workflow.id]: { model: runModelOf(model) } },
        environments: [{ id, folder: real }],
      }),
      onAnswer: async (_runId, _nodeId, answer) => answered(answer),
      onInteraction: async (runId, asking, request) => {
        await new Promise((resolve) => setImmediate(resolve));
        const asked = openInteraction({ interactions: [] }, asking, request).run.interactions[0];
        nodes.answer(runId, asking, String(request.id), boardInteractionAnswer(asked, { inWorkFolder: false }).response);
      },
    });
    nodes.send(run, ids.nodeId, { text: message });
    const answer = await ended;
    await nodes.close(id);
    const sessions = (await engine.sessions({ folder: real })).filter((item) => !item.parent);
    const own = sessions.find((item) => item.id === answer.sessionId);
    const cost = own ? (own.cost?.all ?? own.cost ?? null) : null;
    if (name !== "adjuster") {
      for (const item of sessions) await engine.removeSession(item.id).catch(() => {});
      await rm(join(engineHome, "nodes", engineNodeId(id, ids.nodeId)), { recursive: true, force: true });
    }
    if (answer.error) return { answer: null, error: answer.text, session: answer.sessionId, cost };
    try {
      return { answer: JSON.parse(answer.text), error: null, session: answer.sessionId, cost };
    } catch {
      return { answer: null, error: `The ${name === "matterLister" ? "Matter Lister" : name} did not answer in its shape.`, session: answer.sessionId, cost };
    }
  }

  /**
   * The checks of an applied version that need the engine (design 4.4): the version applied to the place by the one
   * path runs take (trained-versions.mjs, which checks it and validates the copies with the server's validators), the
   * definition built, a tool the engine does not run refused, and the definition checked by the engine.
   */
  async function engineCheck({ ctx, version }) {
    const engine = await getEngine();
    const served = await runtime();
    const trained = runModelOf(ctx.setup.models.trained);
    const listings = await served.listings([trained.providerId]);
    const library = await toolLibrary();
    const { workflow, agentId, harnesses, swarms } = ctx.place;
    const agents = ctx.place.agents.map((agent) => (agent.id === agentId ? { ...agent, models: [trained] } : agent));
    const toolIds = new Map(agents.flatMap((agent) => agent.tools.filter((path) => library.has(path)).map((path) => [path, library.get(path)])));
    const trainings = new Map([[indexKey(workflow.id, agentId, modelKey(trained.vendor, trained.modelId)), { training: { id: ctx.id, name: ctx.training.name }, version }]]);
    const applied = applyTrainings({ workflow, harnesses, swarms, agents, toolIds, workflowModel: trained, listings, trainings, library, engine, clientTools: clientToolsOf(ctx), prompts: ctx.place.prompts });
    if (applied.refused.length) return applied.refused.flatMap((item) => item.problems);
    // Every harness node of the workflow as the version leaves it, built and checked by the engine as it would open.
    const runnable = new Set(engine.tools().flatMap((family) => family.tools.map((tool) => tool.id)));
    const problems = [];
    const nodes = applied.workflow.nodes.filter((node) => node.kind === "harness");
    for (const harnessId of new Set(nodes.map((node) => node.harnessId))) {
      const harness = applied.harnesses.find((item) => item.id === harnessId);
      const label = nodes.find((node) => node.harnessId === harnessId).label;
      const made = harnessDefinition({ harness, swarms: applied.swarms, agents: applied.agents, providers: served.providers ?? [], prompts: ctx.place.prompts, toolIds: applied.toolIds, runnable, features: engine.options(), listings, modelSettings: served.modelSettings ?? {}, env: served.env ?? {}, workflowModel: trained });
      problems.push(...made.notes.filter((note) => /does not run/.test(note)).map((note) => `version/agents/: ${note}`));
      const checked = engine.check(applied.finish(made.definition));
      if (!checked.ok) problems.push(...checked.problems.map((problem) => `The node ${label}: ${problem.path ? `${problem.path}: ` : ""}${problem.message}`));
    }
    return [...new Set(problems)];
  }

  // ---- Train ------------------------------------------------------------------------------------------------

  /** What a set-up lacks before Train, in the order of the button's sentences (design 5.2). */
  async function missingOf(setup, saved, { reference = true } = {}) {
    const missing = [];
    const workflow = setup.workflowId && saved.workflows.find((item) => item.id === setup.workflowId);
    if (!workflow) missing.push("Choose a workflow");
    const found = workflow && setup.nodeId && placeOf({ ...saved, workflow, nodeId: setup.nodeId });
    const leads = found && leadsNode(found, workflow, setup.nodeId, setup.agentId);
    if (workflow && !leads) missing.push("Choose the agent to train");
    const roleSentence = { trained: "Choose the model to train", reference: "Choose the reference model", judge: "Choose the judge model", adjuster: "Choose the adjuster model" };
    for (const name of MODEL_ROLES) if (!setup.models?.[name] && (name !== "reference" || reference)) missing.push(roleSentence[name]);
    const set = setup.problemSet ? await readProblemSet(home, setup.problemSet, root) : null;
    if (!setup.problemSet) missing.push("Choose a problem set");
    else if (!set) missing.push(`Repair the problem set: there is no set ${setup.problemSet}`);
    else if (set.problem) missing.push(`Repair the problem set: ${set.problem}`);
    else {
      if (!set.problems.some((problem) => (setup.sides[problem.dir] ?? problem.side) === "train")) missing.push("Choose a problem to train on");
      if (workflow && leads) {
        const board = set.arrives.on === "board" ? await readBoard(set.arrives.board) : null;
        const why = await arrivalProblem({ board, arrives: set.arrives, workflow, nodeId: setup.nodeId, problems: set.problems });
        if (why) missing.push(`This set does not reach this agent: ${why}`);
      }
    }
    return { missing, workflow, place: found, set };
  }

  /** The problems of a set a set-up does not leave out, each with its folder, name and print. */
  async function problemsOf(set, setup) {
    const problems = [];
    for (const problem of set.problems) if ((setup.sides[problem.dir] ?? problem.side) !== "out") problems.push({ dir: problem.dir, name: problem.name, print: await problemPrint(problem) });
    return problems;
  }

  /** The engine's option keys and per-agent option keys of now. */
  async function engineKeys() {
    const engine = await getEngine();
    return { optionKeys: optionKeysOf(optionRegistry(engine.options(), engine.presets())), perAgentKeys: perAgentKeysOf(engine.options()) };
  }

  /**
   * What a set-up would take if Train were pressed now (training-taken.mjs): each problem's reference from the
   * library, or why it is measured, and what earlier trainings measured. Empty while its place or its set is missing.
   */
  async function takes(setup, { again = false } = {}) {
    const saved = await items();
    const { place: found, set } = await missingOf(setup, saved);
    if (!found || !set || set.problem) return {};
    const { optionKeys, perAgentKeys } = await engineKeys();
    const fingerprint = fingerprintOf(found, optionKeys);
    const reading = readingPrintOf(found, perAgentKeys, { agentId: setup.agentId });
    const startedFrom = setup.models?.trained ? ((await trainingsThatApply(home, saved, { root })).get(indexKey(setup.workflowId, setup.agentId, setup.models.trained.key))?.training.id ?? null) : null;
    return takenFor(home, { fingerprint, reading, setup, efforts: await roleEfforts(setup), startedFrom, arrives: set.arrives, problems: await problemsOf(set, setup), again, root });
  }

  /**
   * The effort each role the trainer runs to measure and to adjust runs at: the reference (and the Matter Lister, on
   * the same model), the judge and the adjuster each with reasoning on where its model reasons (`effortWithReasoning`).
   * The set-up chooses no effort for them. Null for a role with no model.
   */
  async function roleEfforts(setup) {
    const served = await runtime();
    const efforts = {};
    for (const name of ["reference", "judge", "adjuster"]) {
      const model = setup.models?.[name];
      efforts[name] = model ? await effortWithReasoning(served, { ...model, effort: null }) : null;
    }
    return efforts;
  }

  /** A role's model at the effort the training runs it at (its sheet's `efforts`). */
  const roleModel = (ctx, name) => ({ ...ctx.setup.models[name], effort: ctx.training.efforts[name] });

  /** Whether a training would call the reference model: it measures some problem's reference, or cannot tell yet. */
  const callsReference = (taken) => !Object.keys(taken).length || Object.values(taken).some((part) => !part.reference);

  async function start(id, { models, again = false } = {}) {
    let training = await readTraining(home, id, root);
    if (!training) throw new TrainingStoreError(404, "No training has this id.");
    if (training.state !== "set-up") throw new TrainingStoreError(409, "This training has started: its set-up is frozen on its sheet.");
    if (training.builtin) {
      const chosen = Object.fromEntries(MODEL_ROLES.map((name) => [name, models?.[name] ?? null]));
      training = await createTraining(home, { name: training.name, setup: { ...training.setup, models: chosen } }, { now: now() });
    }
    const saved = await items();
    const reference = callsReference(await takes(training.setup, { again }));
    const { missing, workflow, place: found, set } = await missingOf(training.setup, saved, { reference });
    if (missing.length) throw Object.assign(new TrainingStoreError(409, missing[0]), { missing });
    const { optionKeys, perAgentKeys } = await engineKeys();
    const { workflowId, agentId, models: chosen } = training.setup;
    const applies = (await trainingsThatApply(home, saved, { root })).get(indexKey(workflowId, agentId, chosen.trained.key));
    const required = MODEL_ROLES.filter((name) => name !== "reference" || reference);
    const efforts = await roleEfforts(training.setup);
    await freezeTraining(home, training.id, { workflow, place: found, definition: null, problemSet: set.folder, optionKeys, perAgentKeys, startedFrom: applies?.training.id ?? null, required, efforts }, { now: now() });
    const frozen = await readTraining(home, training.id, root);
    const frozenSet = await readSetFolder(join(trainingDir(home, training.id), "problems"));
    const taken = await takenFor(home, { id: training.id, fingerprint: frozen.base.fingerprint, reading: frozen.base.reading, setup: frozen.setup, efforts: frozen.efforts, startedFrom: frozen.startedFrom, arrives: frozenSet.arrives, problems: await problemsOf(frozenSet, frozen.setup), again, root });
    await updateTraining(home, training.id, (stored) => ({ ...stored, taken }));
    changed(training.id);
    launch(training.id);
    return { id: training.id };
  }

  async function stop(id) {
    const training = await readTraining(home, id, root);
    if (!training) throw new TrainingStoreError(404, "No training has this id.");
    if (training.state !== "training") throw new TrainingStoreError(409, "Only a training under way can be stopped.");
    await updateTraining(home, id, (stored) => ({ ...stored, state: "stopping" }));
    changed(id);
    return { ok: true };
  }

  async function resumeOne(id) {
    const training = await readTraining(home, id, root);
    if (!training) throw new TrainingStoreError(404, "No training has this id.");
    if (training.state !== "stopped") throw new TrainingStoreError(409, "Only a stopped training can continue.");
    await updateTraining(home, id, (stored) => ({ ...stored, state: "training", stopReason: null }));
    changed(id);
    launch(id);
    return { ok: true };
  }

  async function status(id, signature) {
    const training = await readTraining(home, id, root);
    if (!training) throw new TrainingStoreError(404, "No training has this id.");
    const rounds = training.builtin ? [] : await readRounds(home, id);
    const doing = nows.get(id) ?? null;
    const applied = training.applied === true;
    const stopReason = training.stopReason ?? null;
    const { closingCause } = training;
    const current = createHash("sha256").update(JSON.stringify([training.state, closingCause, applied, stopReason, training.summary ?? null, rounds, doing])).digest("hex").slice(0, 16);
    if (signature === current) return { unchanged: true };
    return { signature: current, state: training.state, closingCause, applied, stopReason, now: doing, summary: training.summary ?? null, rounds };
  }

  async function resume() {
    const ids = [];
    for (const training of await listTrainings(home, root)) {
      if (training.builtin || !["training", "stopping"].includes(training.state)) continue;
      launch(training.id);
      ids.push(training.id);
    }
    return ids;
  }

  function launch(id) {
    if (closed || loops.has(id)) return;
    const done = loop(id)
      .catch((error) => console.error("LittleWhale: a training's loop failed.", error))
      .finally(() => {
        loops.delete(id);
        nows.delete(id);
        if (!closed) changed(id);
      });
    loops.set(id, done);
  }

  // ---- The loop -----------------------------------------------------------------------------------------------

  /** Everything a training's steps read, from its directory. */
  async function contextOf(id) {
    const dir = trainingDir(home, id);
    const training = await readTraining(home, id, root);
    const set = await readSetFolder(join(dir, "problems"));
    if (set.problem) throw new Halt(`The training's copy of its problem set does not read: ${set.problem}`);
    const base = join(dir, "base");
    const [workflow, harnesses, swarms, agents, prompts] = await Promise.all(["workflow", "harnesses", "swarms", "agents", "prompts"].map((name) => readJson(join(base, `${name}.json`))));
    const { setup } = training;
    const board = set.arrives.on === "board" ? await readBoard(set.arrives.board) : null;
    const all = await Promise.all(set.problems.map(async (problem) => ({ ...problem, side: setup.sides[problem.dir] ?? problem.side, told: await momentText(board, problem, workflow) })));
    const problems = all.filter((problem) => problem.side !== "out");
    const deciding = decidingSide(problems).side;
    return {
      id,
      dir,
      training,
      setup,
      set,
      all,
      problems,
      deciding,
      board,
      certainty: setup.certainty / 100,
      place: { workflow, nodeId: setup.nodeId, agentId: setup.agentId, harnesses, swarms, agents, prompts: new Map(Object.entries(prompts)) },
      vocabulary: null,
      slots: new Map(), // provider → its limiter of calls at once
      doing: new Map(), // key → a call under way, as the live line names it
    };
  }

  async function loop(id) {
    let ctx;
    try {
      ctx = await contextOf(id);
      // A closing measure under way when the server stopped, or when the training stopped on an error, goes on.
      const cause = (await readTraining(home, id, root)).closingCause;
      if (cause) return await closing(ctx, cause);
      if (!(await readRounds(home, id)).length) {
        if (!(await roundZero(ctx))) return await closing(ctx, "stop");
      }
      for (;;) {
        alive();
        const lines = await readRounds(home, id);
        const state = (await readTraining(home, id, root)).state;
        if (state === "stopping") return await closing(ctx, "stop");
        if (lines.length - 1 >= ctx.setup.rounds) return await closing(ctx, "rounds");
        if (withoutGain(lines) >= ctx.setup.patience) return await closing(ctx, "patience");
        if (!(await round(ctx, lines.length, lines))) return await closing(ctx, "stop");
      }
    } catch (error) {
      if (error instanceof Closed || closed) return;
      const sentence = error instanceof Halt ? error.message : `The training could not go on: ${error?.message ?? error}`;
      if (!(error instanceof Halt)) console.error("LittleWhale: a training stopped on an error.", error);
      await updateTraining(home, id, (stored) => ({ ...stored, state: "stopped", stopReason: sentence })).catch(() => {});
    }
  }

  /** How many rounds in a row, at the end, left the best as it was. */
  function withoutGain(lines) {
    let count = 0;
    for (let index = lines.length - 1; index >= 1 && lines[index].best === lines[index - 1].best; index -= 1) count += 1;
    return count;
  }

  /** The live line from the calls under way: `{text, calls}`, or none while no call is under way. */
  const showNow = (ctx) => {
    const calls = [...ctx.doing.values()];
    if (calls.length) nows.set(ctx.id, { text: nowText(calls), calls });
    else nows.delete(ctx.id);
    changed(ctx.id);
  };
  const begin = (ctx, call) => {
    const key = Symbol("call");
    ctx.doing.set(key, call);
    showNow(ctx);
    return key;
  };
  const end = (ctx, key) => {
    ctx.doing.delete(key);
    showNow(ctx);
  };
  const isStopping = async (ctx) => (await readTraining(home, ctx.id, root))?.state === "stopping";

  /**
   * The calls of a model's provider at once: the set-up's `atOnce` on the provider of the model under training, which
   * every role's model on that provider shares, and `othersAtOnce` on each other provider.
   */
  const slotOf = (ctx, model) => {
    const provider = model.providerId;
    if (!ctx.slots.has(provider)) ctx.slots.set(provider, limiter(provider === ctx.setup.models.trained.providerId ? ctx.setup.atOnce : ctx.setup.othersAtOnce));
    return ctx.slots.get(provider);
  };

  /**
   * A step of the loop whose calls go at once, each as soon as what it needs is done and its provider has room. Once a
   * call fails no other starts, and, when `stoppable`, none starts once Stop was pressed; `settle` waits for every
   * call under way.
   */
  const phaseOf = ({ stoppable }) => ({ stoppable, stopped: false, failed: false, tasks: [] });
  /** A task of a phase: its promise, which fails the phase when it fails. */
  const add = (phase, task) => {
    const promise = task().catch((error) => {
      if (!(error instanceof Skipped)) phase.failed = true;
      throw error;
    });
    phase.tasks.push(promise);
    return promise;
  };
  /** Waits for a phase's tasks: true, false when Stop ended it, or the first failure thrown. */
  const settle = async (phase) => {
    try {
      await allEnded(phase.tasks);
    } catch (error) {
      if (!(error instanceof Skipped)) throw error;
    }
    return !phase.stopped;
  };

  /**
   * One call of `model`, named by `call` in the live line, once its provider has room; skipped as its phase says, and
   * not made when `done` answers that it already was. The calls of a provider start in the order they were asked for.
   */
  const gate = (ctx, model, call, phase = null, done = null) => (job) =>
    slotOf(ctx, model)(async () => {
      if (done && (await done())) return undefined;
      if (phase?.failed) throw new Skipped();
      if (phase?.stoppable && (phase.stopped || (await isStopping(ctx)))) {
        phase.stopped = true;
        throw new Skipped();
      }
      const key = begin(ctx, call);
      try {
        return await job();
      } catch (error) {
        if (phase && !(error instanceof Skipped)) phase.failed = true;
        throw error;
      } finally {
        end(ctx, key);
      }
    });

  /** The folders of a training's runs. */
  const referenceFolder = (ctx, problem, index) => join(ctx.dir, "reference", problem.dir, String(index));
  const runFolder = (ctx, roundNumber, problem, index) => join(ctx.dir, "runs", String(roundNumber), problem.dir, String(index));
  const closingFolder = (ctx, version, problem, index) => join(ctx.dir, "closing", String(version), problem.dir, String(index));
  const versionFolder = (ctx, number) => join(ctx.dir, "versions", String(number));
  /**
   * A problem as the matters' lister, the judge, the adjuster and the guard read it: its title and text; for a moment
   * of a board, its title and what the team it wakes is told when it is called (training-place.mjs `momentText`).
   */
  const problemText = (problem) => {
    const told = problem.told ?? null;
    return told ? `# ${problem.title}\n\n${told}` : `# ${problem.title}\n\n${problem.text}`;
  };

  /** An entry of a moment as before.json has it: a work entry without what the reader resolved, `files` and `removed` only when it has them. */
  const writtenEntry = (entry) => {
    if (entry.type !== "work") return entry;
    const { folder: _folder, paths: _paths, removed, files, ...written } = entry;
    return { ...written, ...(files ? { files } : {}), ...(removed.length ? { removed } : {}) };
  };

  /** The trainings that apply to the place's other agents, for a version's run. */
  async function othersIndex() {
    return trainingsThatApply(home, await items(), { root });
  }

  /**
   * One run of one problem, in its phase, unless its folder already holds a finished one. A run on a board names in the
   * live line the call of its team it is on, and in a phase Stop cuts, is told Stop to end after its call under way.
   */
  async function runOne(ctx, { folder, model, version = null, reasoning = false, problem, round: roundNumber, index, of, role: who }, phase) {
    const live = { round: roundNumber, problem: problem.name, run: index, of, role: who };
    await gate(ctx, model, live, phase, () => exists(join(folder, "stats.json")))(async () => {
      const result = await place({
        engine: await getEngine(),
        engineHome,
        runtime,
        place: ctx.place,
        model: runModelOf(model),
        reasoning,
        trainings: version ? await othersIndex() : new Map(),
        candidate: version ? { training: { id: ctx.id, name: ctx.training.name }, version } : null,
        problem: { dir: problem.dir, title: problem.title, text: problem.text, folder: problem.folder, before: problem.before ?? [] },
        arrives: ctx.set.arrives,
        board: ctx.board,
        folder,
        person: { answer: ctx.setup.answer, answered: ctx.setup.answered },
        id: randomUUID(),
        stopping: async () => Boolean(phase?.stoppable) && (await isStopping(ctx)),
        onCall: (number) => {
          live.call = number;
          showNow(ctx);
        },
      });
      alive();
      if (!result.counted) throw new Halt(result.stop);
    });
  }

  /**
   * A role asked, and asked once more when its turn ends without a fitting answer; a second such end stops. Each call
   * is named `call` in the live line and waits for room on its model's provider, in `phase` when one is given.
   */
  async function ask(ctx, name, { folder, message, schema, model, session = null, read = (answer) => answer, costKey = randomUUID(), call, phase = null }) {
    let last = null;
    let current = session;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const logs = join(ctx.dir, "roles", name === "adjuster" ? "adjuster" : costKey);
      const result = await gate(ctx, model, call, phase)(() => askRole({ role: name, folder, message, schema, model, session: current, id: name === "adjuster" ? ctx.id : randomUUID(), logs }));
      alive();
      if (name !== "adjuster") await rm(logs, { recursive: true, force: true });
      if (result.cost) await appendFile(join(ctx.dir, "costs.jsonl"), `${JSON.stringify({ role: name === "matterLister" ? "reference" : name, key: name === "adjuster" ? result.session : `${costKey}-${attempt}`, cost: result.cost })}\n`);
      if (name === "adjuster") current = result.session ?? current;
      if (result.answer) {
        try {
          return { answer: read(result.answer), session: result.session ?? current };
        } catch (error) {
          last = error.message;
          continue;
        }
      }
      last = result.error;
    }
    throw new Halt(last ?? "A role did not answer.");
  }

  /**
   * A run judged `times` times against the references, the judgements at once, unless it already was:
   * `{judgements, nearness, failures}`, the judgements in their order whatever order they end in.
   */
  async function judgeOne(ctx, { folder, problem, references, times, call, phase }) {
    const file = join(folder, "judgements.json");
    if (await exists(file)) return readJson(file);
    const matters = await readJson(join(ctx.dir, "reference", problem.dir, "matters.json"));
    const judgements = await allEnded(
      range(1, times).map(async () => {
        const scratch = join(ctx.dir, "scratch", randomUUID());
        const { order } = await prepareJudgeFolder(scratch, { problem: problemText(problem), references, judged: folder, random });
        const message = judgeMessage({ problem: problemText(problem), matters, references: references.length });
        try {
          const { answer } = await ask(ctx, "judge", { folder: scratch, message, schema: judgeSchema(matters.length), model: roleModel(ctx, "judge"), read: (raw) => judgementFrom(raw, matters.length), call, phase });
          return { ...answer, order: order.map((path) => relative(ctx.dir, path).split(sep).join("/")), nearness: nearnessOf(answer, matters).nearness };
        } finally {
          await rm(scratch, { recursive: true, force: true });
        }
      }),
    );
    const failures = (await readJson(join(folder, "failures.json"))).length;
    const judged = { judgements, nearness: mean(judgements.map((item) => item.nearness)), failures };
    await writeJson(file, judged);
    return judged;
  }

  /** The live line's name of a judgement of a task's run. */
  const judging = (task) => ({ round: task.round, problem: task.problem.name, run: task.index, of: task.of, role: "judge" });

  /**
   * Runs and judges a list of runs, each judged as soon as it has run, every call going as soon as its provider has
   * room. With `stoppable`, no call starts once Stop was pressed: answers false then, once the calls under way ended.
   */
  async function measure(ctx, tasks, { stoppable }) {
    const phase = phaseOf({ stoppable });
    for (const task of tasks) {
      add(phase, async () => {
        await runOne(ctx, task, phase);
        if (task.times) await judgeOne(ctx, { folder: task.folder, problem: task.problem, references: task.references, times: task.times, call: judging(task), phase });
      });
    }
    return settle(phase);
  }

  /** The reference runs of a problem, as the judge reads them. */
  const referencesOf = (ctx, problem) => [referenceFolder(ctx, problem, 1), referenceFolder(ctx, problem, 2)];

  /** Version 0: the kept version of the training it starts from, or the agent as it is with reasoning on. */
  async function versionZero(ctx) {
    const folder = versionFolder(ctx, 0);
    if (!(await exists(folder))) {
      let version;
      if (ctx.training.startedFrom) {
        const from = await readTraining(home, ctx.training.startedFrom, root);
        const read = await readVersion(join(trainingDir(home, from.id), "versions", String(from.summary.best)));
        if (read.problems.length) throw new Halt(`The kept version of "${from.name}" does not read: ${read.problems[0]}`);
        version = read.version;
      } else {
        const { workflow, agentId, harnesses, swarms, agents, prompts } = ctx.place;
        const trained = ctx.setup.models.trained;
        const effort = await effortWithReasoning(await runtime(), trained);
        version = startVersion({ workflow, harnesses, swarms, agents, prompts, agentId, effort });
      }
      await putVersion(folder, version);
    }
    return readVersion(folder).then((read) => read.version);
  }

  /** A version written whole: to a folder beside, then moved into place. */
  async function putVersion(folder, version) {
    const ready = `${folder}.writing`;
    await writeVersion(ready, version);
    await rm(folder, { recursive: true, force: true });
    await rename(ready, folder);
  }

  /** A problem's matters listed from the reference's two runs, unless they already were. */
  async function listMatters(ctx, problem, phase) {
    const file = join(ctx.dir, "reference", problem.dir, "matters.json");
    if (await exists(file)) return;
    const scratch = join(ctx.dir, "scratch", randomUUID());
    await prepareMattersFolder(scratch, { problem: problemText(problem), references: referencesOf(ctx, problem) });
    const read = (answer) => {
      const ok = Array.isArray(answer?.matters) && answer.matters.length > 0 && answer.matters.every((matter) => typeof matter.text === "string" && matter.text.trim() && typeof matter.in1 === "boolean" && typeof matter.in2 === "boolean");
      if (!ok) throw new Error("The Matter Lister answered no matter.");
      return answer.matters.map(({ text, in1, in2 }) => ({ text: text.trim(), in1, in2 }));
    };
    try {
      const { answer } = await ask(ctx, "matterLister", { folder: scratch, message: mattersMessage({ problem: problemText(problem) }), schema: MATTERS_SCHEMA, model: roleModel(ctx, "reference"), read, call: { round: 0, problem: problem.name, role: "matters" }, phase });
      await writeJson(file, answer);
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  /**
   * The reference a training measured for a problem, written to the person's library (training-references.mjs),
   * replacing the entry of the workflow and problem; when it was measured is when its matters were listed.
   */
  async function toLibrary(ctx, problem) {
    const from = join(ctx.dir, "reference", problem.dir);
    const { workflow, agentId } = ctx.place;
    const record = {
      workflow: { id: workflow.id, name: workflow.name },
      agentId,
      problemSet: ctx.setup.problemSet,
      problem: { dir: problem.dir, name: problem.name, print: await problemPrint(problem) },
      arrives: ctx.set.arrives,
      reading: ctx.training.base.reading,
      madeBy: madeByOf(roleModel(ctx, "reference")),
      measuredAt: (await stat(join(from, "matters.json"))).mtime.toISOString(),
    };
    await writeReference(home, from, record).catch((error) => {
      throw new Halt(`The reference of ${problem.name} could not be written to your reference library: ${error.message}`);
    });
  }

  /**
   * Round 0: the references, the matters, the ceiling, version 0 judged twice, the noise. False when stopped. Each
   * problem's steps follow one another (its reference's two runs, its matters, then the judgements of its runs), and
   * nothing else waits: the problems go at once, and the model under training runs version 0 meanwhile.
   */
  async function roundZero(ctx) {
    const { problems, setup } = ctx;
    const taken = ctx.training.taken ?? {};
    if (Object.values(taken).some((part) => part.reference)) {
      const key = begin(ctx, { round: 0, role: "taking" });
      try {
        await takeInto(home, ctx.id, taken, root).catch((error) => {
          throw new Halt(`What was measured before could not be taken: ${error.message}`);
        });
      } finally {
        end(ctx, key);
      }
    }
    const unmeasured = [];
    for (const problem of problems) if (!(await exists(join(ctx.dir, "reference", problem.dir, "matters.json")))) unmeasured.push(problem.name);
    if (unmeasured.length && !setup.models.reference) throw new Halt(`No reference model is chosen, and the reference of ${unmeasured.join(" and ")} is to be measured.`);
    const version = await versionZero(ctx);
    const phase = phaseOf({ stoppable: true });
    const listed = new Map();
    for (const problem of problems) {
      const references = [1, 2].map((index) => ({ round: 0, problem, index, of: 2, role: "reference", folder: referenceFolder(ctx, problem, index), model: roleModel(ctx, "reference"), reasoning: true }));
      const matters = add(phase, async () => {
        if (taken[problem.dir]?.reference) return;
        await allEnded(references.map((task) => runOne(ctx, task, phase)));
        await listMatters(ctx, problem, phase);
        await toLibrary(ctx, problem);
      });
      listed.set(problem.dir, matters);
      for (const task of references) {
        add(phase, async () => {
          await matters;
          await judgeOne(ctx, { folder: task.folder, problem, references: [referenceFolder(ctx, problem, 3 - task.index)], times: 1, call: { ...judging(task), reference: true }, phase });
        });
      }
    }
    for (const problem of problems) {
      for (const index of range(1, setup.runs)) {
        const task = versionTask(ctx, 0, version, problem, index, 2);
        add(phase, async () => {
          await runOne(ctx, task, phase);
          await listed.get(problem.dir);
          await judgeOne(ctx, { folder: task.folder, problem, references: task.references, times: task.times, call: judging(task), phase });
        });
      }
    }
    if (!(await settle(phase))) return false;
    const definition = join(ctx.dir, "base", "definition.json");
    if ((await readText(definition))?.trim() === "null") {
      const ran = await readText(join(referenceFolder(ctx, problems[0], 1), "definition.json"));
      if (ran) await writeFile(definition, ran);
    }
    const marks = await marksOfVersion(ctx, 0);
    const noise = await poolOf(ctx, [0]);
    const pairs = [];
    for (const problem of problems) for (const index of range(1, setup.runs)) pairs.push((await readJson(join(runFolder(ctx, 0, problem, index), "judgements.json"))).judgements.slice(0, 2));
    const line = { round: 0, version: 0, change: null, refused: [], flags: [], marks: shownMarks(marks), noise: shownNoise(noise), band: null, better: null, confirmed: null, best: 0, anchor: 0, judgeFlips: judgeFlips(pairs), endedAt: now().toISOString() };
    alive();
    await appendRound(home, ctx.id, line);
    await writeSummary(ctx);
    return true;
  }

  const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index);
  const versionTask = (ctx, roundNumber, version, problem, index, times, folder = runFolder(ctx, roundNumber, problem, index), of = ctx.setup.runs) => ({
    round: roundNumber,
    problem,
    index,
    of,
    role: "trained",
    folder,
    model: ctx.setup.models.trained,
    version,
    times,
    references: referencesOf(ctx, problem),
  });

  /** A run's judged numbers: its nearness, and the first judgement's for the noise. */
  async function runNumbers(folder) {
    const file = join(folder, "judgements.json");
    if (!(await exists(file))) return null;
    const judged = await readJson(file);
    return { nearness: judged.nearness, first: judged.judgements[0].nearness, failures: judged.failures };
  }

  /** The judged runs of a version on each problem, in the folders `folderOf(problem, index)` gives. */
  async function runsByProblem(ctx, problems, folderOf) {
    const by = new Map();
    for (const problem of problems) {
      const runs = [];
      for (let index = 1; ; index += 1) {
        const folder = folderOf(problem, index);
        if (!(await exists(folder))) break;
        const numbers = await runNumbers(folder);
        if (numbers) runs.push(numbers);
      }
      by.set(problem.dir, runs);
    }
    return by;
  }

  /** A side's mark from its problems' runs, with each problem's figures; null for a side with no problem. */
  function sideMark(problems, by) {
    if (!problems.length || problems.some((problem) => !by.get(problem.dir)?.length)) return null;
    const mark = markOf(problems.map((problem) => ({ nearness: by.get(problem.dir).map((run) => run.nearness), failures: by.get(problem.dir).map((run) => run.failures) })));
    const detail = Object.fromEntries(problems.map((problem) => {
      const runs = by.get(problem.dir);
      return [problem.dir, { nearness: mean(runs.map((run) => run.nearness)), runs: runs.map((run) => run.nearness), failures: runs.map((run) => run.failures) }];
    }));
    return { ...mark, problems: detail };
  }

  /** A version's marks on both sides, over every run of it (version k is made and measured in round k). */
  async function marksOfVersion(ctx, number, folderOf = (problem, index) => runFolder(ctx, number, problem, index)) {
    const by = await runsByProblem(ctx, ctx.problems, folderOf);
    return { train: sideMark(ctx.problems.filter((problem) => problem.side === "train"), by), aside: sideMark(ctx.problems.filter((problem) => problem.side === "aside"), by) };
  }

  /** The noise pooled over the runs of these versions, one group per version and problem. */
  async function poolOf(ctx, versions) {
    const nearness = [];
    const failures = [];
    for (const number of versions) {
      const by = await runsByProblem(ctx, ctx.problems, (problem, index) => runFolder(ctx, number, problem, index));
      for (const runs of by.values()) {
        nearness.push(runs.map((run) => (number === 0 ? run.first : run.nearness)));
        failures.push(runs.map((run) => run.failures));
      }
    }
    return { noiseN: pooledNoise(nearness), noiseF: pooledNoise(failures) };
  }

  const shownNoise = ({ noiseN, noiseF }) => ({ nearness: noiseN.sigma, failures: noiseF.sigma, df: noiseN.df });
  const noiseFrom = (shown) => ({ noiseN: { sigma: shown.nearness, df: shown.df }, noiseF: { sigma: shown.failures, df: shown.df } });
  const shownMarks = (marks) => ({ train: marks.train, aside: marks.aside });
  const measuredVersions = (lines) => lines.filter((line) => line.version !== null).map((line) => line.version);

  /** Round k: the adjuster's change, checked, measured, and confirmed when it wins. False when stopped. */
  async function round(ctx, k, lines) {
    const last = lines.at(-1);
    const bestNumber = last.best;
    const anchorNumber = last.anchor;
    const best = (await readVersion(versionFolder(ctx, bestNumber))).version;
    const changeFile = join(ctx.dir, "runs", String(k), "change.json");
    let made;
    if (await exists(versionFolder(ctx, k))) made = await readJson(changeFile);
    else {
      const adjusted = await adjust(ctx, k, lines, best);
      if (adjusted.none) {
        const line = { round: k, version: null, change: adjusted.change, refused: adjusted.refused, flags: adjusted.flags, noChange: adjusted.none, marks: null, noise: last.noise, band: null, better: false, confirmed: null, best: bestNumber, anchor: anchorNumber, endedAt: now().toISOString() };
        alive();
        await appendRound(home, ctx.id, line);
        await writeSummary(ctx);
        return true;
      }
      made = { change: adjusted.change, refused: adjusted.refused, flags: adjusted.flags };
      await mkdir(join(ctx.dir, "runs", String(k)), { recursive: true });
      await writeJson(changeFile, made);
      await putVersion(versionFolder(ctx, k), adjusted.version);
    }
    const version = (await readVersion(versionFolder(ctx, k))).version;
    const { setup } = ctx;
    if (!(await measure(ctx, ctx.problems.flatMap((problem) => range(1, setup.runs).map((index) => versionTask(ctx, k, version, problem, index, 1))), { stoppable: true }))) return false;
    const pool = await poolOf(ctx, measuredVersions(lines));
    const settings = { ...pool, certainty: ctx.certainty };
    const side = ctx.deciding;
    const markB = (await marksOfVersion(ctx, bestNumber))[side];
    const markA = (await marksOfVersion(ctx, anchorNumber))[side];
    let marks = await marksOfVersion(ctx, k);
    const first = better(marks[side], markB, markA, settings);
    let confirmed = null;
    let result = first;
    if (first.better) {
      const deciders = ctx.problems.filter((problem) => problem.side === side);
      const more = deciders.flatMap((problem) => range(setup.runs + 1, 2 * setup.runs).map((index) => versionTask(ctx, k, version, problem, index, 1, undefined, 2 * setup.runs)));
      if (!(await measure(ctx, more, { stoppable: true }))) return false;
      marks = await marksOfVersion(ctx, k);
      result = better(marks[side], markB, markA, settings);
      confirmed = result.better;
    }
    const kept = first.better && confirmed;
    const noise = await poolOf(ctx, [...measuredVersions(lines), k]);
    const line = {
      round: k,
      version: k,
      change: made.change,
      refused: made.refused,
      flags: made.flags,
      marks: shownMarks(marks),
      noise: shownNoise(noise),
      band: { nearness: band(pool.noiseN, ctx.certainty, marks[side], markB), failures: band(pool.noiseF, ctx.certainty, marks[side], markB) },
      better: first.better,
      confirmed,
      best: kept ? k : bestNumber,
      anchor: kept ? anchorAfter(result, k, anchorNumber) : anchorNumber,
      endedAt: now().toISOString(),
    };
    alive();
    await appendRound(home, ctx.id, line);
    await writeSummary(ctx);
    return true;
  }

  /** The note that calls the adjuster again after the round before. */
  async function roundNote(ctx, lines) {
    const last = lines.at(-1);
    if (last.version === null) return `Round ${last.round} made no change: ${last.noChange}\nversion/ holds the best version. Make the next change.`;
    return adjusterRoundMessage({ round: last.round, ...(await findingsOf(ctx, last, lines.at(-2).best)) });
  }

  /**
   * What a measured round tells the adjuster (training-roles.mjs `roundFindings`): whether it was kept, and each
   * side's numbers beside the best version's before it. Of the problems kept aside, their numbers and count only.
   */
  async function findingsOf(ctx, line, bestBefore) {
    const before = await marksOfVersion(ctx, bestBefore);
    const { noiseN } = noiseFrom(line.noise);
    const side = (which) => {
      const marks = line.marks[which];
      const best = before[which];
      if (!marks || !best) return null;
      return { nearness: marks.nearness, best: best.nearness, band: band(noiseN, ctx.certainty, marks, best), failures: marks.failures, bestFailures: best.failures };
    };
    const aside = side("aside");
    return { kept: line.best === line.round, better: line.better, confirmed: line.confirmed, train: side("train"), aside: aside && { ...aside, count: ctx.problems.filter((problem) => problem.side === "aside").length } };
  }

  /** The guard's general vocabulary: LittleWhale's own texts, and the place's and the adjuster's. */
  async function generalOf(ctx) {
    if (ctx.vocabulary) return ctx.vocabulary;
    let texts;
    if (general) texts = await general();
    else {
      repositoryTexts ??= (await Promise.all(["prompts", "tools", "docs"].map((folder) => textsUnder(join(root, folder))))).flat();
      const engine = await getEngine();
      texts = [...repositoryTexts, JSON.stringify(engine.options()), [...(await toolLibrary()).keys()].join("\n")];
    }
    const { workflow, harnesses, swarms, agents, prompts } = ctx.place;
    texts = [...texts, versionReadme(), adjusterReadme(), JSON.stringify({ workflow, harnesses, swarms, agents }), ...prompts.values()].filter(Boolean);
    ctx.vocabulary = vocabulary(texts);
    return ctx.vocabulary;
  }

  /** Every problem's material for the guard: its text, its reference outputs, its folder's files. */
  async function materialOf(ctx) {
    const material = [];
    for (const problem of ctx.all) {
      const outputs = [];
      for (const index of [1, 2]) {
        const text = await readText(join(ctx.dir, "reference", problem.dir, String(index), "output.md"));
        if (text) outputs.push(text);
      }
      const committed = (problem.before ?? []).filter((entry) => entry.type === "work").flatMap((entry) => entry.paths);
      material.push({ text: problemText(problem), outputs, files: [...new Set([...(problem.files ?? []), ...committed])] });
    }
    return material;
  }

  /** The texts of a version folder's files as the adjuster left them, README aside. */
  const versionAsLeft = async (folder) => {
    const files = await filesIn(folder);
    files.delete("README.md");
    return JSON.stringify([...files]);
  };

  /**
   * The adjuster's change for round k: its folder brought up to date, the call on its session, its version read,
   * checked, validated, guarded and checked by the judge, a refusal sent back on the same session. Answers
   * `{version, change, refused, flags}`, or `{none: <why>, change, refused, flags}` when the round makes no change.
   */
  async function adjust(ctx, k, lines, best) {
    const folder = join(ctx.dir, "adjuster", "folder");
    const sessionFile = join(ctx.dir, "adjuster", "session.json");
    let session = (await exists(sessionFile)) ? (await readJson(sessionFile)).session : null;
    await buildAdjusterFolder(ctx, folder, lines, best);
    const { workflow, agentId, agents } = ctx.place;
    const agent = agents.find((item) => item.id === agentId);
    const { trained } = ctx.setup.models;
    let message = lines.at(-1).round === 0 ? adjusterFirstMessage({ agent: agent.name, workflow: workflow.name, model: trained, references: referenceModels(ctx) }) : await roundNote(ctx, lines);
    const refused = [];
    const flags = [];
    const toolPaths = new Set((await toolLibrary()).keys());
    let refusedAs = null;
    for (;;) {
      const asked = await ask(ctx, "adjuster", { folder, message, schema: ADJUSTER_SCHEMA, model: roleModel(ctx, "adjuster"), session, call: { round: k, role: "adjuster" } });
      session = asked.session;
      await writeJson(sessionFile, { session });
      const { reason = "", expect = "", wanted = null } = asked.answer ?? {};
      const change = { reason, expect, wanted: wanted || null, diff: "" };
      const versionDir = join(folder, "version");
      const read = await readVersion(versionDir);
      let problems = read.problems;
      const empty = !problems.length && JSON.stringify([...versionFiles(read.version)]) === JSON.stringify([...versionFiles(best)]);
      if (empty) return { none: change.wanted ? "it wanted a change no file of version/ expresses, and made none." : "version/ came back as the best version, with no change.", change, refused, flags };
      if (!problems.length) problems = checkVersion(read.version, { toolPaths, workflow, toolIds: await toolLibrary(), clientTools: clientToolsOf(ctx) });
      if (!problems.length) problems = await checkItems({ ctx, version: read.version });
      let added = [];
      if (!problems.length) {
        added = addedTexts(best, read.version);
        const checked = guardChange({ added, problems: await materialOf(ctx), kind: ctx.set.kind, general: await generalOf(ctx) });
        if (checked.flags.length) {
          flags.push(...checked.flags);
          problems = [checked.refusal];
        }
      }
      if (!problems.length && added.length) {
        const scratch = join(ctx.dir, "scratch", randomUUID());
        await mkdir(scratch, { recursive: true });
        const readNames = (answer) => {
          if (typeof answer?.names !== "boolean") throw new Error("The judge did not say whether the change names a problem.");
          return { names: answer.names, where: typeof answer.where === "string" ? answer.where : "" };
        };
        const { answer } = await ask(ctx, "judge", { folder: scratch, message: namesMessage({ change: added, problems: ctx.all.map(problemText) }), schema: NAMES_SCHEMA, model: roleModel(ctx, "judge"), read: readNames, call: { round: k, role: "names" } });
        await rm(scratch, { recursive: true, force: true });
        if (answer.names) {
          const sentence = namesRefusal(answer.where, added);
          flags.push({ type: "judge", words: /'(.*?)'\. Name the agent/s.exec(sentence)?.[1] ?? "" });
          problems = [sentence];
        }
      }
      if (!problems.length) return { version: read.version, change: { ...change, diff: diffVersions(best, read.version) }, refused, flags };
      refused.push({ problems });
      const left = await versionAsLeft(versionDir);
      if (refusedAs === left) return { none: "version/ came back as it was refused.", change, refused, flags };
      refusedAs = left;
      message = ["Your change was not taken:", ...problems.map((problem) => `- ${problem}`), "version/ is as you left it. Change it, and answer again."].join("\n");
    }
  }

  /**
   * The models that made the references of the problems trained on, each once: the library entry's maker where the
   * reference was taken, the set-up's reference model where it was measured.
   */
  function referenceModels(ctx) {
    const models = [];
    for (const problem of ctx.problems.filter((item) => item.side === "train")) {
      const model = ctx.training.taken?.[problem.dir]?.reference?.by ?? ctx.setup.models.reference;
      if (model && !models.some((known) => known.key === model.key && (known.effort ?? null) === (model.effort ?? null))) models.push(model);
    }
    return models;
  }

  /** The adjuster's README, the index of its folder. */
  function adjusterReadme() {
    return [
      "# The adjuster's folder",
      "",
      "Open an entry only when you need it.",
      "",
      "- `version/`: the workflow you train, whole, which you edit: its nodes and arrows, each harness, swarm and agent in a folder of its own, every one alike; you may change, add, remove or split any of them, but its start and its ends stay. `version/README.md` lists its files.",
      "- `place/workflow.md`: start here: the workflow's nodes and arrows, the folder of each node's harness, swarms and agents, and the node of the agent you train.",
      "- `place/agent.md`: the agent you train, its folder, and the models.",
      "- `place/tools/<tool id>.md`: each tool the workflow's agents are offered: its description and parameters as each agent's model reads them in a run of the best version, an agent's own texts (`tool-texts.json`) included; what only a run knows is said there, and an agent given the tool but not offered it is named with why.",
      "- `place/options.md`: every option of a harness, its value in the trained agent's harness, and what it does.",
      "- `problems/<problem>/`: each problem trained on: `problem.md`, `folder/` (the files it starts from), `matters.md`, and the reference's two runs of the workflow in `reference-1/` and `reference-2/` (`output.md`, `files/`, `trace.md` with each node's part; a run kept for its measure only says so in its `trace.md`).",
      "- `rounds/<n>/`: each round measured: `summary.md`, and each run of the workflow in `<problem>/<i>/` (`output.md`, `files/`, `judgement.md`, `failures.md`, `trace.md` with each node's part, and `asked.md` when it asked the person something).",
      "",
    ].join("\n");
  }

  /** A run's output and its reading files, copied for the adjuster; `matters` are its problem's, for its judgement. */
  async function copyRun(from, to, { judged, matters = [] }) {
    await mkdir(join(to, "files"), { recursive: true });
    await cp(join(from, "output.md"), join(to, "output.md")).catch(() => {});
    await cp(join(from, "files"), join(to, "files"), { recursive: true }).catch((error) => (error.code === "ENOENT" ? null : Promise.reject(error)));
    if (!judged && !(await keptWhole(from))) await writeFile(join(to, "trace.md"), KEPT_FOR_MEASURE);
    else {
      const events = ((await readText(join(from, "trace.jsonl"))) ?? "").split("\n").filter(Boolean).map((line) => JSON.parse(line));
      const run = JSON.parse((await readText(join(from, "run.json"))) ?? "null");
      await writeFile(join(to, "trace.md"), workflowTraceText(events, run));
    }
    if (!judged) return;
    const said = askedText(JSON.parse((await readText(join(from, "stats.json"))) ?? "null")?.asked);
    if (said) await writeFile(join(to, "asked.md"), `${said}\n`);
    const failures = JSON.parse((await readText(join(from, "failures.json"))) ?? "[]");
    await writeFile(join(to, "failures.md"), failures.length ? failures.map((item) => `- ${item.kind}: ${item.tool ?? "the turn"}${item.arguments ? ` ${item.arguments}` : ""}${item.error ? ` → ${item.error}` : ""}`).join("\n") + "\n" : "No failure.\n");
    const judgedFile = await readText(join(from, "judgements.json"));
    if (judgedFile) await writeFile(join(to, "judgement.md"), judgementText(JSON.parse(judgedFile), matters));
  }

  /**
   * The tools the workflow's agents are offered in a run of `best`, as each agent's model reads them (tool-sheets.mjs):
   * each harness node made as a run of the trained model opens it, `best` laid over the trained agent.
   */
  async function toolPages(ctx, best) {
    const nodes = await placeDefinitions({
      engine: await getEngine(),
      runtime,
      place: ctx.place,
      model: runModelOf(ctx.setup.models.trained),
      trainings: await othersIndex(),
      candidate: { training: { id: ctx.id, name: ctx.training.name }, version: best },
      arrives: ctx.set.arrives,
      board: ctx.board,
    });
    return toolSheets(nodeTools(nodes), { nodeId: ctx.place.nodeId, agentId: ctx.place.agentId });
  }

  /**
   * A run's judgements for the adjuster: each matter's class beside its text, then what the judge found beyond the
   * matters, and its remark.
   */
  function judgementText(judged, matters = []) {
    const out = [`Nearness ${judged.nearness.toFixed(2)}, tool failures ${judged.failures}.`, ""];
    for (const [index, judgement] of judged.judgements.entries()) {
      if (judged.judgements.length > 1) out.push(`## Judgement ${index + 1}`, "");
      out.push(...judgement.matters.map((mark, number) => `${number + 1}. ${mark.has}${mark.repeated ? `, ${mark.repeated} more times` : ""}${matters[number]?.text ? `: ${matters[number].text}` : ""}`));
      if (judgement.beyond?.length) out.push("", "Beyond the matters:", ...judgement.beyond.map((item) => `- ${item.kind}: ${item.what}`));
      if (judgement.remark) out.push("", `Remark: ${judgement.remark}`);
      out.push("");
    }
    return `${out.join("\n").trimEnd()}\n`;
  }

  /** The adjuster's folder, rebuilt for round k from what the training holds: nothing of the problems kept aside. */
  async function buildAdjusterFolder(ctx, folder, lines, best) {
    await rm(folder, { recursive: true, force: true });
    await mkdir(join(folder, "place", "tools"), { recursive: true });
    await writeFile(join(folder, "README.md"), adjusterReadme());
    const { workflow, nodeId, agentId, agents } = ctx.place;
    const agent = agents.find((item) => item.id === agentId);
    const ids = folderIds(best, { ...ctx.place, trainingId: ctx.id });
    const trainedFolder = [...ids.agents].find(([, id]) => id === agentId)?.[0];
    const trainedNode = best.workflow.nodes.find((node) => node.id === nodeId);
    await writeFile(join(folder, "place", "workflow.md"), workflowText(best, { nodeId, trainedFolder }));
    const { trained } = ctx.setup.models;
    await writeFile(
      join(folder, "place", "agent.md"),
      [
        `# ${agent.name}`,
        "",
        `The model under training: ${trained.name} (${trained.vendor}). The reference: ${modelsText(referenceModels(ctx))}.`,
        "",
        trainedFolder ? `The agent you train is in version/agents/${trainedFolder}/${trainedNode ? `, in the node ${trainedNode.label} (version/harnesses/${trainedNode.harness}/)` : ""}. Every agent of the workflow is in version/agents/, and place/workflow.md says which node runs which.` : "The agent you train is in no folder of version/agents/.",
        "",
        ...personText(ctx.setup),
      ].join("\n"),
    );
    for (const [id, text] of await toolPages(ctx, best)) await writeFile(join(folder, "place", "tools", `${id}.md`), text);
    await writeFile(join(folder, "place", "options.md"), await optionsText(best, { trainedFolder, harness: trainedNode?.harness ?? Object.keys(best.harnesses)[0] }));
    await writeVersion(join(folder, "version"), best);
    for (const problem of ctx.problems.filter((item) => item.side === "train")) {
      const to = join(folder, "problems", problem.dir);
      await mkdir(join(to, "folder"), { recursive: true });
      await writeFile(join(to, "problem.md"), `${problemText(problem)}\n`);
      if (problem.folder) await cp(problem.folder, join(to, "folder"), { recursive: true });
      if (problem.before?.length) {
        // A moment of a board: what happened on it, as before.json lists it, and the files of each commit it holds.
        await writeFile(join(to, "before.json"), `${JSON.stringify(problem.before.map(writtenEntry), null, 2)}\n`);
        for (const entry of problem.before.filter((item) => item.type === "work" && item.folder)) await cp(entry.folder, join(to, ...entry.files.split("/")), { recursive: true });
      }
      const matters = await readJson(join(ctx.dir, "reference", problem.dir, "matters.json"));
      await writeFile(join(to, "matters.md"), `${matters.map((matter, index) => `${index + 1}. ${matter.text}${matter.in1 && matter.in2 ? "" : " (in one reference run only)"}`).join("\n")}\n`);
      for (const index of [1, 2]) await copyRun(referenceFolder(ctx, problem, index), join(to, `reference-${index}`), { judged: false });
    }
    for (const [index, line] of lines.entries()) {
      const to = join(folder, "rounds", String(line.round));
      await mkdir(to, { recursive: true });
      const findings = line.round > 0 && line.version !== null ? await findingsOf(ctx, line, lines[index - 1].best) : null;
      const ended = {};
      if (line.version !== null) {
        for (const problem of ctx.problems.filter((item) => item.side === "train")) {
          ended[problem.dir] = [];
          for (let index = 1; await exists(runFolder(ctx, line.round, problem, index)); index += 1) {
            if (JSON.parse((await readText(join(runFolder(ctx, line.round, problem, index), "stats.json"))) ?? "null")?.asked?.endedOnQuestion) ended[problem.dir].push(index);
          }
        }
      }
      await writeFile(join(to, "summary.md"), summaryText(line, findings, ctx.problems.filter((problem) => problem.side === "aside").length, ended));
      if (line.version === null) continue;
      for (const problem of ctx.problems.filter((item) => item.side === "train")) {
        const matters = await readJson(join(ctx.dir, "reference", problem.dir, "matters.json"));
        for (let index = 1; await exists(runFolder(ctx, line.round, problem, index)); index += 1) await copyRun(runFolder(ctx, line.round, problem, index), join(to, problem.dir, String(index)), { judged: true, matters });
      }
    }
  }

  /**
   * A round's summary for the adjuster: the change, whether it was kept and why with the numbers of both sides
   * (`findings`), and the marks of each problem trained on, with the runs that ended on a question to the person
   * (`ended`, by problem). Of the problems kept aside, their numbers and count only.
   */
  function summaryText(line, findings, asideCount, ended = {}) {
    const out = [`# Round ${line.round}`, ""];
    if (line.round === 0) out.push("Version 0, before any change.", "");
    else if (line.change) out.push(`Reason: ${line.change.reason}`, "", `Expected: ${line.change.expect}`, "", ...(line.change.wanted ? [`Wanted: ${line.change.wanted}`, ""] : []), ...(line.change.diff ? ["```diff", line.change.diff.trimEnd(), "```", ""] : []));
    if (line.version === null) out.push(`No change was made: ${line.noChange}`, "");
    else {
      const train = line.marks.train;
      const count = (n) => Math.round(n * 100) / 100;
      if (findings) out.push(...roundFindings(findings), "");
      else {
        out.push(`Problems trained on: nearness ${train.nearness.toFixed(2)}, tool failures ${count(train.failures)}.`, "");
        if (line.marks.aside) out.push(`The ${asideCount} ${asideCount === 1 ? "problem" : "problems"} kept aside, which you never see: nearness ${line.marks.aside.nearness.toFixed(2)}, tool failures ${count(line.marks.aside.failures)}.`, "");
      }
      const onQuestion = (dir) => (ended[dir]?.length ? `; ${ended[dir].length === 1 ? "run" : "runs"} ${ended[dir].join(", ")} ended on a question to the person, a legitimate end` : "");
      out.push(...Object.entries(train.problems).map(([dir, problem]) => `- ${dir}: nearness ${problem.nearness.toFixed(2)} (runs ${problem.runs.map((value) => value.toFixed(2)).join(", ")}), failures ${problem.failures.join(", ")}${onQuestion(dir)}`), "");
    }
    return `${out.join("\n").trimEnd()}\n`;
  }

  /**
   * Every option of a harness: its value in the trained agent's harness (the trained agent's own, else the harness's),
   * whether it is per agent, its kind and range, its help.
   */
  async function optionsText(best, { trainedFolder, harness }) {
    const engine = await getEngine();
    const own = best.agents[trainedFolder]?.agent.options ?? {};
    const options = best.harnesses[harness]?.options ?? {};
    const out = ["# Options", "", `Set a value in a harness's version/harnesses/<folder>/options.json for all its agents, or in an agent's \`options\` in its agent.json for that agent only (options marked per agent). A value here is the trained agent's, in version/harnesses/${harness}/.`, ""];
    for (const feature of engine.options()) {
      out.push(`## ${feature.title ?? feature.id} (${feature.id})`, "");
      if (feature.summary) out.push(feature.summary, "");
      for (const option of feature.options) {
        const value = own[feature.id]?.[option.id] ?? options[feature.id]?.[option.id];
        const range = [option.min !== undefined ? `from ${option.min}` : null, option.max !== undefined ? `to ${option.max}` : null, option.choices ? `one of ${option.choices.map((choice) => choice.id ?? choice).join(", ")}` : null].filter(Boolean).join(" ");
        out.push(`- \`${option.id}\`: ${JSON.stringify(value ?? null)}; ${option.kind}${range ? `, ${range}` : ""}${option.perAgent ? "; per agent" : ""}. ${option.help ?? ""}`);
      }
      out.push("");
    }
    return `${out.join("\n").trimEnd()}\n`;
  }

  /**
   * The closing measure (3.9), then the end: fresh runs of version 0 and of the best decide whether the best applies.
   * Its start is written on the sheet (`closingCause`, why the training is closing) with the state set back to
   * `training`, so that a Stop pressed before it does not cut it and the person can press Stop again during it. Stop
   * pressed during it (the state `stopping` once it began) ends every run under way after its call under way and
   * starts no other: a closing measure cut short measured nothing, so it decides nothing and nothing applies.
   */
  async function closing(ctx, cause) {
    const lines = await readRounds(home, ctx.id);
    const bestNumber = lines.at(-1)?.best ?? 0;
    let closed_ = { start: null, kept: null, band: null, gain: 0, shown: false, stopped: false };
    if (bestNumber !== 0) {
      const sheet = await readTraining(home, ctx.id, root);
      const cutBefore = sheet.closingCause !== null && sheet.state === "stopping";
      if (sheet.closingCause === null) await updateTraining(home, ctx.id, (stored) => ({ ...stored, state: "training", closingCause: cause }));
      changed(ctx.id);
      await rm(join(ctx.dir, "closing"), { recursive: true, force: true });
      const deciders = ctx.problems.filter((problem) => problem.side === ctx.deciding);
      const versions = [0, bestNumber];
      const tasks = [];
      for (const number of versions) {
        const version = (await readVersion(versionFolder(ctx, number))).version;
        for (const problem of deciders) for (const index of range(1, ctx.setup.runs)) tasks.push({ ...versionTask(ctx, "closing", version, problem, index, 1, closingFolder(ctx, number, problem, index)) });
      }
      const measured = !cutBefore && (await measure(ctx, tasks, { stoppable: true }));
      if (!measured) return await finish(ctx, "closingStopped", bestNumber, { ...closed_, stopped: true });
      const folderOf = (number) => (problem, index) => closingFolder(ctx, number, problem, index);
      const zero = (await marksOfVersion(ctx, 0, folderOf(0)))[ctx.deciding];
      const kept = (await marksOfVersion(ctx, bestNumber, folderOf(bestNumber)))[ctx.deciding];
      const pool = await poolOf(ctx, measuredVersions(lines));
      const decision = closingDecision({ bestVersion: bestNumber, best: kept, zero, ...pool, certainty: ctx.certainty });
      closed_ = { start: zero.nearness, kept: kept.nearness, band: band(pool.noiseN, ctx.certainty, kept, zero), gain: decision.gain, shown: decision.applied, on: decision.on, failures: { start: zero.failures, kept: kept.failures }, problems: deciders.length, side: ctx.deciding, stopped: false };
    }
    return finish(ctx, cause, bestNumber, closed_);
  }

  /** The end of a training: the closing measure's result written, the sheet finished with why, the adjuster's session removed. */
  async function finish(ctx, cause, bestNumber, closed_) {
    alive();
    await writeJson(join(ctx.dir, "closing.json"), { best: bestNumber, ...closed_ });
    const reasons = { stop: "Stopped by the person.", rounds: `It ran the ${ctx.setup.rounds} rounds set.`, patience: `${ctx.setup.patience} rounds in a row without gain.`, closingStopped: "Stopped by the person during the closing measure, so nothing applies." };
    await writeSummary(ctx, { closing: closed_ });
    await updateTraining(home, ctx.id, (stored) => ({ ...stored, state: "finished", stopReason: reasons[cause], endedAt: now().toISOString(), applied: closed_.shown }));
    const sessionFile = join(ctx.dir, "adjuster", "session.json");
    if (!role && (await exists(sessionFile))) {
      const engine = await getEngine();
      await engine.removeSession((await readJson(sessionFile)).session).catch(() => {});
    }
  }

  /** The summary of training.json, from what the directory holds (2.2). */
  async function writeSummary(ctx, extra = {}) {
    const lines = await readRounds(home, ctx.id);
    const last = lines.at(-1) ?? null;
    const bestNumber = last?.best ?? 0;
    const sides = { train: [], aside: [] };
    let both = 0;
    let all = 0;
    for (const problem of ctx.problems) {
      const ceiling = [];
      for (const index of [1, 2]) {
        const numbers = await runNumbers(referenceFolder(ctx, problem, index));
        if (numbers) ceiling.push(numbers.nearness);
      }
      if (ceiling.length) sides[problem.side].push(mean(ceiling));
      const matters = await readText(join(ctx.dir, "reference", problem.dir, "matters.json"));
      for (const matter of matters ? JSON.parse(matters) : []) {
        all += 1;
        if (matter.in1 && matter.in2) both += 1;
      }
    }
    const bestMarks = last ? await marksOfVersion(ctx, bestNumber) : { train: null, aside: null };
    const costs = await costsOf(ctx);
    await updateTraining(home, ctx.id, (stored) => ({
      ...stored,
      summary: {
        ...(stored.summary ?? {}),
        round: last?.round ?? 0,
        best: bestNumber,
        reference: { train: sides.train.length ? mean(sides.train) : null, aside: sides.aside.length ? mean(sides.aside) : null, agreement: all ? both / all : null },
        judgeFlips: lines[0]?.judgeFlips ?? null,
        noise: last ? { nearness: last.noise.nearness, failures: last.noise.failures } : null,
        marks: { train: bestMarks.train?.nearness ?? null, aside: bestMarks.aside?.nearness ?? null, failures: bestMarks[ctx.deciding]?.failures ?? null },
        closing: stored.summary?.closing ?? null,
        ...costs,
        ...extra,
      },
    }));
    changed(ctx.id);
  }

  /**
   * Cost by role, what nobody answered, and the questions put to the person (`asked`: how many the set-up answered,
   * and how many runs ended on a question), from the runs' stats and the roles' calls.
   */
  async function costsOf(ctx) {
    const by = { reference: [], trained: [], judge: [], adjuster: [] };
    const unanswered = { approvals: 0, questions: 0 };
    const asked = { answered: 0, endedOnQuestion: 0 };
    // A run taken from an earlier training was paid for there.
    const taken = new Set();
    for (const [problem, part] of Object.entries(ctx.training.taken ?? {})) {
      if (part.reference) for (const index of [1, 2]) taken.add(join(ctx.dir, "reference", problem, String(index)));
      for (const index of range(1, part.runs?.count ?? 0)) taken.add(join(ctx.dir, "runs", "0", problem, String(index)));
    }
    const stats = async (folder, role) => {
      const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
      for (const entry of entries.filter((item) => item.isFile() && item.name === "stats.json" && !taken.has(item.parentPath))) {
        const value = JSON.parse(await readFile(join(entry.parentPath, entry.name), "utf8"));
        if (value.cost) by[role].push(value.cost);
        unanswered.approvals += value.unanswered?.approvals ?? 0;
        unanswered.questions += value.unanswered?.questions ?? 0;
        asked.answered += value.asked.answered;
        if (value.asked.endedOnQuestion) asked.endedOnQuestion += 1;
      }
    };
    await stats(join(ctx.dir, "reference"), "reference");
    await stats(join(ctx.dir, "runs"), "trained");
    await stats(join(ctx.dir, "closing"), "trained");
    const latest = new Map();
    for (const line of ((await readText(join(ctx.dir, "costs.jsonl"))) ?? "").split("\n").filter(Boolean)) {
      const entry = JSON.parse(line);
      latest.set(`${entry.role}\n${entry.key}`, entry);
    }
    for (const entry of latest.values()) by[entry.role]?.push(entry.cost);
    return { cost: Object.fromEntries(Object.entries(by).map(([name, list]) => [name, list.length ? addCosts(list) : null])), unanswered, asked };
  }

  return {
    start,
    takes,
    stop,
    continue: resumeOne,
    status,
    resume,
    running: () => [...loops.keys()],
    /** Resolves when a training's loop in this process has ended (at once when none runs). */
    whenIdle: async (id) => {
      while (loops.has(id)) await loops.get(id);
    },
    close: async () => {
      closed = true;
    },
  };
}
