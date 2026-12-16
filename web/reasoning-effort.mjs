// Which reasoning-effort levels a model supports, ported from Unsloth Studio's Chat (studio/frontend,
// chat-runtime-store and external-providers, Unsloth 2026.12.4, AGPL-3.0). Unsloth decides by provider: fixed
// tables for Anthropic, OpenAI, Gemini, Mistral, Kimi, and MiniMax models; OpenRouter's own listing; and, for the
// rest, a models.dev snapshot that Unsloth bundles, kept here in data/unsloth-models-dev-reasoning.json (reasoning
// fields only). What the user declares of a model in the Models window (model-settings.json) replaces all of it.
// Used by server.mjs for GET /api/models, by harness-definition.mjs for the definition, and by Agent training.
// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import { modelKey } from "./public/model-key.js";
import { CUSTOM } from "./public/provider-catalog.js";
import { SCALE } from "./public/reasoning-effort.js";

const SNAPSHOT = JSON.parse(readFileSync(new URL("./data/unsloth-models-dev-reasoning.json", import.meta.url), "utf8"));

/** LittleWhale's provider kinds as Unsloth's provider types; kinds not listed take no effort. */
const PROVIDER_TYPES = {
  anthropic: "anthropic",
  openai: "openai",
  "openai-codex": "openai_codex",
  azure: "azure",
  google: "gemini",
  "google-vertex": "vertex",
  "amazon-bedrock": "bedrock",
  mistral: "mistral",
  moonshotai: "kimi",
  "moonshotai-cn": "kimi",
  "kimi-coding": "kimi",
  minimax: "minimax",
  "minimax-cn": "minimax",
  deepseek: "deepseek",
  openrouter: "openrouter",
  huggingface: "huggingface",
  xai: "xai",
  "vercel-ai-gateway": "vercel",
  "qwen-token-plan": "qwen",
  "qwen-token-plan-cn": "qwen",
  "qwen-token-plan-individual": "qwen",
};

const sortEfforts = (values) => SCALE.filter((level) => Array.isArray(values) && values.includes(level));

const BASE = { supportsReasoning: false, style: "enable_thinking", alwaysOn: false, supportsOff: false, levels: ["low", "medium", "high"], defaultEffort: null };
const thinking = (fields = {}) => ({ ...BASE, ...fields, style: "enable_thinking" });
const effort = (supportsOff, levels, defaultEffort = null) => ({ ...BASE, supportsReasoning: true, style: "reasoning_effort", supportsOff, levels, defaultEffort });

/** A model id matches a prefix exactly, before a dash, or before a date when the prefix ends in a year. */
function matchesPrefix(id, prefixes) {
  return prefixes.some((prefix) => {
    if (id === prefix) return true;
    if (!id.startsWith(prefix)) return false;
    const rest = id.slice(prefix.length);
    return rest.startsWith("-") || ((/\d+$/.exec(prefix)?.[0] ?? "").length >= 4 && /^\d/.test(rest));
  });
}

const ANTHROPIC = [
  { prefixes: ["claude-fable-5", "claude-mythos-5", "claude-opus-5-5"], off: false, levels: ["low", "medium", "high", "xhigh", "max"] },
  { prefixes: ["claude-opus-5", "claude-sonnet-5", "claude-opus-4-8", "claude-opus-4-7"], off: true, levels: ["none", "low", "medium", "high", "xhigh", "max"] },
  { prefixes: ["claude-opus-4-6", "claude-sonnet-4-6"], off: true, levels: ["none", "low", "medium", "high", "max"] },
  { prefixes: ["claude-opus-4-5", "claude-sonnet-4-5", "claude-haiku-4-5"], off: true, levels: ["none", "low", "medium", "high"] },
  { prefixes: ["claude-opus-4-1", "claude-opus-4-0", "claude-opus-4-2025", "claude-sonnet-4-0", "claude-sonnet-4-2025", "claude-3-7-sonnet"], off: true, levels: ["none", "low", "medium", "high"] },
];

