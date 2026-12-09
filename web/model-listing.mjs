// Asks inference providers whether they are connected and which models they serve, and describes each model in
// one shape whatever the provider's listing looks like. Used by server.mjs.
import { CUSTOM, catalogEntry } from "./public/provider-catalog.js";

const TIMEOUT = 5000;

/**
 * @typedef {object} Model
 * @property {string} id          the id a request names, as this provider spells it
 * @property {string} name        the display name, without a "Vendor: " prefix
 * @property {string} vendor      who made the model, such as OpenAI or Meta; "Other" when unknown
 * @property {number | null} contextWindow   input tokens the model accepts
 * @property {number | null} maxOutput       output tokens it can produce
 * @property {string[] | null} input         input modalities, such as text and image
 * @property {{ input: number, output: number } | null} price   US dollars per million tokens
 * @property {string | null} created         release date, YYYY-MM-DD
 * @property {string | null} description
 * @property {object | null} reasoning   OpenRouter's description of the model's reasoning, for its effort levels
 * @property {boolean | null} tools      whether the model calls tools, when the listing says; null when it does not
 */

/**
 * Whether a provider is connected, and the models it lists.
 * `online` is true when a request that needs its key succeeds, false when it fails or the provider has no key,
 * and null when LittleWhale has no way to check this provider yet (`api: "none"`). A custom provider may have no
 * key, for a local server; it is connected when its model listing succeeds.
 * `models` is null when the provider is offline or its listing cannot be read.
 * `reason` says why a provider is offline: "unchecked", "no-key", "no-url", "key-rejected" (HTTP 401 or 403),
 * "unreachable" (no answer, or no answer in time), or "http-<status>".
 * @returns {Promise<{ online: boolean | null, models: Model[] | null, reason?: string }>}
 */
export async function checkProvider(provider) {
  const entry = catalogEntry(provider.kind);
  const api = provider.kind === CUSTOM ? provider.api : entry.api;
  const offline = (reason) => ({ online: false, models: null, reason });
  if (api === "none") return { online: null, models: null, reason: "unchecked" };
  const key = provider.apiKey || (entry?.keyEnv && process.env[entry.keyEnv]) || "";
  if (entry && !key) return offline("no-key");
  const base = (provider.baseURL || entry?.baseURL || "").replace(/\/+$/, "");
  const listing = base ? modelListing(api, base, key) : null;
  try {
    if (entry?.statusURL) {
      // The key is checked apart from the listing, which is public or needs more than the key.
      const check = await fetch(entry.statusURL, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(TIMEOUT) });
      await check.body?.cancel();
      if (!check.ok) return offline(failure(check.status));
      return { online: true, models: listing ? (await readListing(api, listing).catch(() => null))?.models ?? null : null };
    }
    if (!listing) return offline("no-url");
    const answer = await readListing(api, listing);
    return answer.models ? { online: true, models: answer.models } : offline(failure(answer.status));
  } catch {
    return offline("unreachable");
  }
}

function failure(status) {
  return status === 401 || status === 403 ? "key-rejected" : `http-${status}`;
}

/** The request that lists a provider's models, with its protocol's key header. */
function modelListing(api, base, key) {
  const headers = {};
  let url = `${base}/models`;
  if (api === "anthropic") {
    url = `${base.replace(/\/v1$/, "")}/v1/models?limit=1000`;
    headers["anthropic-version"] = "2023-06-01";
    if (key) headers["x-api-key"] = key;
  } else if (api === "google") {
    url = `${base}/models?pageSize=1000`;
    if (key) headers["x-goog-api-key"] = key;
  } else if (api === "azure") {
    url = `${base.replace(/\/openai(\/.*)?$/, "")}/openai/models?api-version=2024-10-21`;
    headers["api-key"] = key;
  } else if (key) {
    headers.authorization = `Bearer ${key}`;
  }
  return { url, headers };
}

/**
 * Fetch and normalize a listing: {models}, or {status} when the provider answers with an error. A reply that is
 * not a listing reads as no models. A request that gets no answer throws.
 */
