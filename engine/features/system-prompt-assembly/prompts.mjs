// The texts the system-prompt-assembly feature puts in a system prompt, and the rules that choose them: the harness
// identity of each project, the prompt an agent without one falls back to (Kilo Code's per-model prompt among
// them), and Unsloth Studio's prompt variables. Plain functions of values; reading Kilo Code's prompt files is
// `readKiloPrompt`, which the plugin calls when it starts. It registers nothing.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** DeepSeek Harness's identity sentence. From packages/core/system-prompt/src/index.ts (`harness:identity`), MIT. */
export const DSH_IDENTITY = "You are an AI agent powered by DeepSeek Harness.";

/**
 * DeepSeek Harness's persona for an agent without its own, with the model's name in `{{model}}`, which DeepSeek
 * Harness's prompt variables fill. From packages/bundle/sdk-app/cordis.patch.yml (`personaPrefix`), MIT.
 */
export const DSH_PERSONA = "You are a coding agent powered by the {{model}} model.";

/**
 * The prompt of an agent that has none, under `name-only`: its name. LittleWhale's own, as Unsloth Studio's chats
 * without a system prompt carry none.
 * @param {string} name
 * @returns {string}
 */
export function nameOnlyPrompt(name) {
  return `You are ${name}.`;
}

/** Kilo Code's prompt files, under vendor/kilo (MIT, commit 7c44bcc). */
const KILO_SOURCE = new URL("../../../vendor/kilo/packages/opencode/src/", import.meta.url);

/** Kilo Code's soul, the identity it opens every prompt with: packages/opencode/src/kilocode/soul.txt. */
export const KILO_SOUL_FILE = "kilocode/soul.txt";

/**
 * Kilo Code's per-model prompt file for a model, as its `provider()` chooses one from the model's id
 * (packages/opencode/src/session/system.ts, and kilocode/model-match.ts for Ling), MIT. Kilo's catalog field
 * `model.prompt` is not known here, so the choice is by id alone.
 * @param {string} modelId
 * @param {string} [providerId]
 * @returns {string}  a path under packages/opencode/src
 */
export function kiloPromptFile(modelId, providerId = "") {
  const id = String(modelId ?? "");
  const lower = id.toLowerCase();
  const file = (name) => `session/prompt/${name}.txt`;
  if (id.includes("muse")) return file("meta");
  if (id.includes("gpt-4") || id.includes("o1") || id.includes("o3")) return file("beast");
  if (id.includes("gpt")) return id.includes("codex") ? file("codex") : file("gpt");
  if (id.includes("gemini-")) return file("gemini");
  if (id.includes("claude")) return file("anthropic");
  if (lower.includes("trinity")) return file("trinity");
  if (lower.includes("kimi") || ["kimi-for-coding", "moonshotai", "moonshotai-cn"].includes(providerId)) return file("kimi");
  if (lower.includes("ling") && !["kling", "bling", "spelling", "multilingual"].some((word) => lower.includes(word))) return file("ling");
  return file("default");
}

/**
 * The text of one of Kilo Code's prompt files, trimmed; Meta's names the model as Kilo does.
 * @param {string} file  a path under packages/opencode/src
 * @param {string} [modelId]
 * @returns {string}
 */
export function readKiloPrompt(file, modelId = "") {
  const text = readFileSync(fileURLToPath(new URL(file, KILO_SOURCE)), "utf8").trim();
  if (!file.endsWith("/meta.txt")) return text;
  return text.replaceAll("{{MODEL_NAME}}", String(modelId).includes("muse-glimmer") ? "Muse Glimmer" : "Muse Spark");
}

/** Two digits. */
const pad = (value) => String(value).padStart(2, "0");

/**
 * The wall-clock parts of a time in a zone.
 * @param {number} now  epoch milliseconds
 * @param {string} [timeZone]  an IANA zone; the process's when left out
 * @returns {{ year: string, month: string, day: string, hour: string, minute: string, second: string, offset: string }}
 */
export function clockParts(now, timeZone) {
  const format = new Intl.DateTimeFormat("en-US", {
    ...(timeZone ? { timeZone } : {}),
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "longOffset",
  });
  const parts = Object.fromEntries(format.formatToParts(now).map((part) => [part.type, part.value]));
  const offset = parts.timeZoneName.replace(/^GMT$/, "GMT+00:00").slice(3);
  return { year: parts.year, month: pad(parts.month), day: pad(parts.day), hour: pad(parts.hour), minute: pad(parts.minute), second: pad(parts.second), offset };
}

/** A prompt variable as Unsloth Studio writes one: `{{ name }}`. From studio/frontend/src/features/chat/api/chat-adapter.ts. */
const VARIABLE = /{{\s*([a-zA-Z_$][a-zA-Z0-9_$.-]*)\s*}}/g;

/**
 * A prompt with Unsloth Studio's built-in variables resolved: `{{$date}}` the local `YYYY-MM-DD`, `{{$time}}` the
 * local `HH:MM:SS`, `{{$now}}` both with the zone's offset. Any other `{{name}}` stays as written. Ported from
 * studio/frontend/src/features/chat/api/chat-adapter.ts (`resolveSystemPromptVariables`), AGPL-3.0, commit
 * 2453070; Studio's custom JSON variables have no counterpart here.
 * @param {string} prompt
 * @param {number} now  epoch milliseconds
 * @param {string} [timeZone]
 * @returns {string}
 */
export function resolveVariables(prompt, now, timeZone) {
  if (!prompt) return prompt;
  const clock = clockParts(now, timeZone);
  const date = `${clock.year}-${clock.month}-${clock.day}`;
  const time = `${clock.hour}:${clock.minute}:${clock.second}`;
  const values = { $date: date, $time: time, $now: `${date}T${time}${clock.offset}` };
  return prompt.replaceAll(VARIABLE, (full, key) => (Object.hasOwn(values, key) ? values[key] : full));
}

/**
 * The agent-prompt section for one assembly: the agent's own prompt, trimmed (with variables resolved when asked),
 * or the fallback its `fallbackPrompt` names. `interpolate` says whether DeepSeek Harness fills `{{…}}`: only the
 * DeepSeek Harness persona asks it to.
 * @param {{ prompt: string, name: string, fallbackPrompt: string, promptVariables: boolean, modelId: string, providerId?: string, now: number, timeZone?: string, readKilo?: (file: string, modelId: string) => string }} input
 * @returns {{ text: string, interpolate: boolean }}
 */
export function agentPromptSection({ prompt, name, fallbackPrompt, promptVariables, modelId, providerId, now, timeZone, readKilo = readKiloPrompt }) {
  const own = String(prompt ?? "").trim();
  if (own) return { text: promptVariables ? resolveVariables(own, now, timeZone) : own, interpolate: false };
  if (fallbackPrompt === "deepseek-persona") return { text: DSH_PERSONA, interpolate: true };
  if (fallbackPrompt === "per-model") return { text: readKilo(kiloPromptFile(modelId, providerId), modelId), interpolate: false };
  return { text: nameOnlyPrompt(name), interpolate: false };
}
