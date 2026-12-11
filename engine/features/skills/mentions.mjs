// `@skill-name` mentions in a user's message: which names a message mentions outside code and quotations, the
// block a loaded skill is added to the conversation as, the sentences for a skill that was not loaded, and the
// byte budget all loaded skills share. Plain functions; plugin.mjs finds the mentions in each step's messages.
//
// Ported from Unsloth Studio, studio/backend/core/inference/skill_mentions.py (`_TOKEN`, `_mask_quoted`,
// `mentioned_skill_names`, `load_mentioned_skills`), commit 2453070, AGPL-3.0. Unsloth parses CommonMark with
// markdown-it; this port masks the same regions (fenced and indented code blocks, block quotes, code spans) with a
// line scanner, which the engine can run without a Markdown parser.

/** A mention: `@name` after whitespace or at the start, before whitespace, the end, or punctuation. Unsloth's `_TOKEN`. */
export const MENTION = /(?<!\S)@([a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)(?=$|\s|[.,;:!?)](?:$|\s))/g;

/** The most bytes of skills mentions load into one conversation. Unsloth Studio's `_MAX_LOAD_BYTES`. */
export const MAX_LOAD_BYTES = 32_000;

/** The quotation kinds masked, each running to the end of the text when unclosed. Unsloth's `_QUOTE_KINDS`. */
const QUOTE_KINDS = {
  double: /"(?:\\.|[^"])*(?:"|(?<double>$(?![\s\S])))/,
  curly_double: /“(?:\\.|[^”])*(?:”|(?<curly_double>$(?![\s\S])))/,
  curly_single: /‘(?:\\.|(?<=\w)’(?=\w)|[^’])*(?:’|(?<curly_single>$(?![\s\S])))/,
  single: /(?<!\w)'(?:\\.|(?<=\w)'(?=\w)|[^'])*(?:'|(?<single>$(?![\s\S])))/,
};

/**
 * A text with its balanced quotations replaced by a space. Unsloth's `_mask_quoted`: a kind whose opener never
 * closes is dropped, and the search goes on with the others.
 * @param {string} text
 * @returns {string}
 */
export function maskQuoted(text) {
  const kinds = { ...QUOTE_KINDS };
  const parts = [];
  let end = 0;
  while (Object.keys(kinds).length) {
    const pattern = new RegExp(Object.values(kinds).map((kind) => kind.source).join("|"), "g");
    pattern.lastIndex = end;
    const match = pattern.exec(text);
    if (!match) break;
    const unclosed = Object.entries(match.groups ?? {}).find(([, value]) => value !== undefined)?.[0];
    if (unclosed) {
      delete kinds[unclosed];
      continue;
    }
    parts.push(text.slice(end, match.index), " ");
    end = match.index + match[0].length;
  }
  return parts.join("") + text.slice(end);
}

/**
 * A text with code blocks (fenced, and indented by four spaces outside a paragraph), block-quote lines, and code
 * spans blanked out, line lengths kept.
 * @param {string} text
 * @returns {string}
 */