const OPENAI = [
  { prefixes: ["gpt-6-astra"], off: false, levels: ["low", "medium", "high", "xhigh", "max"] },
  { prefixes: ["gpt-5.5-pro", "gpt-5.4-pro"], off: false, levels: ["medium", "high", "xhigh"] },
  { prefixes: ["gpt-5.6", "gpt-5.5", "gpt-5.4"], off: true, levels: ["none", "low", "medium", "high", "xhigh"] },
  { prefixes: ["gpt-5.3-codex"], off: true, levels: ["none", "low", "medium", "high", "xhigh"] },
  { prefixes: ["gpt-5.2"], off: true, levels: ["none", "low", "medium", "high", "xhigh"] },
  { prefixes: ["gpt-5.1-codex-max"], off: false, levels: ["low", "medium", "high", "xhigh"] },
  { prefixes: ["gpt-5.1-codex"], off: false, levels: ["low", "medium", "high"] },
  { prefixes: ["gpt-5.1"], off: true, levels: ["none", "low", "medium", "high"] },
  { prefixes: ["gpt-5-codex"], off: false, levels: ["low", "medium", "high"] },
  { prefixes: ["gpt-5"], off: false, levels: ["minimal", "low", "medium", "high"] },
  { prefixes: ["o3"], off: false, levels: ["low", "medium", "high"] },
];
const OPENAI_CHAT = /-chat(?:-latest)?$/;

function fromTable(table, id) {
  const row = table.find((entry) => matchesPrefix(id, entry.prefixes));
  return row ? effort(row.off, row.levels) : null;
}

const isKimiK3 = (id) => /^kimi-k3(?:$|[.-])/.test(id);

function kimi(id) {
  if (isKimiK3(id)) return effort(false, ["low", "high", "max"], "max");
  if (id === "kimi-k2-thinking") return thinking({ supportsReasoning: true, alwaysOn: true });
  if (id === "kimi-k2.6") return thinking({ supportsReasoning: true, supportsOff: true });
  return thinking();
}

function minimax(id) {
  if (id.startsWith("minimax-m3.1")) return effort(false, ["low", "medium", "high", "xhigh", "max"]);
  if (id === "minimax-m3") return thinking({ supportsReasoning: true, supportsOff: true });
  return thinking();
}

const GEMINI_NEW = /^gemini-(?:3\.[78]-flash|(?:[4-9]|\d{2,})(?:\.\d+)?)(?:-|$)/;
const GEMINI_3_PRO = /^gemini-3(\.\d+)?-pro/;
const GEMINI_3_FLASH = /^gemini-3(\.\d+)?-flash/;
const GEMINI_IMAGE = ["-image", "nano-banana"];

function gemini(id) {
  if (GEMINI_IMAGE.some((part) => id.includes(part))) return thinking();
  if (id.startsWith("gemini-2.5-flash-lite")) return effort(true, ["none", "minimal", "low", "medium", "high", "max"]);
  if (GEMINI_NEW.test(id) || GEMINI_3_PRO.test(id) || id.startsWith("gemini-pro-latest")) return effort(false, ["low", "medium", "high"]);
  if (GEMINI_3_FLASH.test(id) || ["gemini-flash-latest", "gemini-flash-lite-latest"].some((p) => id.startsWith(p))) {
    return effort(false, ["minimal", "low", "medium", "high"]);
  }
  if (id.startsWith("gemini-2.5-pro")) return effort(false, ["low", "medium", "high", "max"]);
  if (id.startsWith("gemini-2.5-flash")) return effort(true, ["none", "low", "medium", "high", "max"]);
  return thinking();
}

function mistral(id) {
  if (id === "magistral-medium-latest") return effort(false, ["medium", "high"]);
  if (id === "mistral-small-latest" || id === "mistral-vibe-cli-latest") return effort(true, ["none", "high"]);
  return thinking();
}

