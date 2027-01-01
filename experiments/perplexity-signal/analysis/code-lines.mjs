// The lines of a task's file as the model wrote them: which are code, of what kind, how alike two are, and the largest
// values among the tokens of each. Used by the looks at the lines of a program.

import { docstringsIn, freeTextIn, languageOf, scriptsIn, stringsIn } from "./languages.mjs";
import { joinTokens, generatedWithTop } from "./records.mjs";
import { classesOf } from "./signals.mjs";
import { checkGenerated } from "./soundness.mjs";
import { isFileOf, writesTheGame } from "./whole-runs.mjs";

/** The kind of a statement by its text, the first of its language that fits. */
export const kindOf = (text, language) => languageOf(language).kinds.find(([, pattern]) => pattern.test(text))?.[0] ?? "other";

/** A `#` begins a comment at the start of a line or after white space, so that `$#`, `${#x}` and `"#fff"` begin none. */
const HASH = /(?:^|[ \t])#/;
/** The text of a line that is compared with another's: without the comment at its end, white space as one space. */
export const likeOf = (text, tail) => text.split(tail === "#" ? HASH : tail)[0].replace(/\s+/g, " ").trim();

/** Whether a place lies in one of some places `[from, to]`. */
const within = (places, at) => places.some(([from, to]) => at >= from && at < to);

/**
 * The lines of a file, `{number, text, code, kind, like}`. A line of code is no comment, belongs to no docstring and says
 * something; in HTML it also lies inside a script element and is no tag.
 */
export function linesOfText(content, language = "html") {
  const inside = language === "html" ? scriptsIn(content) : [[0, Infinity]];
  const docstrings = docstringsIn(content, language);
  const { comment, tail } = languageOf(language);
  let at = 0;
  return content.split("\n").map((line, index) => {
    const first = at + line.search(/\S|$/);
    at += line.length + 1;
    const text = line.trim();
    const code = within(inside, first) && !within(docstrings, first) && !comment.test(text) && /[\p{L}\p{N}_]/u.test(text);
    return { number: index + 1, text, code, kind: kindOf(text, language), like: likeOf(text, tail) };
  });
}

/**
 * Where the content of each call of a reply that writes the task's file stands, in bytes of the joined tokens. A file can
 * hold the closing mark of a parameter, which LittleWhale mends: a parameter ends at a mark that another one or the call's
 * end follows.
 */
function contentsIn(text, task) {
  const calls = text.split(/(?=<function=)/);
  let at = 0;
  return calls.flatMap((call) => {
    const from = at;
    at += call.length;
    const values = Object.fromEntries([...call.matchAll(/<parameter=([^>\n]*)>\n([\s\S]*?)\n<\/parameter>(?=\s*(?:<parameter=|<\/function>|<\/tool_call>|$))/g)].map((match) => [match[1], { text: match[2], from: from + match.index + match[0].indexOf("\n") + 1 }]));
    const path = values.file_path ?? values.path;
    return path && isFileOf(task, path.text.trim()) && values.content ? [{ from: values.content.from, to: values.content.from + values.content.text.length }] : [];
  });
}

export const CLASSES = ["names", "numbers", "keywords", "punctuation"];
/** A token's class as the figures by class name it, null for a path and white space: `syntax` is keywords and punctuation. */
const classNamed = (name, text, { keywords }) => ({ word: "names", number: "numbers", syntax: keywords.has(text.trim()) ? "keywords" : "punctuation" })[name] ?? null;

/** The largest entropy and surprisal of some tokens. */
export const largest = (tokens) => ({ entropy: Math.max(...tokens.map(({ entropy }) => entropy)), surprisal: Math.max(...tokens.map(({ logprob }) => -logprob)) });
export const said = ({ bytes = [] }) => Buffer.from(bytes).toString();
/** What an output shows of a token: its text, its values, and the text of the model's favourite in its place. */
export const shown = (token) => ({ text: said(token), entropy: token.entropy, surprisal: -token.logprob || 0, rank: token.rank, favourite: token.top?.length ? said(token.top[0]) : null });

/**
 * The whole writes of the task's file in a run, in order: `{request, content, text, from, to, tokens, starts}`. `text` has
 * one character for each byte of the joined tokens, so that a place in it is a place in the bytes, and the file is what
 * it holds between `from` and `to`.
 */