async function readListing(api, listing) {
  const response = await fetch(listing.url, { headers: listing.headers, signal: AbortSignal.timeout(TIMEOUT) });
  if (!response.ok) {
    await response.body?.cancel();
    return { models: null, status: response.status };
  }
  return { models: entries(api, await response.json().catch(() => null)).map(([id, raw]) => normalize(id, raw)) };
}

/** The [id, entry] pairs of a listing: a `data` array, a `models` array or map, or Gemini's models that generate content. */
function entries(api, body) {
  if (api === "google" && Array.isArray(body?.models)) {
    return body.models
      .filter((model) => !model.supportedGenerationMethods || model.supportedGenerationMethods.includes("generateContent"))
      .map((model) => [String(model.name ?? "").replace(/^models\//, ""), model]);
  }
  const list = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : null;
  if (list) return list.filter((model) => model && (model.id || model.name)).map((model) => [String(model.id ?? model.name), model]);
  if (body?.models && typeof body.models === "object") {
    return Object.entries(body.models).filter(([, model]) => model && typeof model === "object");
  }
  return [];
}

/** @returns {Model} */
function normalize(id, raw) {
  const name = String(raw.display_name ?? raw.displayName ?? (raw.name && raw.name !== id ? raw.name : id)).replace(/^[^:/]{2,30}:\s+/, "");
  return {
    id,
    name,
    vendor: vendorOf(id, name, raw.owned_by),
    contextWindow: count(raw.context_length, raw.context_window, raw.max_input_tokens, raw.inputTokenLimit, raw.max_model_len, raw.meta?.n_ctx, raw.top_provider?.context_length),
    maxOutput: count(raw.top_provider?.max_completion_tokens, raw.max_output_tokens, raw.max_completion_tokens, raw.outputTokenLimit, raw.max_tokens),
    input: modalities(raw.architecture?.input_modalities ?? raw.input_modalities ?? raw.modalities?.input),
    price: price(raw.pricing),
    created: date(raw.created ?? raw.created_at),
    description: typeof raw.description === "string" ? raw.description.slice(0, 600) : null,
    reasoning: raw.reasoning && typeof raw.reasoning === "object" && !Array.isArray(raw.reasoning) ? raw.reasoning : null,
    tools: toolSupport(raw),
  };
}

/**
 * Whether a listing says the model calls tools: OpenRouter's `supported_parameters`, or a `capabilities` list or
 * map (LM Studio, Ollama, and others). Null when the listing does not say.
 */
function toolSupport(raw) {
  if (Array.isArray(raw.supported_parameters)) return raw.supported_parameters.includes("tools");
  const capabilities = raw.capabilities;
  if (Array.isArray(capabilities)) return capabilities.some((item) => TOOL_CAPABILITIES.has(String(item).toLowerCase())) || null;
  if (capabilities && typeof capabilities === "object") {
    for (const name of TOOL_CAPABILITIES) if (typeof capabilities[name] === "boolean") return capabilities[name];
  }
  return null;
}
const TOOL_CAPABILITIES = new Set(["tools", "tool_use", "tool_calling", "function_calling"]);

/** A provider's protocol, base URL, and key, as its model listing uses them; null base when it has none. */
function endpointOf(provider) {
  const entry = catalogEntry(provider.kind);
  return {
    api: provider.kind === CUSTOM ? provider.api : entry?.api,
    base: (provider.baseURL || entry?.baseURL || "").replace(/\/+$/, ""),
    key: provider.apiKey || (entry?.keyEnv && process.env[entry.keyEnv]) || "",
  };
}

const PROBE_TIMEOUT = 30000;
const PROBE_TOOL = { name: "ping", description: "Answers ping. Call it when asked to.", properties: { reply: { type: "string", description: "Any word." } } };

/**
 * Ask a provider whether one of its models calls tools, with the smallest request that offers it a tool. A
 * server like Ollama that describes a model (`/api/show`) answers without a request to the model; it also tells
 * the context window. `tools` is true when the request with a tool is accepted, false when it is refused for the
 * tool, and null when the answer says neither; `reason` says why.
 * @returns {Promise<{ tools: boolean | null, contextWindow: number | null, reason: string | null }>}
 */
export async function probeModel(provider, modelId) {
  const { api, base, key } = endpointOf(provider);
  if (!base) return { tools: null, contextWindow: null, reason: "The provider has no base URL." };
  const shown = api === "openai" ? await ollamaShow(base, modelId) : null;
  if (shown && shown.tools !== null) return { ...shown, reason: null };
  const request = probeRequest(api, base, key, modelId);
  if (!request) return { tools: null, contextWindow: shown?.contextWindow ?? null, reason: "LittleWhale cannot ask this kind of provider yet." };
  try {
    const response = await fetch(request.url, { method: "POST", headers: { "content-type": "application/json", ...request.headers }, body: JSON.stringify(request.body), signal: AbortSignal.timeout(PROBE_TIMEOUT) });
    const text = await response.text().catch(() => "");
    const contextWindow = shown?.contextWindow ?? null;
    if (response.ok) return { tools: true, contextWindow, reason: null };
    const detail = text.replace(/\s+/g, " ").slice(0, 300);
    if ([400, 404, 422, 501].includes(response.status) && /tool|function/i.test(text)) return { tools: false, contextWindow, reason: `The provider refused a request with a tool: ${detail}` };
    return { tools: null, contextWindow, reason: `The provider answered HTTP ${response.status}${detail ? `: ${detail}` : ""}` };
  } catch (error) {
    return { tools: null, contextWindow: shown?.contextWindow ?? null, reason: `The provider did not answer: ${error?.message ?? error}` };
  }
}

function probeRequest(api, base, key, modelId) {
  const ask = "Call the ping tool.";
  const schema = { type: "object", properties: PROBE_TOOL.properties };
  if (api === "openai") {
    return {
      url: `${base}/chat/completions`,
      headers: key ? { authorization: `Bearer ${key}` } : {},
      body: { model: modelId, messages: [{ role: "user", content: ask }], tools: [{ type: "function", function: { name: PROBE_TOOL.name, description: PROBE_TOOL.description, parameters: schema } }], max_tokens: 64 },
    };
  }
  if (api === "anthropic") {
    return {
      url: `${base.replace(/\/v1$/, "")}/v1/messages`,
      headers: { "anthropic-version": "2023-06-01", ...(key ? { "x-api-key": key } : {}) },
      body: { model: modelId, max_tokens: 64, messages: [{ role: "user", content: ask }], tools: [{ name: PROBE_TOOL.name, description: PROBE_TOOL.description, input_schema: schema }] },
    };
  }
  if (api === "google") {
    return {
      url: `${base}/models/${encodeURIComponent(modelId)}:generateContent`,
      headers: key ? { "x-goog-api-key": key } : {},
      body: {
        contents: [{ role: "user", parts: [{ text: ask }] }],
        tools: [{ functionDeclarations: [{ name: PROBE_TOOL.name, description: PROBE_TOOL.description, parameters: { type: "OBJECT", properties: { reply: { type: "STRING" } } } }] }],
        generationConfig: { maxOutputTokens: 64 },
      },
    };
  }
  return null;
}

/** What an Ollama server tells of a model: whether it calls tools and its context window; null elsewhere. */
async function ollamaShow(base, modelId) {
  try {
    const response = await fetch(`${base.replace(/\/v1$/, "")}/api/show`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: modelId }), signal: AbortSignal.timeout(5000) });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const body = await response.json();
    const contextKey = Object.keys(body?.model_info ?? {}).find((key) => key.endsWith(".context_length"));
    return {
      tools: Array.isArray(body?.capabilities) ? body.capabilities.includes("tools") : null,
      contextWindow: contextKey ? count(body.model_info[contextKey]) : null,
    };
  } catch {
    return null;
  }
}