// How each provider type speaks the levels a catalog entry lists: null takes any level; aliases rename a level.
const CATALOG_RULES = {
  openrouter: { levels: null, off: "unified" },
  openai: { levels: null, off: "none-level" },
  openai_codex: { levels: null, off: "none-level" },
  anthropic: { levels: null, off: "unified" },
  gemini: { levels: ["minimal", "low", "medium", "high", "xhigh", "max"], off: "unified" },
  mistral: { levels: ["high"], off: "unified" },
  kimi: { levels: [], off: "unified" },
  deepseek: { levels: ["low", "high", "max"], aliases: { minimal: "low", medium: "high", xhigh: "high" }, off: "unified" },
  qwen: { levels: [], off: "unified" },
  huggingface: { levels: null, off: "unified" },
  xai: { levels: ["low", "medium", "high", "xhigh"], off: "unified" },
  cohere: { levels: [], off: "unified" },
  vercel: { levels: null, off: "unified" },
  azure: { levels: ["minimal", "low", "medium", "high", "xhigh"], off: "none-level" },
  bedrock: { levels: null, off: "unified" },
  vertex: { levels: ["minimal", "low", "medium", "high", "xhigh", "max"], off: "unified" },
  ollama: { levels: null, off: "unified" },
  llama_cpp: { levels: ["low", "medium", "high"], aliases: { minimal: "low", xhigh: "high", max: "high" }, off: "unified" },
};

/** A catalog entry as the provider type speaks it. */
function fromCatalogEntry(entry, rule) {
  if (!entry.reasoning) return thinking();
  const supportsOff = rule.off === "unified" ? !entry.mandatory : entry.efforts.includes("none");
  let levels = [];
  if (rule.levels === null || rule.levels.length > 0) {
    const named = entry.efforts
      .filter((level) => level !== "none")
      .map((level) => rule.aliases?.[level] ?? level)
      .filter((level) => rule.levels === null || rule.levels.includes(level));
    levels = sortEfforts(named);
  }
  if (levels.length === 0) return thinking({ supportsReasoning: true, alwaysOn: entry.mandatory, supportsOff });
  const all = supportsOff ? ["none", ...levels] : levels;
  const own = entry.defaultEffort ? (rule.aliases?.[entry.defaultEffort] ?? entry.defaultEffort) : null;
  return { ...effort(supportsOff, all, own && all.includes(own) ? own : null), alwaysOn: entry.mandatory };
}

function snapshotEntry(raw) {
  const reasoning = raw.reasoning === true;
  const efforts = sortEfforts(raw.efforts ?? []);
  return { reasoning, efforts, mandatory: reasoning && raw.toggle !== true && !efforts.includes("none"), defaultEffort: null };
}

/** OpenRouter's listing describes reasoning itself. */
function openRouterEntry(reasoning) {
  const own = reasoning.default_effort;
  return {
    reasoning: true,
    efforts: reasoning.supported_efforts === null ? [...SCALE] : sortEfforts(reasoning.supported_efforts ?? []),
    mandatory: reasoning.mandatory === true,
    defaultEffort: SCALE.includes(own) ? own : null,
  };
}

/** The ids to look a model up by: OpenRouter's `~alias` and `:variant` ids also name the base model. */
function lookupIds(type, id) {
  const ids = [id];
  if (type === "openrouter") {
    const bare = id.startsWith("~") ? id.slice(1) : id;
    const variant = bare.indexOf(":");
    if (bare !== id) {
      if (variant > 0) ids.push(id.slice(0, variant + 1));
      ids.push(bare);
    }
    if (variant > 0) ids.push(bare.slice(0, variant));
  }
  if (type === "ollama") {
    const tag = id.indexOf(":");
    if (tag > 0) ids.push(id.slice(0, tag));
  }
  return ids;
}

const SNAPSHOT_ALIASES = { openai_codex: "openai", qwencloud: "qwen" };

