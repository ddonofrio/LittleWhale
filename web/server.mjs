// Server for the LittleWhale Web interface: serves web/public at /, keeps the desktop
// layout (icon positions and favorite locations) on disk behind /api/desktop, the inference providers behind /api/providers, and the
// models those providers serve behind /api/models, the agents behind /api/agents, the swarms behind /api/swarms,
// the harnesses behind /api/harnesses, the workflows behind /api/workflows with each one's options (the model its
// agents without one run on and Mini Coder's folder, kept in workflow-options.json), their runs behind /api/runs (runs-api.mjs), Kanban boards behind /api/boards (boards-api.mjs),
// Agent training's trainings and problem sets behind /api/trainings and /api/problem-sets (trainings-api.mjs), and the prompt and tool libraries behind /api/prompts and /api/tools.
// The server starts one engine (engine/index.mjs) on the LittleWhale home folder, which runs the harnesses of every
// run, and the trainer (trainer.mjs), which runs the trainings on it; it closes both when it stops.
// POST /api/reset deletes all of it but the providers, which {"providers": true} deletes too.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { checkProvider } from "./model-listing.mjs";
import { DECLARATIONS, declaredReasoning, effortCapabilities } from "./reasoning-effort.mjs";
import { allPrompts, listPrompts, readPrompt } from "./prompt-library.mjs";
import { allTools, listTools, readTool } from "./tool-library.mjs";
import { engineFamilies } from "./engine-tools.mjs";
import { SAMPLING_FIELDS, unslothSamplingForIds } from "./unsloth-sampling.mjs";
import { CUSTOM, CUSTOM_APIS, catalogEntry } from "./public/provider-catalog.js";
import { isFavoriteLocation, placeFavorite, readFavorites } from "./public/favorites.js";
import { convertOldHarness, definitionServer, workflowModelUse } from "./harness-definition.mjs";
import { optionProblems, toAgentFields } from "./item-checks.mjs";
import { modelKey } from "./public/model-key.js";
import { isOldHarness, normalizeHarness } from "./public/harness.js";
import { completeAgentOptions, completeOptions, optionRegistry } from "./public/harness-options.js";
import { normalizeSwarm } from "./public/swarm.js";
import { normalizeWorkflow } from "./public/workflow.js";
import { runsApi, toFolder } from "./runs-api.mjs";
import { SOURCE_ROOT, WIZARD, readBuiltins } from "./builtins.mjs";
import { isActive } from "./public/run.js";
import { wizardApi } from "./wizard-api.mjs";
import { boardsApi } from "./boards-api.mjs";
import { boardTools } from "./board-tools.mjs";
import { boardPump, readRulesTemplate } from "./board-pump.mjs";
import { GIT_MISSING, workspaces } from "./board-workspaces.mjs";
import { trainedFor, trainingEntries, trainingsApi } from "./trainings-api.mjs";
import { createTrainer } from "./trainer.mjs";
import { trainingsThatApply } from "./trained-versions.mjs";
import { deleteTrainingsOf } from "./training-store.mjs";

const root = fileURLToPath(new URL("./public/", import.meta.url));
// The LittleWhale home folder and its state files, set by `startWebServer`.
let home;
let stateFile;
let providersFile;
let modelSettingsFile;
let agentsFile;
let swarmsFile;
let harnessesFile;
let workflowsFile;
let workflowOptionsFile;
let mcpSecretsFile;
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
const ICON_ROUTE = /^\/api\/desktop\/icons\/([a-z0-9-]{1,64})$/;
const FAVORITE_ROUTE = /^\/api\/desktop\/favorites\/([a-z0-9-]{1,64})$/;
const PROVIDER_ROUTE = /^\/api\/providers\/([a-f0-9-]{36})$/;
const AGENT_ROUTE = /^\/api\/agents\/([a-f0-9-]{36})$/;
const SWARM_ROUTE = /^\/api\/swarms\/([a-f0-9-]{36})$/;
const HARNESS_ROUTE = /^\/api\/harnesses\/([a-f0-9-]{36})$/;
const WORKFLOW_ROUTE = /^\/api\/workflows\/([a-f0-9-]{36})$/;
const WORKFLOW_OPTIONS_ROUTE = /^\/api\/workflows\/([a-f0-9-]{36})\/options$/;
const UUID = /^[a-f0-9-]{36}$/;
const MAX_BODY = 16 * 1024;
const MAX_AGENT_BODY = 256 * 1024; // an agent may carry prompt text of its own
const MAX_HARNESS_BODY = 512 * 1024; // a harness holds every option's value, and agents' own values
const MAX_WORKFLOW_BODY = 128 * 1024; // a workflow holds its nodes and arrows

let writing = Promise.resolve(); // serializes updates of the state files
/** Run `task` after every update already queued, and before any queued later. */
const serialize = (task) => (writing = writing.catch(() => {}).then(task));
/**
 * The server's engine, started once on the LittleWhale home folder, where DeepSeek Harness's sessions of earlier
 * runs already are. It is loaded rather than imported, so the server starts whatever state the engine is in; it
 * rejects, with the reason, when it cannot start, such as when DeepSeek Harness is not built.
 */
let engine;
/** The engine, or null when it could not start. */
const startedEngine = () => engine.catch(() => null);
/**
 * The engine's option registry as the harness form draws it (web/public/harness-options.js): the groups of
 * features with their options, the presets with their values, and the services a harness may name with the tools
 * each enables. Null when the engine could not start.
 */
let harnessRegistry;
let handleRuns;
let handleWizard;
let handleBoards;
let pump;
let handleTrainings;
/** The trainer (trainer.mjs): it runs the person's trainings in this process, on the server's engine. */
let trainer;

/**
 * Start the server: the engine on the LittleWhale home folder, then HTTP on `host` and `port`. `clock` times the
 * engine's schedules (engine/docs/api.md, "Schedules"), so a test can move time; the system's by default.
 * Resolves with `{ url, close }`; `close` stops the runs' nodes, the engine, and the HTTP server.
 * @param {{ home?: string, port?: number, host?: string, clock?: object }} [options]
 */
