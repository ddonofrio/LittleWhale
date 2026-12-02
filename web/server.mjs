// Server for the LittleWhale Web interface: serves web/public at /, keeps the desktop
// layout (icon positions) on disk behind /api/desktop, the inference providers behind /api/providers, and the
// models those providers serve behind /api/models, and the prompt and tool libraries behind /api/prompts and /api/tools.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { checkProvider } from "./model-listing.mjs";
import { listPrompts, readPrompt } from "./prompt-library.mjs";
import { listTools, readTool } from "./tool-library.mjs";
import { SAMPLING_FIELDS, unslothSamplingForIds } from "./unsloth-sampling.mjs";
import { CUSTOM, CUSTOM_APIS, catalogEntry } from "./public/provider-catalog.js";

const root = fileURLToPath(new URL("./public/", import.meta.url));
const port = Number(process.env.PORT ?? 5173);
const host = process.env.HOST ?? "127.0.0.1";
const home = process.env.LITTLEWHALE_HOME ?? join(homedir(), ".littlewhale");
const stateFile = join(home, "desktop.json");
const providersFile = join(home, "providers.json");
const modelSettingsFile = join(home, "model-settings.json");
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};
const ICON_ROUTE = /^\/api\/desktop\/icons\/([a-z0-9-]{1,64})$/;
const PROVIDER_ROUTE = /^\/api\/providers\/([a-f0-9-]{36})$/;
const MAX_BODY = 16 * 1024;

let writing = Promise.resolve(); // serializes updates of the state files

createServer(async (req, res) => {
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
}).listen(port, host, () => {
  console.log(`LittleWhale Web: http://${host}:${port}`);
});

/**
 * GET /api/desktop returns the layout; PUT /api/desktop/icons/<id> stores one icon's {x, y};
 * DELETE /api/desktop/icons forgets every icon position, so icons go back to their starting places.
 */
async function api(req, res, path) {
  if (path === "/api/prompts" && req.method === "GET") {
    await libraryApi(req, res, listPrompts, readPrompt);
    return;
  }
  if (path === "/api/tools" && req.method === "GET") {
    await libraryApi(req, res, listTools, readTool);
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
  if (path.startsWith("/api/providers")) {
    await providersApi(req, res, path);
    return;
  }
  if (path === "/api/desktop" && req.method === "GET") {
    json(res, 200, await readDesktop());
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

/** Read a JSON request body; anything else, or a body over MAX_BODY, reads as null. */
async function readJson(req) {
  if (!req.headers["content-type"]?.startsWith("application/json")) return null;
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) return null;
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
  return { icons };
}

async function writeDesktop(desktop) {
  await writeState(stateFile, desktop);
}

/** Replace a state file atomically; it may hold API keys, so only the user can read it. */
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
    const providers = await updateProviders((providers) => {
      const rank = (provider) => {
        const index = ids.indexOf(provider.id);
        return index === -1 ? ids.length : index;
      };
      return providers.map((provider, i) => ({ provider, i })).sort((a, b) => rank(a.provider) - rank(b.provider) || a.i - b.i).map(({ provider }) => provider);
    });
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
 * providers: [{id, name, modelId, price}]}]}], online: <providers online>, providers: <providers saved>}.
 */
async function listModels() {
  const providers = await readProviders();
  const answers = await Promise.all(providers.map(checkProvider));
  const merged = new Map();
  providers.forEach((provider, i) => {
    for (const model of answers[i].models ?? []) {
      const key = `${model.vendor}\n${model.id.replace(/^accounts\/[^/]+\/models\//, "").replace(/^[^/]+\//, "").toLowerCase()}`;
      const serving = { id: provider.id, name: provider.name, modelId: model.id, price: model.price };
      const known = merged.get(key);
      if (!known) {
        const { id, ...fields } = model;
        merged.set(key, { key, ...fields, providers: [serving] });
        continue;
      }
      known.providers.push(serving);
      // Each provider describes the model partly; keep whatever any of them knows.
      for (const field of ["contextWindow", "maxOutput", "input", "price", "created", "description"]) known[field] ??= model[field];
      if (known.name === known.providers[0].modelId && model.name !== model.id) known.name = model.name;
    }
  });
  const settings = await readModelSettings();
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
 * A model's sampling settings: Unsloth Studio's recommendation, and what the user saved over it.
 *   GET /api/models/settings?key=<model key>&id=<model id>&id=…  {fields, defaults, source, saved}
 *       `id` repeats once per id the model goes by; the recommendation follows the best match among them.
 *   PUT /api/models/settings  {key, values}  saves `values` over the recommendation; empty values forget them
 * Model keys are the `key` of GET /api/models. Saved settings live in model-settings.json.
 */
async function modelSettingsApi(req, res) {
  const url = new URL(req.url ?? "/", "http://x");
  if (req.method === "GET") {
    const key = url.searchParams.get("key") ?? "";
    const ids = url.searchParams.getAll("id").filter(Boolean).slice(0, 20);
    const { values, source } = unslothSamplingForIds(ids);
    const saved = (await readModelSettings())[key] ?? null;
    json(res, 200, { fields: SAMPLING_FIELDS, defaults: values, source, saved });
    return;
  }
  if (req.method === "PUT") {
    const body = await readJson(req);
    const values = toSamplingValues(body?.values);
    if (typeof body?.key !== "string" || !body.key || body.key.length > 400 || !values) {
      json(res, 400, { error: "Expected {\"key\": \"<model key>\", \"values\": {\"temperature\": 0.7}}." });
      return;
    }
    writing = writing.catch(() => {}).then(async () => {
      const settings = await readModelSettings();
      if (Object.keys(values).length) settings[body.key] = values;
      else delete settings[body.key];
      await writeState(modelSettingsFile, { models: settings });
    });
    await writing;
    json(res, 200, { key: body.key, saved: Object.keys(values).length ? values : null });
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

async function readModelSettings() {
  try {
    const stored = JSON.parse(await readFile(modelSettingsFile, "utf8"));
    const settings = {};
    for (const [key, value] of Object.entries(stored?.models ?? {})) {
      const values = toSamplingValues(value);
      if (values && Object.keys(values).length) settings[key] = values;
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
 */
async function libraryApi(req, res, list, read) {
  const query = new URL(req.url ?? "/", "http://x").searchParams;
  const answer = query.has("file") ? await read(query.get("file")) : await list(query.get("path") ?? "");
  if (answer) json(res, 200, answer);
  else json(res, 404, { error: "Not found in the library." });
}

function json(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
}