export const contentsOf = (run) => run.requests.filter((request) => writesTheGame(request, run)).flatMap((request) => {
  const tokens = generatedWithTop(request).filter(({ phase }) => phase === "tool_call");
  if (!tokens.length) return [];
  const { bytes, starts } = joinTokens(tokens);
  const text = bytes.toString("latin1");
  return contentsIn(text, run.task).map(({ from, to }) => ({ request: request.n, content: bytes.subarray(from, to).toString(), text, from, to, tokens, starts }));
});

/**
 * The tokens of a write, each with its `at`, its `line` from 0, its `class`, and whether it is `scored`. A token belongs to
 * the line of its first visible character. One without is not scored, and nor are those of a line from the token that
 * completes the mark of a comment on.
 */
export function placedIn({ text, from, to, tokens, starts }, language) {
  const known = languageOf(language);
  const classes = classesOf(tokens, language);
  const written = [];
  let line = 0;
  let begins = from;
  let counted = from;
  return tokens.flatMap((token, index) => {
    const own = text.slice(starts[index], starts[index + 1]);
    const visible = own.search(/\S/);
    const at = starts[index] + Math.max(0, visible);
    if (at < from || at >= to) return [];
    for (; counted < at; counted++) {
      if (text[counted] !== "\n") continue;
      line++;
      begins = counted + 1;
    }
    const place = { ...token, at, line, class: classNamed(classes[index], own, known), scored: false };
    if (visible < 0) return [place];
    written[line] = (written[line] ?? "") + own.slice(visible);
    // Whether a `#` begins a comment hangs on the white space before it, which `written` lacks.
    const commented = known.tail === "#" ? HASH.test(text.slice(begins, starts[index + 1]).split("\n")[0]) : written[line].includes(known.tail);
    return [{ ...place, scored: !commented }];
  });
}

/** The token of largest entropy, the first of several. */
export const peakOf = (tokens) => tokens.reduce((best, token) => (token.entropy > best.entropy ? token : best));
/** The figures that `of` gives for the tokens of each class that some tokens have. */
export const byClass = (tokens, of) => Object.fromEntries(CLASSES.filter((name) => tokens.some((token) => token.class === name)).map((name) => [name, of(tokens.filter((token) => token.class === name))]));

/**
 * The whole writes of the task's file in a run, in order: `{request, lines}`, each line with the figures of its scored
 * tokens, all of them and by class, its place as a share of the lines, and its token of largest entropy as `peak`.
 */
export function writesOf(run) {
  const { language } = run.task;
  return contentsOf(run).map((write) => {
    const lines = linesOfText(write.content, language);
    const own = lines.map(() => []);
    for (const token of placedIn(write, language)) if (token.scored) own[token.line].push(token);
    return {
      request: write.request,
      lines: lines.map((one, index) => {
        const scored = own[index];
        return {
          ...one, place: one.number / lines.length, tokens: scored.length, ...largest(scored),
          classes: byClass(scored, largest),
          off_favourite: scored.some(({ rank }) => rank > 1), impossible: scored.some((token) => checkGenerated(token).length > 0),
          peak: scored.length ? shown(peakOf(scored)) : null,
        };
      }),
    };
  });
}

/**
 * Every token of the first whole write of a run, white space and comments with the rest: `{writes, request, lines,
 * tokens}`, where `writes` counts the whole writes and a token has its `line`, from 0. Null for a run without one. A token
 * that begins inside a string literal has the class `string`, and one that begins inside a comment or a docstring is `free`.
 */
export function firstWriteOf(run) {
  const { language } = run.task;
  const writes = contentsOf(run);
  if (!writes.length) return null;
  const [write] = writes;
  const text = write.text.slice(write.from, write.to);
  const [strings, freeText] = [stringsIn(text, language), freeTextIn(text, language)];
  return {
    writes: writes.length, request: write.request, lines: linesOfText(write.content, language),
    tokens: placedIn(write, language).map((token) => {
      const inOneOf = (places) => said(token).trim() !== "" && within(places, token.at - write.from);
      return { ...token, class: inOneOf(strings) ? "string" : token.class, free: inOneOf(freeText) };
    }),
  };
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