export async function startWebServer(options = {}) {
  home = options.home ?? process.env.LITTLEWHALE_HOME ?? join(homedir(), ".littlewhale");
  const port = Number(options.port ?? process.env.PORT ?? 5173);
  const host = options.host ?? process.env.HOST ?? "127.0.0.1";
  stateFile = join(home, "desktop.json");
  providersFile = join(home, "providers.json");
  modelSettingsFile = join(home, "model-settings.json");
  agentsFile = join(home, "agents.json");
  swarmsFile = join(home, "swarms.json");
  harnessesFile = join(home, "harnesses.json");
  workflowsFile = join(home, "workflows.json");
  workflowOptionsFile = join(home, "workflow-options.json");
  mcpSecretsFile = join(home, "mcp-secrets.json");
  engine = import("../engine/index.mjs").then(({ createEngine }) =>
    createEngine({ home, log: (level, message) => level !== "debug" && console.error(`LittleWhale engine (${level}): ${message}`), ...(options.clock ? { clock: options.clock } : {}) }),
  );
  engine.catch((error) => console.error(`LittleWhale: the engine could not start. ${error?.message ?? error}`));
  harnessRegistry = engine.then((started) => ({ ...optionRegistry(started.options(), started.presets()), services: serviceList(started) }), () => null);
  await takeOverChosenModels().catch((error) => console.error("LittleWhale: could not take over the model the Workflow Wizard kept in an earlier version.", error));
  // Kanban boards (boards-api.mjs): definitions, tickets, and the one function every change to a board goes through.
  // Its pump, made below, says what each board is doing, and refuses the deletion of a board with a run in progress.
  // The boards' git (board-workspaces.mjs) says what a folder is before it is given to a board, and makes a board's
  // folder with files a repository once the person says yes, with the rules files a board writes; a board the pump
  // paused to ask that question is resumed then, and one the person has not started stays as it is.
  const boardWorkspaces = workspaces({ home });
  const boardRules = () => readRulesTemplate(join(SOURCE_ROOT, "boards", "littlewhale", "rules"));
  handleBoards = boardsApi({
    home,
    readJson,
    json,
    writeState,
    serialize,
    readPredefined: () => readBuiltins("boards"),
    readWorkflowIds: async () => new Set((await listWorkflows()).map((workflow) => workflow.id)),
    beforeDelete: (board) => pump.beforeDelete(board),
    pumpStatus: (id, board) => pump?.status(id, board) ?? null,
    inspect: async (folder) => {
      const found = await boardWorkspaces.inspect(folder, { rules: await boardRules() });
      return found.kind === "no-git" ? { ...found, message: GIT_MISSING } : found;
    },
    makeRepository: async (board) => {
      const made = await boardWorkspaces.prepare(board.source.folder, { rules: await boardRules(), make: true });
      return made.refusal ? { refusal: made.refusal } : { made: true };
    },
  });
  // The board's tools, which the runs a board launches offer their agents (board-tools.mjs). What a run left
  // uncommitted in its work folder is the pump's to say, made below: a run of a team that may not commit has nothing.
  // The home says where the boards' work folders are, whose paths the tools make relative in what a team writes.
  const clientTools = boardTools({ boards: handleBoards, home, uncommitted: (run) => pump?.uncommitted(run) ?? { files: [], count: 0, halfway: [] } });
  handleRuns = runsApi({
    home,
    readJson,
    json,
    writeState,
    serialize,
    readWorkflows: () => listWorkflows(),
    runtimeContext: () => runtimeContext(),
    engine: () => engine,
    checkWorkflowModel: (model) => toModelEntry(model),
    keepWorkflowModel: (workflowId, model) => keepWorkflowModel(workflowId, model),
    clientTools,
  });
  // The pump (board-pump.mjs): one workflow at a time per board, launched with the message of its call, in the place
  // the board's workspaces make ready (board-workspaces.mjs). It picks every board up from what is stored.
  pump = boardPump({
    boards: handleBoards,
    runs: {
      launch: handleRuns.launch,
      onChange: handleRuns.onChange,
      readBoardRuns: handleRuns.readBoardRuns,
      findRun: handleRuns.findRun,
      readEnvironments: handleRuns.readEnvironments,
      readLogGroups: handleRuns.readLogGroups,
      readWorkflow: async (id) => (await listWorkflows()).find((workflow) => workflow.id === id) ?? null,
      stop: handleRuns.stop,
    },
    workspaces: boardWorkspaces,
    rules: boardRules,
    home,
    writeState,
  });
  // Options left by a workflow deleted while its run went on go once the run has ended.
  await pruneWorkflowOptions().catch((error) => console.error("LittleWhale: could not forget the options of deleted workflows.", error));
  handleWizard = wizardApi({
    json,
    readJson,
    runs: handleRuns,
    readProviders: () => readProviders(),
    readWorkflows: () => listWorkflows(),
    // The wizard's model is its workflow's option, as any workflow's.
    readWizardModel: async () => (await readWorkflowOptions())[WIZARD.workflowId]?.model ?? null,
    setWizardModel: (model) => keepWorkflowModel(WIZARD.workflowId, model),
  });
  // Agent training (trainings-api.mjs): the routes of trainings and problem sets, and the trainer they start.
  trainer = makeTrainer();
  handleTrainings = trainingsApi({
    home,
    readJson,
    json,
    trainer: () => trainer,
    readItems: savedItems,
    readBoard: (id) => handleBoards.readBoard(id),
    providerStatus: async (ids) => {
      const providers = await readProviders();
      return Object.fromEntries(
        await Promise.all(
          ids.map(async (id) => {
            const provider = providers.find((each) => each.id === id);
            return [id, provider ? { online: (await checkProvider(provider)).online, name: provider.name } : { online: false, name: null }];
          }),
        ),
      );
    },
  });
  const server = createServer(serve);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  const url = `http://${host.includes(":") ? `[${host}]` : host}:${server.address().port}`;
  await pump.start().catch((error) => console.error("LittleWhale: the boards' pump could not start.", error));
  // Trainings found running when the server stopped go on from their first unfinished step.
  await trainer.resume().catch((error) => console.error("LittleWhale: the trainings that were running could not go on.", error));
  // Agents reach the API at this address: the Workflow Wizard, through its shell.
  process.env.LITTLEWHALE_URL = url;
  let closing = null;
  const close = () =>
    (closing ??= (async () => {
      await new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      });
      // The pump first, and what its boards were doing: nothing launches once the runs' nodes are closed.
      await pump.stop().catch(() => {});
      await trainer.close().catch(() => {});
      await handleRuns.closeAll().catch(() => {});
      await engine.then((started) => started.close(), () => {});
    })());
  return { url, close };
}

/** The trainer, on the server's engine and its saved items. */
function makeTrainer() {
  return createTrainer({ home, engine: () => engine, engineHome: home, runtime: runtimeContext, items: savedItems, readBoard: (id) => handleBoards.readBoard(id) });
}

/**
 * The saved items a training is taken over, as the server lists them: the workflows, harnesses, swarms and agents,
 * and the text of every library prompt the agents use (path → text).
 */
async function savedItems() {
  const [workflows, harnesses, swarms, agents] = await Promise.all([listWorkflows(), listHarnesses(), listSwarms(), listAgents()]);
  return { workflows, harnesses, swarms, agents, prompts: await promptTexts(agents) };
}

/** The text of every library prompt some agent uses, by path; a prompt the library lacks is empty. */
async function promptTexts(agents) {
  const prompts = new Map();
  for (const agent of agents) {
    for (const prompt of agent.prompts) {
      if (prompt.path && !prompts.has(prompt.path)) prompts.set(prompt.path, (await readPrompt(prompt.path))?.text ?? "");
    }
  }
  return prompts;
}

/**
 * The services a harness may name, each with the tools that need it (engine.services(), engine.tools()).
 * @returns {{ id: string, title: string, summary: string, tools: string[] }[]}
 */
function serviceList(started) {
  const tools = started.tools().flatMap((family) => family.tools);
  return (started.services?.() ?? []).map((service) => ({ ...service, tools: tools.filter((tool) => tool.needs?.service === service.id).map((tool) => tool.id) }));
}

// Run as a program, the server starts on LITTLEWHALE_HOME, HOST, and PORT; closing it closes the runs' nodes and the
// engine, and running runs go on at the next start.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const started = await startWebServer();
  console.log(`LittleWhale Web: ${started.url}`);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => {
      started.close().finally(() => process.exit(0));
      setTimeout(() => process.exit(0), 8000).unref();
    });
  }
}

/** How long a provider's model listing is reused for the definitions of runs, in milliseconds. */
const LISTING_TTL = 60_000;
const listingCache = new Map(); // provider id -> {at, models}

/** The model listings of some providers, by provider id, each asked at most once a minute. */
async function providerListings(ids) {
  const providers = (await readProviders()).filter((provider) => ids.includes(provider.id));
  const entries = await Promise.all(
    providers.map(async (provider) => {
      const known = listingCache.get(provider.id);
      if (known && Date.now() - known.at < LISTING_TTL) return [provider.id, known.models];
      const answer = await checkProvider(provider).catch(() => ({ models: null }));
      const models = answer.models ?? [];
      if (answer.models) listingCache.set(provider.id, { at: Date.now(), models });
      return [provider.id, models];
    }),
  );
  return Object.fromEntries(entries);
}

/**
 * What a harness's definition is built from: the saved workflows, harnesses, swarms, agents, and providers (with keys), the
 * prompt texts and tool ids, the saved sampling settings, the environment (for keys no provider saved), the
 * providers' model listings, the workflows' options (the model a workflow's agents without one run on), and the
 * trainings that apply to the saved items (trained-versions.mjs), each with its kept version.
 */
async function runtimeContext() {
  const [workflows, harnesses, swarms, agents, providers, modelSettings, workflowOptions] = await Promise.all([listWorkflows(), listHarnesses(), listSwarms(), listAgents(), readProviders(), readModelSettings(), readWorkflowOptions()]);
  const prompts = await promptTexts(agents);
  const toolIds = new Map();
  for (const agent of agents) {
    for (const path of agent.tools) {
      if (!toolIds.has(path)) toolIds.set(path, (await readTool(path))?.id ?? path);
    }
  }
  const trainings = await trainingsThatApply(home, { workflows, harnesses, swarms, agents, prompts });
  return { workflows, harnesses, swarms, agents, providers, prompts, toolIds, modelSettings, env: process.env, listings: providerListings, mcpSecrets: await readMcpSecrets(), workflowOptions, trainings };
}

async function serve(req, res) {
  let path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  if (path.startsWith("/api/")) {
    try {
      await api(req, res, path);
    } catch (error) {
      console.error(error);
      json(res, 500, { error: "Could not read or write the saved state." });
    }
    return;
  }
  // Browsers that ask for /favicon.ico directly get the app icon too.
  if (path === "/favicon.ico") path = "/assets/little-whale-logo.png";
  const file = normalize(join(root, path.endsWith("/") ? `${path}index.html` : path));
  if (!file.startsWith(root)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      "content-type": types[extname(file)] ?? "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found");
  }
}