function catalogLookup(type, id) {
  const models = SNAPSHOT[SNAPSHOT_ALIASES[type] ?? type];
  if (!models) return null;
  for (const candidate of lookupIds(type, id)) if (models[candidate]) return snapshotEntry(models[candidate]);
  return null;
}

// A local model file is found in any provider's catalog by its bare name: no folder, quantization, or size.
const ANY_PROVIDER = ["openrouter", "huggingface", "lmstudio", "ollama", "openai", "deepseek", "qwen", "kimi", "mistral", "gemini", "anthropic"];
let byBareName = null;
let bySizelessName = null;

function bareName(id) {
  let name = id.trim().toLowerCase();
  name = name.split("/").at(-1) ?? name;
  name = name.replace(/\.gguf$/, "");
  const tag = name.indexOf(":");
  if (tag > 0) name = name.slice(0, tag);
  return name.replace(/-(?:ud-)?(?:i?q\d[a-z0-9_]*|f16|bf16|fp16|fp8)$/, "");
}

const sizeless = (name) => name.split("-").filter((part) => !/^(?:\d+(?:\.\d+)?[bm]|a\d+b)$/.test(part)).join("-");

function anyProviderLookup(id) {
  if (!byBareName) {
    byBareName = new Map();
    bySizelessName = new Map();
    for (const type of ANY_PROVIDER) {
      for (const [modelId, raw] of Object.entries(SNAPSHOT[type] ?? {})) {
        const name = bareName(modelId);
        if (!byBareName.has(name)) byBareName.set(name, raw);
        const short = sizeless(name);
        if (short !== name && !bySizelessName.has(short)) bySizelessName.set(short, raw);
      }
    }
  }
  const find = (name) => {
    const bare = bareName(name);
    const raw = byBareName.get(bare) ?? bySizelessName.get(sizeless(bare));
    return raw ? snapshotEntry(raw) : null;
  };
  const cleaned = id.trim().replaceAll("\\", "/").replace(/-gguf(?=$|:)/i, "").replace(/-\d{5}-of-\d{5}(?=\.gguf$)/i, "");
  const found = find(cleaned);
  if (found) return found;
  const bare = bareName(cleaned);
  const undated = bare.replace(/-\d{4}$/, "");
  return undated === bare ? null : find(undated);
}

function fromCatalog(type, id, { anyProvider = false, openRouter = null } = {}) {
  const rule = CATALOG_RULES[type];
  if (!rule) return null;
  const entry = openRouter ? openRouterEntry(openRouter) : anyProvider ? anyProviderLookup(id) : catalogLookup(type, id);
  return entry ? fromCatalogEntry(entry, rule) : null;
}

// Models that always reason and cannot be told not to.
const ALWAYS_ON = new Set(["google/gemini-pro-latest", "baidu/cobuddy:free", "inclusionai/ring-2.6-1t:free", "deepseek/deepseek-r1"]);
const isAlwaysOn = (id) => ALWAYS_ON.has(id.startsWith("~") ? id.slice(1) : id);

/** Whether a custom provider runs on this machine, like the models Unsloth Studio serves itself. */
function isLocal(baseURL) {
  try {
    const host = new URL(baseURL).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".localhost");
  } catch {
    return false;
  }
}

/** What the user may declare of how a model reasons: it takes an effort, or it does not reason. */
export const DECLARATIONS = ["effort", "none"];

/**
 * What the user declared of how a model reasons, from the saved model settings (by model key, see server.mjs):
 * "effort", "none", or null when nothing is declared and the tables decide.
 * @param {Record<string, { reasoning?: string }>} modelSettings
 * @param {string} vendor
 * @param {string} modelId
 * @returns {"effort" | "none" | null}
 */
export function declaredReasoning(modelSettings, vendor, modelId) {
  const declared = modelSettings?.[modelKey(vendor ?? "", modelId)]?.reasoning;
  return DECLARATIONS.includes(declared) ? declared : null;
}

