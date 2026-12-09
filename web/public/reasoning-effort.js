// Reasoning effort, shared by the server and the browser, as Unsloth Studio's Chat composer does it
// (studio/frontend, chat-runtime-store and composer-model-picker, Unsloth 2026.12.4, AGPL-3.0): the scale of
// levels, their names, the level a model starts at, and the nearest level a model supports when it lacks the one
// asked for. What each model supports comes from the server (web/reasoning-effort.mjs).
// SPDX-License-Identifier: AGPL-3.0-only

/** Every effort level, lowest first. `none` turns reasoning off. */
export const SCALE = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

/** The level Unsloth starts from before a model's own default applies. */
const START = "medium";

/**
 * @typedef {object} EffortCaps  what a model supports, as the server describes it
 * @property {boolean} supportsReasoning
 * @property {"reasoning_effort" | "enable_thinking"} style   levels, or only thinking on and off
 * @property {boolean} alwaysOn      reasoning cannot be turned off
 * @property {boolean} supportsOff
 * @property {string[]} levels
 * @property {string | null} defaultEffort   the level the model itself starts at, when it says
 * @property {string} providerType   the Unsloth provider type the model was matched as
 */

/** A level's name, as Unsloth's effort menu shows it. */
export function effortLabel(level, modelId = "") {
  if (level === "off" || level === "none") return "Off";
  if (level !== "xhigh") return level.charAt(0).toUpperCase() + level.slice(1);
  const id = modelId.trim().toLowerCase();
  return id.startsWith("claude-opus-4-6") || id.startsWith("claude-sonnet-4-6") ? "Max" : "Extra High";
}

/** Whether a model takes effort levels (not just thinking on and off). */
export function hasLevels(caps) {
  return Boolean(caps?.supportsReasoning && caps.style === "reasoning_effort");
}

/**
 * The supported level nearest to `level`: the same, else the highest supported below it (Off only when asked for
 * Off), else the lowest supported. Extra High falls to Max where a model has Max but not Extra High.
 */
export function nearestLevel(level, levels) {
  let wanted = level;
  if (wanted === "xhigh" && !levels.includes("xhigh") && levels.includes("max")) wanted = "max";
  if (levels.includes(wanted)) return wanted;
  const rank = SCALE.indexOf(wanted);
  if (rank !== -1) {
    const supported = SCALE.filter((item) => levels.includes(item));
    const on = wanted === "none" ? supported : supported.filter((item) => item !== "none");
    const pool = on.length > 0 ? on : supported;
    const below = pool.filter((item) => SCALE.indexOf(item) < rank);
    const pick = below.length > 0 ? below[below.length - 1] : pool[0];
    if (pick !== undefined) return pick;
  }
  return levels[0] ?? "low";
}

/** The level a model starts at: its own default, else High or Extra High for Anthropic, High for OpenAI, else Medium. */
export function defaultLevel(caps) {
  if (!hasLevels(caps)) return null;
  const levels = caps.levels;
  if (caps.defaultEffort && levels.includes(caps.defaultEffort)) return caps.defaultEffort;
  const fallback = nearestLevel(START, levels);
  if (caps.providerType === "anthropic") return levels.includes("xhigh") ? "xhigh" : levels.includes("high") ? "high" : fallback;
  if (caps.providerType === "openai" && levels.includes("high")) return "high";
  return levels.includes("medium") ? "medium" : fallback;
}

/**
 * What an agent's effort becomes for one model: `effort` is a level of SCALE, or null for the model's default.
 * Returns {level, label}: `level` is what the model is asked for, or null when it takes no level.
 */
export function effectiveEffort(effort, caps, modelId = "") {
  if (!caps?.supportsReasoning) return { level: null, label: "No reasoning" };
  if (caps.style !== "reasoning_effort") {
    const on = effort !== "none" || !caps.supportsOff;
    return { level: null, label: on ? "Thinking on" : "Thinking off" };
  }
  let level;
  if (effort === null) level = defaultLevel(caps);
  else if (effort === "none" && caps.supportsOff) level = "none";
  else level = nearestLevel(effort, caps.levels.filter((item) => item !== "none" || caps.supportsOff));
  return { level, label: effortLabel(level, modelId) };
}

/** The choices of the effort menu for a model, as Unsloth lists them: Off when it can be off, then its levels. */
export function effortChoices(caps, modelId = "") {
  const levels = hasLevels(caps) ? caps.levels : SCALE;
  const off = hasLevels(caps) ? caps.supportsOff : true;
  const choices = off ? [{ value: "none", label: "Off" }] : [];
  for (const level of levels) if (level !== "none") choices.push({ value: level, label: effortLabel(level, modelId) });
  return choices;
}