/**
 * GET /api/desktop returns the layout; PUT /api/desktop/icons/<id> stores one icon's {x, y};
 * DELETE /api/desktop/icons forgets every icon position, so icons go back to their starting places.
 */
async function api(req, res, path) {
  if (path === "/api/prompts" && req.method === "GET") {
    await libraryApi(req, res, listPrompts, readPrompt, allPrompts);
    return;
  }
  if (path === "/api/tools" && req.method === "GET") {
    // The Tools view says what this installation's engine runs; the engine is asked once, on the first request.
    const families = await engineFamilies(() => engine);
    await libraryApi(req, res, (folder) => listTools(folder, families), (file) => readTool(file, families), allTools);
    return;
  }
  if (path === "/api/models" && req.method === "GET") {
    json(res, 200, await listModels());
    return;
  }
  if (path === "/api/models/settings") {
    await modelSettingsApi(req, res);
    return;
  }
  if (path.startsWith("/api/agents")) {
    await agentsApi(req, res, path);
    return;
  }
  if (path.startsWith("/api/swarms")) {
    await swarmsApi(req, res, path);
    return;
  }
  if (path === "/api/harness/options" && req.method === "GET") {
    const registry = await harnessRegistry;
    if (registry) json(res, 200, registry);
    else json(res, 503, { error: await engineUnavailable() });
    return;
  }
  if (path.startsWith("/api/harnesses")) {
    await harnessesApi(req, res, path);
    return;
  }
  if (path.startsWith("/api/workflows")) {
    await workflowsApi(req, res, path);
    return;
  }
  if (path.startsWith("/api/boards") && (await handleBoards(req, res, path))) return;
  if (await handleTrainings(req, res, path)) return;
  if (await handleWizard(req, res, path)) return;
  if (await handleRuns(req, res, path)) return;
  if (path.startsWith("/api/providers")) {
    await providersApi(req, res, path);
    return;
  }
  if (path === "/api/reset" && req.method === "POST") {
    const body = await readJson(req);
    await serialize(() => resetHome({ providers: body?.providers === true }));
    json(res, 200, { reset: true, providers: body?.providers === true });
    return;
  }
  if (path === "/api/desktop" && req.method === "GET") {
    json(res, 200, await readDesktop());
    return;
  }
  const favorite = FAVORITE_ROUTE.exec(path);
  if (favorite && (req.method === "PUT" || req.method === "DELETE")) {
    const id = favorite[1];
    const body = req.method === "PUT" ? await readJson(req) : {};
    if (!isFavoriteLocation(id) || !body || typeof body !== "object" || Array.isArray(body) || (body.before != null && !isFavoriteLocation(body.before))) {
      json(res, 400, { error: "Expected a workspace location and an optional favorite to place it before." });
      return;
    }
    const favorites = await serialize(async () => {
      const desktop = await readDesktop();
      desktop.favorites = req.method === "DELETE"
        ? desktop.favorites.filter((entry) => entry !== id)
        : placeFavorite(desktop.favorites, id, body.before);
      await writeDesktop(desktop);
      return desktop.favorites;
    });
    json(res, 200, { favorites });
    return;
  }
  if (path === "/api/desktop/icons" && req.method === "DELETE") {
    writing = writing.catch(() => {}).then(async () => {
      const desktop = await readDesktop();
      desktop.icons = {};
      await writeDesktop(desktop);
    });
    await writing;
    json(res, 200, { icons: {} });
    return;
  }
  const icon = ICON_ROUTE.exec(path);
  if (icon && req.method === "PUT") {
    const position = await readPosition(req);
    if (!position) {
      json(res, 400, { error: "Expected a JSON body like {\"x\": 0, \"y\": 0}." });
      return;
    }
    writing = writing.catch(() => {}).then(async () => {
      const desktop = await readDesktop();
      desktop.icons[icon[1]] = position;
      await writeDesktop(desktop);
    });
    await writing;
    json(res, 200, position);
    return;
  }
  json(res, 404, { error: "Not found" });
}

async function readPosition(req) {
  return toPosition(await readJson(req));
}

/** Read a JSON request body; anything else, or a body over `limit` characters, reads as null. */
async function readJson(req, limit = MAX_BODY) {
  if (!req.headers["content-type"]?.startsWith("application/json")) return null;
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) return null;
  }
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function toPosition(value) {
  if (!Number.isFinite(value?.x) || !Number.isFinite(value?.y)) return null;
  return { x: Math.round(value.x), y: Math.round(value.y) };
}