/**
 * What a model supports, for a provider of LittleWhale. `reasoning` is OpenRouter's description of the model from
 * its listing, when it gives one. A custom provider on this machine is read as Unsloth reads the local models it
 * serves (llama.cpp); other custom providers take no effort, as in Unsloth without a reasoning setting. `declared`
 * is what the user declared of the model (`declaredReasoning`), which replaces what the tables say: "effort" takes
 * Off, Low, Medium, and High, with no level of its own, so the provider's own applies until one is chosen; "none"
 * takes no effort.
 * @param {object} provider
 * @param {string} modelId
 * @param {object | null} [reasoning]
 * @param {"effort" | "none" | null} [declared]
 * @returns {import("./public/reasoning-effort.js").EffortCaps}
 */
export function effortCapabilities(provider, modelId, reasoning = null, declared = null) {
  const known = knownCapabilities(provider, modelId, reasoning);
  if (declared === "effort") return withType(effort(true, ["none", "low", "medium", "high"]), known.providerType);
  if (declared === "none") return withType(thinking(), known.providerType);
  return known;
}

function knownCapabilities(provider, modelId, reasoning) {
  const id = modelId.trim().toLowerCase();
  if (provider.kind === CUSTOM) {
    if (provider.api === "openai" && isLocal(provider.baseURL)) return withType(fromCatalog("llama_cpp", id, { anyProvider: true }) ?? thinking(), "llama_cpp");
    return withType(isAlwaysOn(id) ? thinking({ supportsReasoning: true, alwaysOn: true }) : thinking(), "custom");
  }
  const type = PROVIDER_TYPES[provider.kind];
  return withType(type && id ? byType(type, id, reasoning) : thinking(), type ?? provider.kind);
}

function withType(caps, providerType) {
  return { ...caps, providerType };
}

function byType(type, id, reasoning) {
  if (type === "openrouter" && !id.startsWith("openrouter/")) {
    // OpenRouter's own listing first, then the snapshot.
    const live = reasoning && typeof reasoning === "object" ? fromCatalog(type, id, { openRouter: reasoning }) : null;
    const caps = live ?? fromCatalog(type, id);
    if (caps) return caps;
  }
  if (isAlwaysOn(id)) return thinking({ supportsReasoning: true, alwaysOn: true, supportsOff: false });
  const name = type === "openrouter" && id.includes("/") ? (id.split("/").at(-1) ?? id) : id;
  switch (type) {
    case "openrouter":
      return { ...thinking(), supportsReasoning: true, supportsOff: true };
    case "kimi": {
      const caps = kimi(name);
      return caps.supportsReasoning ? caps : (fromCatalog("kimi", id) ?? caps);
    }
    case "mistral": {
      const caps = mistral(name);
      return caps.supportsReasoning ? caps : (fromCatalog("mistral", id) ?? caps);
    }
    case "minimax":
      return minimax(name);
    case "gemini": {
      const caps = gemini(name);
      return caps.supportsReasoning || GEMINI_IMAGE.some((part) => id.includes(part)) ? caps : (fromCatalog("gemini", id) ?? caps);
    }
    case "vertex": {
      const caps = gemini(name);
      return caps.supportsReasoning ? caps : (fromCatalog("vertex", id) ?? caps);
    }
    case "deepseek":
    case "qwen":
    case "huggingface":
    case "xai":
    case "vercel":
    case "azure":
    case "bedrock":
      return fromCatalog(type, id) ?? thinking();
    case "openai":
    case "openai_codex":
    case "anthropic": {
      const isOpenAI = type !== "anthropic";
      const caps = isOpenAI ? (OPENAI_CHAT.test(name) ? null : fromTable(OPENAI, name)) : fromTable(ANTHROPIC, name);
      if (caps) return caps;
      if (isOpenAI && OPENAI_CHAT.test(name)) return thinking();
      return fromCatalog(isOpenAI ? "openai" : "anthropic", name) ?? thinking();
    }
    default:
      return thinking();
  }
}