function count(...values) {
  const value = values.map(Number).find((n) => Number.isFinite(n) && n > 0);
  return value === undefined ? null : Math.round(value);
}

function modalities(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : null;
}

/** OpenRouter and Vercel price per token, in strings; this is per million tokens. */
function price(pricing) {
  const input = Number(pricing?.prompt ?? pricing?.input);
  const output = Number(pricing?.completion ?? pricing?.output);
  if (!Number.isFinite(input) || !Number.isFinite(output) || input < 0 || output < 0) return null;
  return { input: round(input * 1e6), output: round(output * 1e6) };
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}

function date(value) {
  const time = typeof value === "number" ? value * 1000 : Date.parse(value);
  return Number.isFinite(time) && time > 0 ? new Date(time).toISOString().slice(0, 10) : null;
}

// Who made a model, from an organization prefix ("meta-llama/…"), else its name, else the listing's `owned_by`.
const ORGANIZATIONS = {
  openai: "OpenAI",
  anthropic: "Anthropic",
  google: "Google",
  "meta-llama": "Meta",
  meta: "Meta",
  mistralai: "Mistral AI",
  deepseek: "DeepSeek",
  "deepseek-ai": "DeepSeek",
  qwen: "Qwen",
  moonshotai: "Moonshot AI",
  "z-ai": "Z.ai",
  zai: "Z.ai",
  "zai-org": "Z.ai",
  thudm: "Z.ai",
  "x-ai": "xAI",
  xai: "xAI",
  minimax: "MiniMax",
  minimaxai: "MiniMax",
  nvidia: "NVIDIA",
  microsoft: "Microsoft",
  cohere: "Cohere",
  coherelabs: "Cohere",
  xiaomi: "Xiaomi",
  xiaomimimo: "Xiaomi",
  baidu: "Baidu",
  tencent: "Tencent",
  bytedance: "ByteDance",
  "bytedance-seed": "ByteDance",
  "ibm-granite": "IBM",
  ai21: "AI21",
  perplexity: "Perplexity",
  amazon: "Amazon",
  inclusionai: "Ant Group",
  nousresearch: "Nous Research",
  "allenai": "Ai2",
};
const NAME_PATTERNS = [
  [/^(gpt|o\d|chatgpt|text-embedding|dall-e|whisper|tts-|davinci|babbage|codex|omni-moderation|computer-use)/, "OpenAI"],
  [/^claude/, "Anthropic"],
  [/^(gemini|gemma|learnlm|imagen|veo)/, "Google"],
  [/^(llama|meta-llama)/, "Meta"],
  [/^(mistral|mixtral|codestral|ministral|pixtral|magistral|devstral|voxtral|open-mistral)/, "Mistral AI"],
  [/^deepseek/, "DeepSeek"],
  [/^(qwen|qwq|qvq)/, "Qwen"],
  [/^(kimi|moonshot)/, "Moonshot AI"],
  [/^(glm|chatglm)/, "Z.ai"],
  [/^grok/, "xAI"],
  [/^(minimax|abab)/, "MiniMax"],
  [/^(nemotron|nvidia)/, "NVIDIA"],
  [/^phi-/, "Microsoft"],
  [/^(command|aya|c4ai)/, "Cohere"],
  [/^mimo/, "Xiaomi"],
  [/^ernie/, "Baidu"],
  [/^hunyuan/, "Tencent"],
  [/^(doubao|seed-)/, "ByteDance"],
  [/^granite/, "IBM"],
  [/^jamba/, "AI21"],
  [/^sonar/, "Perplexity"],
  [/^(ling|ring)-/, "Ant Group"],
];

function vendorOf(id, name, ownedBy) {
  const path = id.replace(/^accounts\/[^/]+\/models\//, "").toLowerCase();
  const slash = path.indexOf("/");
  const organization = slash > 0 ? path.slice(0, slash) : null;
  if (organization && ORGANIZATIONS[organization]) return ORGANIZATIONS[organization];
  const base = path.slice(slash + 1);
  for (const [pattern, vendor] of NAME_PATTERNS) if (pattern.test(base) || pattern.test(name.toLowerCase())) return vendor;
  const owner = typeof ownedBy === "string" ? ownedBy.toLowerCase().replace(/[^a-z0-9-]/g, "") : "";
  if (ORGANIZATIONS[owner]) return ORGANIZATIONS[owner];
  if (organization) return organization.replace(/(^|-)([a-z])/g, (_, dash, letter) => `${dash ? " " : ""}${letter.toUpperCase()}`);
  return "Other";
}
