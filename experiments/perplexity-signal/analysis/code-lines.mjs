// The lines of a game as the model wrote them: which are code, of what kind, how alike two are, and the largest values
// among the tokens of each. Used by the looks at the line of the fault.

import { joinTokens, generatedWithTop } from "./records.mjs";
import { KEYWORDS, classesOf } from "./signals.mjs";
import { checkGenerated } from "./soundness.mjs";
import { FILE, writesTheGame } from "./whole-runs.mjs";

/** The kind of a statement by its text, the first that fits; the patterns are those of the exploration. */
const KINDS = [
  ["listener", /addEventListener/],
  ["declaration", /^(const|let|var)\b/],
  ["function", /^function/],
  ["control", /^(if|else|\}|for|while|return|switch)/],
  ["assignment", /[^=!<>]=[^=]|\+\+|--/],
  ["call", /\(/],
];
export const kindOf = (text) => KINDS.find(([, pattern]) => pattern.test(text))?.[0] ?? "other";

/** The text of a line that is compared with another's: without the comment at its end, white space as one space. */
const likeOf = (text) => text.split("//")[0].replace(/\s+/g, " ").trim();

/** The lines of a file, `{number, text, code, kind, like}`. Code lies inside a script element, is no comment and no tag, and says something. */
export function linesOfText(content) {
  const inside = [...content.matchAll(/<script\b[^>]*>([\s\S]*?)(?:<\/script|$)/gi)].map((match) => {
    const from = match.index + match[0].indexOf(">") + 1;
    return [from, from + match[1].length];
  });
  let at = 0;
  return content.split("\n").map((line, index) => {
    const first = at + line.search(/\S|$/);
    at += line.length + 1;
    const text = line.trim();
    const code = inside.some(([from, to]) => first >= from && first < to) && !/^(\/\/|\/\*|\*|<)/.test(text) && /[\p{L}\p{N}_]/u.test(text);
    return { number: index + 1, text, code, kind: kindOf(text), like: likeOf(text) };
  });
}

/**
 * Where the content of each call of a reply that writes the game stands, in bytes of the joined tokens. A file can hold the
 * closing mark of a parameter, which LittleWhale mends: a parameter ends at a mark that another one or the call's end follows.
 */
function contentsIn(text) {
  const calls = text.split(/(?=<function=)/);
  let at = 0;
  return calls.flatMap((call) => {
    const from = at;
    at += call.length;
    const values = Object.fromEntries([...call.matchAll(/<parameter=([^>\n]*)>\n([\s\S]*?)\n<\/parameter>(?=\s*(?:<parameter=|<\/function>|<\/tool_call>|$))/g)].map((match) => [match[1], { text: match[2], from: from + match.index + match[0].indexOf("\n") + 1 }]));
    const path = values.file_path ?? values.path;
    return path?.text.trim().endsWith(FILE) && values.content ? [{ from: values.content.from, to: values.content.from + values.content.text.length }] : [];
  });
}

export const CLASSES = ["names", "numbers", "keywords", "punctuation"];
/** A token's class as the figures by class name it, null for a path: `syntax` is keywords and punctuation. */
const classNamed = (name, text) => ({ word: "names", number: "numbers", syntax: KEYWORDS.has(text.trim()) ? "keywords" : "punctuation" })[name] ?? null;

/** The largest entropy and surprisal of some tokens. */
const largest = (tokens) => ({ entropy: Math.max(...tokens.map(({ entropy }) => entropy)), surprisal: Math.max(...tokens.map(({ logprob }) => -logprob)) });

/**
 * The whole writes of the game in a run, in order: `{request, lines}`, each line with the figures of its tokens, all of
 * them and by class, and its place as a share of the lines. A token
 * belongs to the line of its first visible character and one without is not scored; from the token that completes `//`
 * on, a line's tokens are dropped.
 */