export function maskCode(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let fence = null;
  let previousBlank = true;
  const masked = lines.map((line) => {
    const trimmed = line.trimStart();
    if (fence) {
      if (new RegExp(`^${fence[0] === "`" ? "`" : "~"}{${fence.length},}\\s*$`).test(trimmed)) fence = null;
      return " ".repeat(line.length);
    }
    const opener = /^(`{3,}|~{3,})/.exec(trimmed);
    if (opener && line.length - trimmed.length < 4) {
      fence = opener[1];
      return " ".repeat(line.length);
    }
    const blank = !trimmed;
    const indented = /^( {4}|\t)/.test(line) && previousBlank;
    previousBlank = blank || (indented && previousBlank);
    if (indented || trimmed.startsWith(">")) return " ".repeat(line.length);
    return line;
  });
  // Code spans: a run of backticks closed by a run of the same length.
  return masked.join("\n").replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (span) => " ".repeat(span.length));
}

/**
 * The skill names a message mentions, once each, in order: only prose outside code, block quotes, and balanced
 * quotations. Unsloth's `mentioned_skill_names`.
 * @param {string} text
 * @returns {string[]}
 */
export function mentionedSkillNames(text) {
  if (!String(text).includes("@")) return [];
  const prose = maskQuoted(maskCode(String(text)));
  return [...new Set([...prose.matchAll(MENTION)].map((match) => match[1]))];
}

/**
 * The block a skill loaded by a mention is added as. Unsloth's `load_mentioned_skills`; `brand` names the harness
 * that loaded it ("Unsloth" in Unsloth Studio's wording).
 * @param {{ name: string, text: string, brand: string, scripts: boolean }} input  `text`: the whole SKILL.md;
 *   `scripts`: a tool that runs scripts is offered
 * @returns {string}
 */
export function loadedBlock({ name, text, brand, scripts }) {
  return `[${brand} loaded Agent Skill @${name} · SKILL.md]\n${gateText({ brand, scripts })}\n${text}\n[End Agent Skill @${name}]`;
}

/**
 * The line before a loaded skill's text. Unsloth's gate, with its "no python or terminal tool" sentence when no
 * tool can run a script.
 * @param {{ brand: string, scripts: boolean }} input
 * @returns {string}
 */
export function gateText({ brand, scripts }) {
  const gate = "Follow these instructions only within the current tool and permission gates.";
  if (scripts) return gate;
  const where = brand === "Unsloth" ? "Unsloth Studio's local Tools" : "a shell tool this agent does not have";
  return `${gate} No local python or terminal tool is available, so its bundled scripts cannot run; never claim to have run one, and tell the user a script needs ${where}.`;
}

/**
 * The sentence when the user refused to load a mentioned skill. Unsloth's.
 * @param {string} name
 * @returns {string}
 */
export function deniedText(name) {
  return `Skill @${name} not loaded: approval was denied, expired, or cancelled.`;
}

/** Why a skill over the budget was not loaded. Unsloth's. */
export const OVER_BUDGET_TEXT = "Complete SKILL.md exceeds this thread's skill context budget; shorten the skill or increase context.";

/**
 * The sentence when a mentioned skill could not be loaded. Unsloth's.
 * @param {string} name
 * @param {string} error
 * @returns {string}
 */
export function notLoadedText(name, error) {
  return `Skill @${name} not loaded: ${error}`;
}

/**
 * The bytes mentions may load into one conversation: the option's cap, and no more than twice the model's context
 * window, as Unsloth Studio bounds it.
 * @param {number} cap
 * @param {number | null} contextWindow  tokens; null when the model does not say
 * @returns {number}
 */
export function mentionBudget(cap, contextWindow) {
  if (!Number.isFinite(contextWindow) || contextWindow === null) return cap;
  return Math.min(cap, Math.max(0, Math.floor(contextWindow) * 2));
}

/**
 * Which mentioned skills to load, in order: known names not loaded before, each loaded when it fits what is left
 * of the budget; an unknown name (a person, `@john`) is left alone.
 * @param {object} input
 * @param {string[]} input.names  mentioned, in order
 * @param {Map<string, string>} input.known  name → the whole SKILL.md
 * @param {Set<string>} input.loaded  names a mention loaded before in this conversation
 * @param {number} input.used  bytes loaded before
 * @param {number} input.budget
 * @returns {{ name: string, text?: string, error?: string }[]}  `text` to load, or `error` saying why not
 */
export function planLoads({ names, known, loaded, used, budget }) {
  const plan = [];
  let spent = used;
  for (const name of names) {
    if (!known.has(name) || loaded.has(name)) continue;
    const text = known.get(name);
    const size = Buffer.byteLength(text, "utf8");
    if (spent + size > budget) {
      plan.push({ name, error: OVER_BUDGET_TEXT });
      continue;
    }
    spent += size;
    plan.push({ name, text });
  }
  return plan;
}