/** Read the stored layout, keeping only well-formed entries; a missing file is an empty layout. */
async function readDesktop() {
  let stored;
  try {
    stored = JSON.parse(await readFile(stateFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  const icons = {};
  for (const [id, value] of Object.entries(stored?.icons ?? {})) {
    const position = toPosition(value);
    if (position && /^[a-z0-9-]{1,64}$/.test(id)) icons[id] = position;
  }
  return { icons, favorites: readFavorites(stored?.favorites) };
}

async function writeDesktop(desktop) {
  await writeState(stateFile, desktop);
}

/** Replace a state file atomically; it may hold API keys, so only the user can read it. */
/**
 * Reset to factory defaults: stop every run, close every board's work folders, then delete everything in the
 * LittleWhale home folder (agents, swarms, harnesses, workflows, runs, logs, memories, settings, the desktop layout)
 * but providers.json, unless `providers`.
 * Folders outside the home folder, such as a run environment the user chose, are left alone.
 */
async function resetHome({ providers }) {
  // The pump is halted first, so that nothing it does meanwhile (a look the runs' stop below sets off, a work folder
  // being opened) leaves a work folder after the close below.
  pump.halt();
  // The trainings' loops stop before their directories go; a new trainer takes the reset home.
  await trainer.close().catch((error) => console.error("LittleWhale: the trainings could not be stopped.", error));
  trainer = makeTrainer();
  await handleRuns.reset();
  // Each board's work folders are linked worktrees of the person's repository: closed through git first, so that the
  // repository keeps no record of a folder that is deleted below.
  await pump.closeAllWork().catch((error) => console.error("LittleWhale: the boards' work folders could not be closed.", error));
  // The pump forgets every board at once, and what a board was doing does nothing more. Its tasks are not awaited
  // here: one may be waiting on `serialize`, which this reset holds.
  pump.reset().catch((error) => console.error("LittleWhale: the boards' pump could not reset.", error));
  const entries = await readdir(home).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  for (const name of entries) {
    if (!providers && name === "providers.json") continue;
    await rm(join(home, name), { recursive: true, force: true });
  }
}

async function writeState(file, value) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, file);
}

/**
 * Inference providers, kept in providers.json in the order the user arranged them.
 *   GET    /api/providers           the list; API keys never leave the server, only `hasApiKey`
 *   POST   /api/providers           add one from {kind, name, baseURL, apiKey, api}
 *   PUT    /api/providers/<id>      change one; an absent or empty apiKey keeps the saved key
 *   DELETE /api/providers/<id>      remove one
 *   PUT    /api/providers/order     reorder from {ids: [...]}
 *   GET    /api/providers/status    {<id>: {online, models, reason}}: whether each provider is connected (null
 *                                   when it cannot be checked), how many models it lists, and why it is offline
 */
async function providersApi(req, res, path) {
  if (path === "/api/providers" && req.method === "GET") {
    json(res, 200, { providers: (await readProviders()).map(publicProvider) });
    return;
  }
  if (path === "/api/providers/status" && req.method === "GET") {
    const providers = await readProviders();
    const answers = await Promise.all(providers.map(checkProvider));
    json(
      res,
      200,
      Object.fromEntries(providers.map((provider, i) => [provider.id, { online: answers[i].online, models: answers[i].models?.length ?? null, reason: answers[i].reason ?? null }])),
    );
    return;
  }
  if (path === "/api/providers" && req.method === "POST") {
    const fields = toProviderFields(await readJson(req));
    if (!fields) {
      json(res, 400, { error: "Expected a provider like {\"kind\": \"openai\", \"name\": \"OpenAI\"}." });
      return;
    }
    const provider = { id: randomUUID(), ...fields };
    await updateProviders((providers) => [...providers, provider]);
    json(res, 201, publicProvider(provider));
    return;
  }
  if (path === "/api/providers/order" && req.method === "PUT") {
    const ids = (await readJson(req))?.ids;
    if (!Array.isArray(ids)) {
      json(res, 400, { error: "Expected {\"ids\": [...]}." });
      return;
    }
    // Providers the list leaves out keep their relative order after the listed ones.
    const providers = await updateProviders((providers) => inOrder(providers, ids));
    json(res, 200, { providers: providers.map(publicProvider) });
    return;
  }
  const route = PROVIDER_ROUTE.exec(path);
  if (route && req.method === "PUT") {
    const body = await readJson(req);
    const fields = toProviderFields(body);
    if (!fields) {
      json(res, 400, { error: "Expected a provider like {\"kind\": \"openai\", \"name\": \"OpenAI\"}." });
      return;
    }
    let updated = null;
    await updateProviders((providers) =>
      providers.map((provider) => {
        if (provider.id !== route[1]) return provider;
        updated = { ...provider, ...fields, apiKey: fields.apiKey || provider.apiKey };
        return updated;
      }),
    );
    if (updated) json(res, 200, publicProvider(updated));
    else json(res, 404, { error: "No such provider." });
    return;
  }
  if (route && req.method === "DELETE") {
    await updateProviders((providers) => providers.filter((provider) => provider.id !== route[1]));
    json(res, 200, { deleted: route[1] });
    return;
  }
  json(res, 404, { error: "Not found" });
}

/** Validate the editable fields of a provider; null when they are not well formed. */
function toProviderFields(value) {
  if (!value || typeof value !== "object") return null;
  const { kind, name = "", baseURL = "", apiKey = "", api } = value;
  const entry = catalogEntry(kind);
  if (!entry && kind !== CUSTOM) return null;
  if (typeof name !== "string" || name.length > 80) return null;
  if (typeof baseURL !== "string" || baseURL.length > 2048 || (baseURL && !isHttpUrl(baseURL))) return null;
  if (typeof apiKey !== "string" || apiKey.length > 4096) return null;
  const customApi = CUSTOM_APIS.some((option) => option.id === api) ? api : "openai";
  return {
    kind,
    name: name.trim() || entry?.name || "Custom Provider",
    baseURL: baseURL.trim(),
    apiKey: apiKey.trim(),
    ...(kind === CUSTOM ? { api: customApi } : {}),
  };
}

function isHttpUrl(text) {
  try {
    return ["http:", "https:"].includes(new URL(text).protocol);
  } catch {
    return false;
  }
}

function publicProvider({ apiKey, ...provider }) {
  return { ...provider, hasApiKey: Boolean(apiKey) };
}

async function readProviders() {
  let stored;
  try {
    stored = JSON.parse(await readFile(providersFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  const providers = [];
  for (const value of Array.isArray(stored?.providers) ? stored.providers : []) {
    const fields = toProviderFields(value);
    if (fields && typeof value.id === "string" && /^[a-f0-9-]{36}$/.test(value.id)) providers.push({ id: value.id, ...fields });
  }
  return providers;
}

/** Apply a change to the stored providers, one change at a time, and return the result. */
async function updateProviders(change) {
  let result;
  writing = writing.catch(() => {}).then(async () => {
    result = change(await readProviders());
    await writeState(providersFile, { providers: result });
  });
  await writing;
  return result;
}

/**
 * GET /api/models: the models of every online provider, grouped by vendor (who made the model, not who serves it).
 * A model several providers serve appears once, with each provider and the id it goes by there.
 * Returns {vendors: [{vendor, models: [{key, customized, name, contextWindow, maxOutput, input, price, created, description,
 * providers: [{id, name, modelId, price, effort, knownEffort}]}]}], online: <providers online>, providers: <providers saved>}.
 * `effort` is what reasoning effort the model takes at that provider (web/reasoning-effort.mjs): what the user
 * declared of the model in its settings, else what LittleWhale's tables know, which `knownEffort` always is.
 */
async function listModels() {
  const [providers, settings] = await Promise.all([readProviders(), readModelSettings()]);
  const answers = await Promise.all(providers.map(checkProvider));
  const merged = new Map();
  providers.forEach((provider, i) => {
    for (const { reasoning, ...model } of answers[i].models ?? []) {
      const key = modelKey(model.vendor, model.id);
      const knownEffort = effortCapabilities(provider, model.id, reasoning);
      const declared = declaredReasoning(settings, model.vendor, model.id);
      const effort = declared ? effortCapabilities(provider, model.id, reasoning, declared) : knownEffort;
      const serving = { id: provider.id, name: provider.name, modelId: model.id, price: model.price, effort, knownEffort };
      const known = merged.get(key);
      if (!known) {
        const { id, ...fields } = model;
        merged.set(key, { key, ...fields, providers: [serving] });
        continue;
      }
      known.providers.push(serving);
      // Each provider describes the model partly; keep whatever any of them knows.
      for (const field of ["contextWindow", "maxOutput", "input", "price", "created", "description", "tools"]) known[field] ??= model[field];
      if (known.name === known.providers[0].modelId && model.name !== model.id) known.name = model.name;
    }
  });
  const vendors = new Map();
  for (const model of merged.values()) {
    model.customized = model.key in settings;
    if (!vendors.has(model.vendor)) vendors.set(model.vendor, []);
    vendors.get(model.vendor).push(model);
  }
  const byName = (a, b) => a.localeCompare(b, "en", { sensitivity: "base", numeric: true });
  return {
    vendors: [...vendors]
      .sort(([a], [b]) => (a === "Other") - (b === "Other") || byName(a, b))
      .map(([vendor, models]) => ({ vendor, models: models.sort((a, b) => byName(a.name, b.name)) })),
    online: answers.filter((answer) => answer.online).length,
    providers: providers.length,
  };
}

/**
 * A model's settings: its sampling (Unsloth Studio's recommendation, and what the user saved over it) and how it
 * reasons, as the user declared it.
 *   GET /api/models/settings?key=<model key>&id=<model id>&id=…  {fields, defaults, source, saved, reasoning}
 *       `id` repeats once per id the model goes by; the recommendation follows the best match among them. `saved` is
 *       the sampling saved, or null; `reasoning` the declaration ("effort" or "none"), or null
 *   PUT /api/models/settings  {key, values, reasoning}  saves the model's settings whole: `values` over the
 *       recommendation, and `reasoning`; empty values and a null reasoning forget the model
 * Model keys are the `key` of GET /api/models. Saved settings live in model-settings.json, as
 * {"models": {"<model key>": {"sampling": {...}, "reasoning": "effort" | "none"}}}, each part only when set.
 */
async function modelSettingsApi(req, res) {
  const url = new URL(req.url ?? "/", "http://x");
  if (req.method === "GET") {
    const key = url.searchParams.get("key") ?? "";
    const ids = url.searchParams.getAll("id").filter(Boolean).slice(0, 20);
    const { values, source } = unslothSamplingForIds(ids);
    const saved = (await readModelSettings())[key] ?? {};
    json(res, 200, { fields: SAMPLING_FIELDS, defaults: values, source, saved: saved.sampling ?? null, reasoning: saved.reasoning ?? null });
    return;
  }
  if (req.method === "PUT") {
    const body = await readJson(req);
    const values = toSamplingValues(body?.values);
    const reasoning = body?.reasoning;
    if (typeof body?.key !== "string" || !body.key || body.key.length > 400 || !values || !(reasoning === null || DECLARATIONS.includes(reasoning))) {
      json(res, 400, { error: `Expected {"key": "<model key>", "values": {"temperature": 0.7}, "reasoning": ${[...DECLARATIONS.map((item) => `"${item}"`), "null"].join(" | ")}}.` });
      return;
    }
    const entry = toModelSettings({ sampling: values, reasoning });
    writing = writing.catch(() => {}).then(async () => {
      const settings = await readModelSettings();
      if (entry) settings[body.key] = entry;
      else delete settings[body.key];
      await writeState(modelSettingsFile, { models: settings });
    });
    await writing;
    json(res, 200, { key: body.key, saved: entry?.sampling ?? null, reasoning: entry?.reasoning ?? null });
    return;
  }
  json(res, 404, { error: "Not found" });
}

/** Keep the known sampling fields whose values are numbers within their range; null when `value` is not an object. */
function toSamplingValues(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const values = {};
  for (const field of SAMPLING_FIELDS) {
    const n = value[field.key];
    if (typeof n !== "number" || !Number.isFinite(n) || n < field.min || n > field.max) continue;
    values[field.key] = field.integer ? Math.round(n) : n;
  }
  return values;
}

/** A model's saved settings with only their valid, set parts: {sampling?, reasoning?}; null when nothing is set. */
function toModelSettings(value) {
  const sampling = toSamplingValues(value?.sampling);
  const entry = {
    ...(sampling && Object.keys(sampling).length ? { sampling } : {}),
    ...(DECLARATIONS.includes(value?.reasoning) ? { reasoning: value.reasoning } : {}),
  };
  return Object.keys(entry).length ? entry : null;
}

/** The saved model settings, by model key: {sampling?, reasoning?} each (see modelSettingsApi). */
async function readModelSettings() {
  try {
    const stored = JSON.parse(await readFile(modelSettingsFile, "utf8"));
    const settings = {};
    for (const [key, value] of Object.entries(stored?.models ?? {})) {
      const entry = toModelSettings(value);
      if (entry) settings[key] = entry;
    }
    return settings;
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    return {};
  }
}

/**
 * The prompt and tool libraries, read-only (see web/prompt-library.mjs and web/tool-library.mjs):
 *   GET /api/prompts?path=<folder>   {path, trail, entries}: the folder's subfolders and prompts; no path is the root
 *   GET /api/prompts?file=<prompt>   {path, trail, name, source, kind, used, text}: one prompt
 *   GET /api/tools?path=<folder>     {path, trail, entries}: the folder's subfolders and tools
 *   GET /api/tools?file=<tool>       one tool, with its description prompt and guidance prompts
 *   GET /api/prompts?all, /api/tools?all   {entries}: every item, each with `folder`, the labels of its folders
 */
async function libraryApi(req, res, list, read, all) {
  const query = new URL(req.url ?? "/", "http://x").searchParams;
  if (query.has("all")) {
    json(res, 200, { entries: await all() });
    return;
  }
  const answer = query.has("file") ? await read(query.get("file")) : await list(query.get("path") ?? "");
  if (answer) json(res, 200, answer);
  else json(res, 404, { error: "Not found in the library." });
}

/**
 * Agents, kept in agents.json in the order the user arranged them. An agent is one or more models, tried in order,
 * one or more prompts, from the prompt library or its own text, joined in order into its system prompt, any number
 * of tools from the tool library. Each model has its reasoning effort: a level, or null for the model's own default.
 * `description` is for people; `toolDescription` is what other agents read of it in the tool that launches agents.
 * `launches`, when there, holds the ids of the agents it may launch, of those its swarms let be launched; without it,
 * any of them. A copy (`copyOf`, the id of the agent copied) that names the original there names itself instead.
 * Tools are named by library path. A path of a tool the library no longer keeps (tools/consolidation.json) becomes
 * the paths of the tools that do its job now, or is dropped; a listed agent whose stored paths changed so has
 * `toolChanges` saying which and why, kept with it until it is saved again (web/tool-consolidation.mjs).
 *   GET    /api/agents           {agents: [...]}
 *   POST   /api/agents           add one from {name, description, toolDescription, models, prompts, tools, launches, copyOf}
 *   PUT    /api/agents/<id>      replace one's fields
 *   DELETE /api/agents/<id>      remove one
 *   PUT    /api/agents/order     reorder from {ids: [...]}
 */
async function agentsApi(req, res, path) {
  if (path === "/api/agents" && req.method === "GET") {
    json(res, 200, { agents: await listAgents() });
    return;
  }
  if (path === "/api/agents" && req.method === "POST") {
    const body = await readJson(req, MAX_AGENT_BODY);
    const fields = toAgentFields(body);
    if (!fields) {
      json(res, 400, { error: AGENT_SHAPE });
      return;
    }
    const agent = { id: randomUUID(), ...fields };
    if (agent.launches) agent.launches = agent.launches.map((id) => (id === body.copyOf ? agent.id : id));
    await updateAgents((agents) => [...agents, agent]);
    json(res, 201, agent);
    return;
  }
  if (path === "/api/agents/order" && req.method === "PUT") {
    const ids = (await readJson(req))?.ids;
    if (!Array.isArray(ids)) {
      json(res, 400, { error: "Expected {\"ids\": [...]}." });
      return;
    }
    await updateAgents((agents) => inOrder(agents, ids));
    json(res, 200, { agents: await listAgents() });
    return;
  }
  const route = AGENT_ROUTE.exec(path);
  if (route && (await isBuiltin("agent", route[1]))) {
    json(res, 403, { error: "This agent comes with LittleWhale and cannot be changed or deleted; duplicate it to change it." });
    return;
  }
  if (route && req.method === "PUT") {
    const fields = toAgentFields(await readJson(req, MAX_AGENT_BODY));
    if (!fields) {
      json(res, 400, { error: AGENT_SHAPE });
      return;
    }
    let updated = null;
    await updateAgents((agents) =>
      agents.map((agent) => {
        if (agent.id !== route[1]) return agent;
        updated = { id: agent.id, ...fields };
        return updated;
      }),
    );
    if (updated) json(res, 200, updated);
    else json(res, 404, { error: "No such agent." });
    return;
  }
  if (route && req.method === "DELETE") {
    await updateAgents((agents) => agents.filter((agent) => agent.id !== route[1]));
    json(res, 200, { deleted: route[1] });
    return;
  }
  json(res, 404, { error: "Not found" });
}

const AGENT_SHAPE =
  'Expected an agent like {"name": "Helper", "models": [{"providerId", "modelId"}], "prompts": [{"path": "…"}], "tools": ["…"]}.';

/** Items listed in `ids` first, in that order; the rest keep their relative order after them. */
function inOrder(items, ids) {
  const rank = (item) => {
    const index = ids.indexOf(item.id);
    return index === -1 ? ids.length : index;
  };
  return items.map((item, i) => ({ item, i })).sort((a, b) => rank(a.item) - rank(b.item) || a.i - b.i).map(({ item }) => item);
}

/** The predefined agents (web/builtins.mjs), marked `builtin`, then the user's own. A predefined agent has no model. */
async function listAgents() {
  const builtins = [];
  for (const value of await readBuiltins("agents")) {
    const fields = toAgentFields(value, { stored: true });
    if (fields) builtins.push({ id: value.id, ...fields, builtin: true, folder: value.folder });
  }
  return [...builtins, ...(await readAgents())];
}

/** Whether an id is a predefined item's: "agent", "swarm", or "harness". */
async function isBuiltin(kind, id) {
  const folder = { agent: "agents", swarm: "swarms", harness: "harnesses" }[kind];
  return (await readBuiltins(folder)).some((item) => item.id === id);
}

/** The predefined swarms, marked `builtin`, then the user's own. */
async function listSwarms() {
  const known = await agentIds();
  const builtins = (await readBuiltins("swarms")).flatMap((value) => {
    const fields = normalizeSwarm(value, known);
    return fields ? [{ id: value.id, ...fields, builtin: true, folder: value.folder }] : [];
  });
  return [...builtins, ...(await readSwarms())];
}

/** The predefined harnesses, marked `builtin`, then the user's own. */
async function listHarnesses() {
  const known = await knownForHarnesses();
  const builtins = [];
  for (const value of await readBuiltins("harnesses")) {
    const fields = await readHarness(value, known);
    if (fields) builtins.push({ id: value.id, ...fields, builtin: true, folder: value.folder });
  }
  return [...builtins, ...(await readHarnesses())];
}

async function readAgents() {
  let stored;
  try {
    stored = JSON.parse(await readFile(agentsFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  const agents = [];
  for (const value of Array.isArray(stored?.agents) ? stored.agents : []) {
    const fields = toAgentFields(value, { stored: true });
    if (fields && typeof value.id === "string" && UUID.test(value.id)) agents.push({ id: value.id, ...fields });
  }
  return agents;
}

/** Apply a change to the stored agents, one change at a time, and return the result. */
async function updateAgents(change) {
  let result;
  writing = writing.catch(() => {}).then(async () => {
    result = change(await readAgents());
    await writeState(agentsFile, { agents: result });
  });
  await writing;
  return result;
}

/**
 * Swarms, kept in swarms.json in the order the user arranged them. A swarm is one or more agents and what they
 * may do together (web/public/swarm.js checks and completes its fields). Agents that no longer exist are left out.
 *   GET    /api/swarms           {swarms: [...]}
 *   POST   /api/swarms           add one from {name, agents, switchModel, switchEffort, subagents, messaging}
 *   PUT    /api/swarms/<id>      replace one's fields
 *   DELETE /api/swarms/<id>      remove one
 *   PUT    /api/swarms/order     reorder from {ids: [...]}
 */
async function swarmsApi(req, res, path) {
  if (path === "/api/swarms" && req.method === "GET") {
    json(res, 200, { swarms: await listSwarms() });
    return;
  }
  if (path === "/api/swarms/order" && req.method === "PUT") {
    const ids = (await readJson(req))?.ids;
    if (!Array.isArray(ids)) {
      json(res, 400, { error: "Expected {\"ids\": [...]}." });
      return;
    }
    await updateSwarms((swarms) => inOrder(swarms, ids));
    json(res, 200, { swarms: await listSwarms() });
    return;
  }
  const route = SWARM_ROUTE.exec(path);
  if (route && (await isBuiltin("swarm", route[1]))) {
    json(res, 403, { error: "This swarm comes with LittleWhale and cannot be changed or deleted; duplicate it to change it." });
    return;
  }
  const adds = path === "/api/swarms" && req.method === "POST";
  if (adds || (route && req.method === "PUT")) {
    const fields = normalizeSwarm(await readJson(req), await agentIds());
    if (!fields) {
      json(res, 400, { error: SWARM_SHAPE });
      return;
    }
    let saved = null;
    await updateSwarms((swarms) => {
      if (adds) {
        saved = { id: randomUUID(), ...fields };
        return [...swarms, saved];
      }
      return swarms.map((swarm) => {
        if (swarm.id !== route[1]) return swarm;
        saved = { id: swarm.id, ...fields };
        return saved;
      });
    });
    if (saved) json(res, adds ? 201 : 200, saved);
    else json(res, 404, { error: "No such swarm." });
    return;
  }
  if (route && req.method === "DELETE") {
    await updateSwarms((swarms) => swarms.filter((swarm) => swarm.id !== route[1]));
    json(res, 200, { deleted: route[1] });
    return;
  }
  json(res, 404, { error: "Not found" });
}

const SWARM_SHAPE =
  'Expected a swarm like {"name": "LittleWhale", "agents": [{"agentId", "startOnLaunch", "memory"}], "subagents": {"enabled", "agentIds", "parallel", "serial"}}.';

async function agentIds() {
  return new Set((await listAgents()).map((agent) => agent.id));
}

async function readSwarms() {
  let stored;
  try {
    stored = JSON.parse(await readFile(swarmsFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  const known = await agentIds();
  const swarms = [];
  for (const value of Array.isArray(stored?.swarms) ? stored.swarms : []) {
    const fields = normalizeSwarm(value, known);
    if (fields && typeof value.id === "string" && UUID.test(value.id)) swarms.push({ id: value.id, ...fields });
  }
  return swarms;
}

/** Apply a change to the stored swarms, one change at a time, and return the result. */
async function updateSwarms(change) {
  let result;
  writing = writing.catch(() => {}).then(async () => {
    result = change(await readSwarms());
    await writeState(swarmsFile, { swarms: result });
  });
  await writing;
  return result;
}

/**
 * Harnesses, kept in harnesses.json in the order the user arranged them. A harness runs one or more swarms with a
 * value for every engine option (web/public/harness.js checks its shape; the engine checks its values when it is
 * saved, and an option it leaves out takes LittleWhale's value). Swarms and agents that no longer exist are left
 * out. A harness stored in the old shape is converted when it is read (harness-definition.mjs, convertOldHarness).
 *   GET    /api/harness/options     the option registry the form draws (web/public/harness-options.js)
 *   GET    /api/harnesses           {harnesses: [...]}
 *   POST   /api/harnesses           add one from {name, swarmIds, options, agentOptions}
 *   PUT    /api/harnesses/<id>      replace one's fields
 *   DELETE /api/harnesses/<id>      remove one
 *   PUT    /api/harnesses/order     reorder from {ids: [...]}
 */
async function harnessesApi(req, res, path) {
  if (path === "/api/harnesses" && req.method === "GET") {
    json(res, 200, { harnesses: withSecretNames(await listHarnesses(), await readMcpSecrets()) });
    return;
  }
  if (path === "/api/harnesses/order" && req.method === "PUT") {
    const ids = (await readJson(req))?.ids;
    if (!Array.isArray(ids)) {
      json(res, 400, { error: "Expected {\"ids\": [...]}." });
      return;
    }
    await updateHarnesses((harnesses) => inOrder(harnesses, ids));
    json(res, 200, { harnesses: await listHarnesses() });
    return;
  }
  const route = HARNESS_ROUTE.exec(path);
  if (route && (await isBuiltin("harness", route[1]))) {
    json(res, 403, { error: "This harness comes with LittleWhale and cannot be changed or deleted; duplicate it to change it." });
    return;
  }
  const adds = path === "/api/harnesses" && req.method === "POST";
  if (adds || (route && req.method === "PUT")) {
    const body = await readJson(req, MAX_HARNESS_BODY);
    const fields = isOldHarness(body) ? null : normalizeHarness(body, await knownForHarnesses());
    const given = fields ? givenSecrets(body.mcpServers) : null;
    if (!fields || !given) {
      json(res, 400, { error: HARNESS_SHAPE });
      return;
    }
    const [started, registry] = await Promise.all([startedEngine(), harnessRegistry]);
    if (!started || !registry) {
      json(res, 503, { error: await engineUnavailable() });
      return;
    }
    const problems = [...optionProblems(started, fields), ...(await toolProblems(started, fields))];
    if (problems.length) {
      json(res, 400, { error: `Some options cannot take the values given. ${problems.map((problem) => problem.message).join(" ")}`, problems });
      return;
    }
    fields.options = completeOptions(registry, fields.options);
    fields.agentOptions = completeAgentOptions(registry, fields.agentOptions);
    let saved = null;
    await updateHarnesses((harnesses) => {
      if (adds) {
        saved = { id: randomUUID(), ...fields };
        return [...harnesses, saved];
      }
      return harnesses.map((harness) => {
        if (harness.id !== route[1]) return harness;
        saved = { id: harness.id, ...fields };
        return saved;
      });
    });
    if (saved) {
      const secrets = await updateMcpSecrets(saved.id, (own) => mergeSecrets(own, saved.mcpServers, given));
      [saved] = withSecretNames([saved], { [saved.id]: secrets });
      json(res, adds ? 201 : 200, saved);
    } else json(res, 404, { error: "No such harness." });
    return;
  }
  if (route && req.method === "DELETE") {
    await updateHarnesses((harnesses) => harnesses.filter((harness) => harness.id !== route[1]));
    await updateMcpSecrets(route[1], () => null);
    json(res, 200, { deleted: route[1] });
    return;
  }
  json(res, 404, { error: "Not found" });
}

/** Names of a server's environment variables and headers. */
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const HEADER_NAME = /^[A-Za-z0-9-]{1,128}$/;
const MAX_SECRET = 8192;

/**
 * The secrets a harness's request gives its MCP servers, by server name: `{ env, headers }`, each a value by name, an
 * empty value keeping the saved one; a server given neither keeps all its saved secrets (`null`). Null for the whole
 * when one is malformed.
 */
function givenSecrets(servers = []) {
  const given = {};
  for (const server of Array.isArray(servers) ? servers : []) {
    if (server?.env === undefined && server?.headers === undefined) {
      given[server?.name] = null;
      continue;
    }
    const part = (value, pattern) => {
      if (value === undefined) return {};
      if (!value || typeof value !== "object" || Array.isArray(value)) return null;
      const entries = Object.entries(value);
      return entries.every(([key, item]) => pattern.test(key) && typeof item === "string" && item.length <= MAX_SECRET) ? Object.fromEntries(entries) : null;
    };
    const env = part(server.env, ENV_NAME);
    const headers = part(server.headers, HEADER_NAME);
    if (!env || !headers) return null;
    given[server.name] = { env, headers };
  }
  return given;
}

/** A harness's saved MCP secrets after a save: each kept server's given values, an empty one keeping the saved. */
function mergeSecrets(own = {}, servers, given) {
  const merged = {};
  for (const server of servers) {
    const saved = own?.[server.name] ?? { env: {}, headers: {} };
    const asked = given[server.name];
    if (asked === null || asked === undefined) {
      merged[server.name] = saved;
      continue;
    }
    const take = (values, before) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value || before?.[key] || ""]).filter(([, value]) => value));
    merged[server.name] = { env: take(asked.env, saved.env), headers: take(asked.headers, saved.headers) };
  }
  return merged;
}

/** Each harness with, on each MCP server, the names of its saved secrets: never their values. */
function withSecretNames(harnesses, secrets) {
  return harnesses.map((harness) => ({
    ...harness,
    mcpServers: (harness.mcpServers ?? []).map((server) => {
      const own = secrets[harness.id]?.[server.name];
      return { ...server, secrets: { env: Object.keys(own?.env ?? {}), headers: Object.keys(own?.headers ?? {}) } };
    }),
  }));
}

/** The MCP servers' secrets of every harness, `{ <harness id>: { <server>: { env, headers } } }`, from mcp-secrets.json. */
async function readMcpSecrets() {
  try {
    const stored = JSON.parse(await readFile(mcpSecretsFile, "utf8"));
    return stored?.harnesses && typeof stored.harnesses === "object" ? stored.harnesses : {};
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
    return {};
  }
}

/** Change one harness's MCP secrets (null removes them); readable only by the user, like providers.json. */
async function updateMcpSecrets(harnessId, change) {
  let result;
  await serialize(async () => {
    const all = await readMcpSecrets();
    result = change(all[harnessId] ?? {});
    if (result) all[harnessId] = result;
    else delete all[harnessId];
    await writeState(mcpSecretsFile, { harnesses: all });
  });
  return result ?? {};
}

/**
 * What the engine finds wrong with a harness's models for other jobs and its MCP servers, as `{ path, message }`.
 */
async function toolProblems(started, fields) {
  const services = fields.services ?? {};
  const servers = (fields.mcpServers ?? []).filter((server) => server.enabled);
  if (!Object.keys(services).length && !servers.length) return [];
  const providers = await readProviders();
  const problems = [];
  for (const [id, service] of Object.entries(services)) {
    if (!providers.some((provider) => provider.id === service.providerId)) problems.push({ path: `services.${id}.providerId`, message: `The ${id} model's provider no longer exists; choose another.` });
  }
  const named = providers.filter((provider) => Object.values(services).some((service) => service.providerId === provider.id)).map((provider) => ({ id: provider.id, kind: provider.kind, api: "openai", baseURL: "" }));
  const { problems: found } = started.check({ version: 1, name: "Check", providers: named, agents: [], swarms: [], services, ...(servers.length ? { mcpServers: servers.map(definitionServer) } : {}) });
  return [...problems, ...found.filter((problem) => /^(services|mcpServers)\b/.test(problem.path))];
}

const HARNESS_SHAPE =
  'Expected a harness like {"name": "LittleWhale", "swarmIds": [...], "options": {"<feature id>": {"<option id>": value}}, "agentOptions": {"<agent id>": {"<feature id>": {"<option id>": value}}}}; GET /api/harness/options lists every option with what it takes.';

/** Why the engine is not there, for a person. */
async function engineUnavailable() {
  const reason = await engine.then(() => null, (error) => error?.message ?? String(error));
  return `The engine could not start, so a harness's options cannot be read or checked.${reason ? ` ${reason}` : ""}`;
}

/**
 * A stored harness as the API gives it: converted when it is in the old shape, checked, and with a value for every
 * option the engine has. Null when it is not well formed. Without the engine its values are kept as stored.
 */
async function readHarness(value, known) {
  const [started, registry] = await Promise.all([startedEngine(), harnessRegistry]);
  // A converted value the engine does not take stays at the old preset's.
  const accepts = started ? (featureId, optionId, given) => !optionProblems(started, { options: { [featureId]: { [optionId]: given } }, agentOptions: {} }).length : undefined;
  const fields = normalizeHarness(isOldHarness(value) ? convertOldHarness(value, registry, accepts) : value, known);
  if (!fields || !registry) return fields;
  return { ...fields, options: completeOptions(registry, fields.options), agentOptions: completeAgentOptions(registry, fields.agentOptions) };
}

async function knownForHarnesses() {
  return { swarmIds: new Set((await listSwarms()).map((swarm) => swarm.id)), agentIds: await agentIds() };
}

async function readHarnesses() {
  let stored;
  try {
    stored = JSON.parse(await readFile(harnessesFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  const known = await knownForHarnesses();
  const harnesses = [];
  for (const value of Array.isArray(stored?.harnesses) ? stored.harnesses : []) {
    const fields = await readHarness(value, known);
    if (fields && typeof value.id === "string" && UUID.test(value.id)) harnesses.push({ id: value.id, ...fields });
  }
  return harnesses;
}

/** Apply a change to the stored harnesses, one change at a time, and return the result. */
async function updateHarnesses(change) {
  let result;
  writing = writing.catch(() => {}).then(async () => {
    result = change(await readHarnesses());
    await writeState(harnessesFile, { harnesses: result });
  });
  await writing;
  return result;
}

/**
 * Workflows, kept in workflows.json in the order the user arranged them. A workflow is a canvas of harness and
 * user nodes joined by arrows, one of them its start (web/public/workflow.js checks and completes its fields).
 * Nodes of harnesses that no longer exist are left out, with their arrows.
 *   GET    /api/workflows           {workflows: [...]}
 *   POST   /api/workflows           add one from {name, startId, nodes, edges}
 *   PUT    /api/workflows/<id>      replace one's fields
 *   DELETE /api/workflows/<id>      remove one, with its options and the person's trainings of it: {deleted, trainings
 *                                   (how many went)}; 409 while one of them runs
 *   PUT    /api/workflows/order     reorder from {ids: [...]}
 *   PUT    /api/workflows/<id>/options  keep its options from {model}, {folder}, or both: a model entry as an agent's,
 *                                   the absolute path of a folder there is, or null to forget one; answers the
 *                                   options. A predefined workflow has options too
 * Each listed workflow also says `agentsWithoutModel` (the names of its agents that have no model, each once) and
 * `options` ({model, folder}: the model they run on and the folder Mini Coder's chats work in, each or null), and GET and the order's answer add `trainings` (its trainings,
 * trainings-api.mjs) and `trainedFor` (the keys of the models its trainings in use were made for). A POST may name `optionsFrom`, a workflow whose options the
 * new one takes a copy of, as a duplicate does. Options belong to the user, never to the workflow's definition.
 */
async function workflowsApi(req, res, path) {
  if (path === "/api/workflows" && req.method === "GET") {
    json(res, 200, { workflows: await withTrainings(await listWorkflows()) });
    return;
  }
  const optionsRoute = WORKFLOW_OPTIONS_ROUTE.exec(path);
  if (optionsRoute && req.method === "PUT") {
    const body = await readJson(req);
    if (!body || typeof body !== "object" || Array.isArray(body) || (body.model === undefined && body.folder === undefined)) {
      json(res, 400, { error: OPTIONS_SHAPE });
      return;
    }
    if (!(await listWorkflows()).some((workflow) => workflow.id === optionsRoute[1])) {
      json(res, 404, { error: "No such workflow." });
      return;
    }
    const kept = await keepWorkflowOptions(optionsRoute[1], { model: body.model, folder: body.folder });
    if (kept.error) json(res, 400, { error: kept.error });
    else json(res, 200, kept.options);
    return;
  }
  if (path === "/api/workflows/order" && req.method === "PUT") {
    const ids = (await readJson(req))?.ids;
    if (!Array.isArray(ids)) {
      json(res, 400, { error: "Expected {\"ids\": [...]}." });
      return;
    }
    await updateWorkflows((workflows) => inOrder(workflows, ids));
    json(res, 200, { workflows: await withTrainings(await listWorkflows()) });
    return;
  }
  const route = WORKFLOW_ROUTE.exec(path);
  if (route && (req.method === "PUT" || req.method === "DELETE") && (await readBuiltins("workflows")).some((item) => item.id === route[1])) {
    json(res, 403, { error: "This workflow comes with LittleWhale and cannot be changed; duplicate it to make one of your own." });
    return;
  }
  const adds = path === "/api/workflows" && req.method === "POST";
  if (adds || (route && req.method === "PUT")) {
    const body = await readJson(req, MAX_WORKFLOW_BODY);
    const fields = normalizeWorkflow(body, await knownForWorkflows());
    if (!fields) {
      json(res, 400, { error: WORKFLOW_SHAPE });
      return;
    }
    let saved = null;
    await updateWorkflows((workflows) => {
      if (adds) {
        saved = { id: randomUUID(), ...fields };
        return [...workflows, saved];
      }
      return workflows.map((workflow) => {
        if (workflow.id !== route[1]) return workflow;
        saved = { id: workflow.id, ...fields };
        return saved;
      });
    });
    // A duplicate takes a copy of its original's options, when it names a workflow that has some.
    if (saved && adds && typeof body.optionsFrom === "string" && UUID.test(body.optionsFrom)) {
      await updateWorkflowOptions((all) => {
        if (Object.hasOwn(all, body.optionsFrom)) all[saved.id] = structuredClone(all[body.optionsFrom]);
      });
    }
    if (saved) json(res, adds ? 201 : 200, saved);
    else json(res, 404, { error: "No such workflow." });
    return;
  }
  if (route && req.method === "DELETE") {
    // Its trainings go with it, none while one of them runs (training-store.mjs).
    let trainings;
    try {
      trainings = await deleteTrainingsOf(home, route[1]);
    } catch (error) {
      if (!Number.isInteger(error?.status)) throw error;
      json(res, error.status, { error: error.message });
      return;
    }
    await updateWorkflows((workflows) => workflows.filter((workflow) => workflow.id !== route[1]));
    await pruneWorkflowOptions();
    json(res, 200, { deleted: route[1], trainings });
    return;
  }
  json(res, 404, { error: "Not found" });
}

const WORKFLOW_SHAPE =
  'Expected a workflow like {"name": "Review", "startId": "n2", "nodes": [{"id": "n1", "kind": "harness", "harnessId": "...", "label": "Coders", "x": 40, "y": 60}, {"id": "n2", "kind": "user", "label": "User", "x": 300, "y": 60}], "edges": [{"from": "n2", "to": "n1"}]}; see web/public/workflow.js.';

async function knownForWorkflows() {
  return { harnessIds: new Set((await listHarnesses()).map((harness) => harness.id)) };
}

/**
 * The predefined workflows, marked `builtin`, then the user's own, each with the names of its agents without a model
 * (`agentsWithoutModel`) and its options (`options`: {model, folder}).
 */
async function listWorkflows() {
  const [harnesses, swarms, agents, options] = await Promise.all([listHarnesses(), listSwarms(), listAgents(), readWorkflowOptions()]);
  const known = { harnessIds: new Set(harnesses.map((harness) => harness.id)) };
  const builtins = (await readBuiltins("workflows")).flatMap((value) => {
    const fields = normalizeWorkflow(value, known);
    return fields ? [{ id: value.id, ...fields, builtin: true, folder: value.folder }] : [];
  });
  return [...builtins, ...(await readWorkflows(known))].map((workflow) => {
    const needs = workflowModelNeeds(workflow, harnesses, swarms, agents);
    return { ...workflow, agentsWithoutModel: needs.agents, needsModel: needs.needed, options: listedOptions(options[workflow.id]) };
  });
}

/**
 * The workflows as GET /api/workflows gives them: each with its trainings (trainings-api.mjs `trainingEntries`,
 * newest first, the predefined last) and `trainedFor`, the keys of the models its trainings in use were made for.
 */
async function withTrainings(workflows) {
  const [harnesses, swarms, agents] = await Promise.all([listHarnesses(), listSwarms(), listAgents()]);
  const entries = await trainingEntries(home, { workflows, harnesses, swarms, agents, prompts: await promptTexts(agents) });
  return workflows.map((workflow) => ({ ...workflow, trainings: entries.filter((entry) => entry.workflowId === workflow.id), trainedFor: trainedFor(entries, workflow.id) }));
}

/**
 * What a workflow asks of its model (harness-definition.mjs, `workflowModelUse`): the names of the agents of its
 * harness nodes that run on it, each once, in the order their swarms list them (`agents`), and whether a harness of
 * it cannot start without it, because no agent that starts on launch has a model of its own (`needed`).
 */
function workflowModelNeeds(workflow, harnesses, swarms, agents) {
  const names = [];
  let needed = false;
  for (const node of workflow.nodes.filter((item) => item.kind === "harness")) {
    const harness = harnesses.find((item) => item.id === node.harnessId);
    if (!harness) continue;
    const use = workflowModelUse(harness, swarms, agents);
    needed ||= use.needed;
    for (const agent of use.agents) if (!names.includes(agent.name)) names.push(agent.name);
  }
  return { agents: names, needed };
}

const MODEL_SHAPE =
  'Expected {"model": {"providerId", "modelId", "name", "vendor", "providerName", "effort"}}, a model as an agent keeps one, or {"model": null} to forget it.';
const FOLDER_SHAPE = 'Expected {"folder": "/absolute/path"}, a folder there is, or {"folder": null} to forget it.';
const OPTIONS_SHAPE = `${MODEL_SHAPE} ${FOLDER_SHAPE}`;

/** A model entry checked as an agent's is (`toAgentFields`); null when it is not well formed. */
function toModelEntry(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return toAgentFields({ models: [value] })?.models[0] ?? null;
}

/**
 * Every workflow's options, by workflow id, from workflow-options.json: `{model, folder}`, the model its agents without
 * one run on and the folder Mini Coder's chats work in, each only when one is kept. Options belong to the user, not to the workflow, so predefined workflows have them too.
 * @returns {Promise<Record<string, { model?: object, folder?: string }>>}
 */
async function readWorkflowOptions() {
  let stored;
  try {
    stored = JSON.parse(await readFile(workflowOptionsFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  const options = {};
  for (const [id, value] of Object.entries(stored?.workflows && typeof stored.workflows === "object" ? stored.workflows : {})) {
    const model = toModelEntry(value?.model);
    const folder = toFolder(value?.folder);
    if (UUID.test(id) && (model || folder)) options[id] = { ...(model ? { model } : {}), ...(folder ? { folder } : {}) };
  }
  return options;
}

/** Change the workflows' options, one change at a time; `change` edits them in place and returns the result. */
async function updateWorkflowOptions(change) {
  let result;
  await serialize(async () => {
    const all = await readWorkflowOptions();
    result = change(all);
    await writeState(workflowOptionsFile, { workflows: all });
  });
  return result;
}

/** A workflow's kept options as its listing and their change answer them. */
function listedOptions(kept) {
  return { model: kept?.model ?? null, folder: kept?.folder ?? null };
}

/**
 * Keep the options `given` for a workflow: `model`, the model of its agents without one, and `folder`, the folder Mini
 * Coder's chats work in; null forgets one, and one left out stays as it is. Resolves with `{options}`, or `{error}`,
 * keeping nothing, when the model is not well formed or the folder is not one there is.
 */
async function keepWorkflowOptions(workflowId, given) {
  const change = {};
  if (given.model !== undefined) {
    change.model = given.model === null ? null : toModelEntry(given.model);
    if (given.model !== null && !change.model) return { error: MODEL_SHAPE };
  }
  if (given.folder !== undefined) {
    change.folder = given.folder === null ? null : toFolder(given.folder);
    if (given.folder !== null && !change.folder) return { error: FOLDER_SHAPE };
    if (change.folder && !(await stat(change.folder).then((info) => info.isDirectory(), () => false))) return { error: `${change.folder} is not a folder that can be read.` };
  }
  const options = await updateWorkflowOptions((all) => {
    const kept = Object.fromEntries(Object.entries({ ...all[workflowId], ...change }).filter(([, value]) => value !== null));
    if (Object.keys(kept).length) all[workflowId] = kept;
    else delete all[workflowId];
    return listedOptions(kept);
  });
  return { options };
}

/** Keep `model` as a workflow's Model option, or forget it with null, as a launch and the Workflow Wizard's dialog do. */
function keepWorkflowModel(workflowId, model) {
  return keepWorkflowOptions(workflowId, { model });
}

/**
 * Forget the options of workflows that no longer exist, but while a run of one is in progress: a run goes on after
 * its workflow is deleted, and its harnesses' next conversations still run on the workflow's model.
 */
async function pruneWorkflowOptions() {
  const [workflows, runs] = await Promise.all([listWorkflows(), handleRuns.readRuns()]);
  const kept = new Set([...workflows.map((workflow) => workflow.id), ...runs.filter(isActive).map((run) => run.workflowId)]);
  const stale = Object.keys(await readWorkflowOptions()).filter((id) => !kept.has(id));
  if (stale.length) await updateWorkflowOptions((all) => stale.forEach((id) => delete all[id]));
}

/**
 * Take over the model an earlier version kept for the Workflow Wizard in wizard.json: it becomes the wizard's
 * workflow's option when that has none, and the file is removed.
 */
async function takeOverChosenModels() {
  const file = join(home, "wizard.json");
  let stored;
  try {
    stored = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return;
    if (!(error instanceof SyntaxError)) throw error;
  }
  const model = toModelEntry(stored?.model);
  if (model && !(await readWorkflowOptions())[WIZARD.workflowId]) await keepWorkflowModel(WIZARD.workflowId, model);
  await rm(file, { force: true });
}

/** The user's own workflows, as stored; `known` gives the harnesses that exist, when the caller has them. */
async function readWorkflows(known) {
  let stored;
  try {
    stored = JSON.parse(await readFile(workflowsFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  known ??= await knownForWorkflows();
  const workflows = [];
  for (const value of Array.isArray(stored?.workflows) ? stored.workflows : []) {
    const fields = normalizeWorkflow(value, known);
    if (fields && typeof value.id === "string" && UUID.test(value.id)) workflows.push({ id: value.id, ...fields });
  }
  return workflows;
}

/** Apply a change to the stored workflows, one change at a time, and return the result. */
async function updateWorkflows(change) {
  let result;
  writing = writing.catch(() => {}).then(async () => {
    result = change(await readWorkflows());
    await writeState(workflowsFile, { workflows: result });
  });
  await writing;
  return result;
}

function json(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
}