export function writesOf(run) {
  return run.requests.filter((request) => writesTheGame(request, run)).flatMap((request) => {
    const tokens = generatedWithTop(request).filter(({ phase }) => phase === "tool_call");
    if (!tokens.length) return [];
    const joined = joinTokens(tokens);
    // One character for each byte, so that a place in the text is a place in the bytes.
    const text = joined.bytes.toString("latin1");
    const classes = classesOf(tokens).map((name, index) => classNamed(name, text.slice(joined.starts[index], joined.starts[index + 1])));
    return contentsIn(text).map(({ from, to }) => {
      const lines = linesOfText(joined.bytes.subarray(from, to).toString());
      const own = lines.map(() => ({ tokens: [], written: "" }));
      let line = 0;
      let counted = from;
      tokens.forEach((token, index) => {
        const visible = text.slice(joined.starts[index], joined.starts[index + 1]).search(/\S/);
        const at = joined.starts[index] + visible;
        if (visible < 0 || at < from || at >= to) return;
        for (; counted < at; counted++) if (text[counted] === "\n") line++;
        const place = own[line];
        place.written += text.slice(at, joined.starts[index + 1]);
        if (!place.written.includes("//")) place.tokens.push({ ...token, class: classes[index] });
      });
      return {
        request: request.n,
        lines: lines.map((one, index) => {
          const scored = own[index].tokens;
          return {
            ...one, place: one.number / lines.length, tokens: scored.length, ...largest(scored),
            classes: Object.fromEntries(CLASSES.filter((name) => scored.some((token) => token.class === name)).map((name) => [name, largest(scored.filter((token) => token.class === name))])),
            off_favourite: scored.some(({ rank }) => rank > 1), impossible: scored.some((token) => checkGenerated(token).length > 0),
          };
        }),
      };
    });
  });
}

/** The longest run of characters that two texts share, the earliest in the first and then in the second. */
function longestRun(a, b) {
  let best = [0, 0, 0];
  let before = new Uint16Array(b.length + 1);
  for (let i = 0; i < a.length; i++) {
    const now = new Uint16Array(b.length + 1);
    for (let j = 0; j < b.length; j++) {
      if (a[i] !== b[j]) continue;
      now[j + 1] = before[j] + 1;
      if (now[j + 1] > best[2]) best = [i + 1 - now[j + 1], j + 1 - now[j + 1], now[j + 1]];
    }
    before = now;
  }
  return best;
}

function matched(a, b) {
  if (!a.length || !b.length) return 0;
  const [i, j, size] = longestRun(a, b);
  return size ? size + matched(a.slice(0, i), b.slice(0, j)) + matched(a.slice(i + size), b.slice(j + size)) : 0;
}

/** Ratcliff and Obershelp's likeness of two texts: twice the matched characters over those of both. */
export function likeness(first, second) {
  // By characters, so that one outside the basic plane counts once.
  const [a, b] = [[...first], [...second]];
  return a.length + b.length ? (2 * matched(a, b)) / (a.length + b.length) : 1;
}

/** No likeness is above this: the characters that the two hold in common, wherever they stand. */
function ceiling(first, second) {
  const [a, b] = [[...first], [...second]];
  const counts = new Map();
  for (const char of b) counts.set(char, (counts.get(char) ?? 0) + 1);
  let common = 0;
  for (const char of a) {
    const left = counts.get(char) ?? 0;
    if (left) {
      common++;
      counts.set(char, left - 1);
    }
  }
  return (2 * common) / (a.length + b.length);
}

/** The line whose text is most like the given one, the first of several, or null when none reaches `floor`. */
export function bestLike(text, lines, floor) {
  let best = null;
  let highest = 0;
  for (const line of lines) {
    const needed = Math.max(floor, highest);
    if (ceiling(line.like, text) < needed) continue;
    const value = likeness(line.like, text);
    if (value >= floor && value > highest) [best, highest] = [line, value];
  }
  return best;
}
