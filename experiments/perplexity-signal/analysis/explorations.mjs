// The explorations beside the looks at the lines of a program, which judge nothing by themselves: a line scored where the
// run first generated it, a line scored with the white space before it, and what the token of its largest entropy was.
// The scripts that take them, fault-line.mjs and rule-lines.mjs, choose the lines as they do without them: only the
// values of a line change.

import { byClass, contentsOf, largest, likeOf, linesOfText, peakOf, placedIn, shown } from "./code-lines.mjs";
import { languageOf, stringsIn } from "./languages.mjs";
import { generatedWithTop, joinTokens } from "./records.mjs";
import { checkGenerated } from "./soundness.mjs";

/** The options of the two scripts, and the scores of a line in an exploration. */
export const EXPLORATIONS = ["first-production", "with-lead", "peaks"];
export const SCORES = ["entropy", "surprisal", "margin", "ratio"];
/** A line whose comparison text is shorter is not searched for. */
export const LEAST_SEARCHED = 12;

/** The classes of the looks at lines, the strings, and `other`: white space and paths outside a string. */
const PEAK_CLASSES = ["names", "numbers", "keywords", "punctuation", "string", "other"];
const PHASES = ["thinking", "text", "tool_call"];

/** The score of a line by a signal, larger for more doubt: a small margin is doubt. Null when the line has none. */
export const scoreBy = (line, signal) => (signal !== "margin" ? line[signal] : line.margin === null ? null : -line.margin);

/** The ways of scoring that the options ask for, by the names they have in an output. */
export const waysOf = (options) => [
  ["whole_write", options.peaks], ["first_production", options["first-production"]], ["with_lead", options["with-lead"]],
  ["first_production_with_lead", options["first-production"] && options["with-lead"]],
].filter(([, asked]) => asked).map(([name]) => name);

/** How far the favourite was ahead of the second, and the drawn token behind the favourite. Null without two alternatives. */
const marginOf = ({ top = [] }) => (top.length > 1 ? top[0].logprob - top[1].logprob : null);
const ratioOf = ({ rank, logprob, top }) => (rank > 1 ? top[0].logprob - logprob : 0);

/** The largest values of some tokens, and the smallest margin. */
function valuesIn(tokens) {
  const margins = tokens.map(marginOf).filter((margin) => margin !== null);
  return { ...largest(tokens), margin: margins.length ? Math.min(...margins) : null, ratio: Math.max(...tokens.map((token) => (token.top?.length ? ratioOf(token) : 0))) };
}

const isWord = (char = "") => /[\p{L}\p{N}_]/u.test(char);
const decoded = (text) => Buffer.from(text, "latin1").toString();
/** Whether the character at a byte of a text begins a word or goes on with one; null for a token without a visible character. */
function wordAt(text, { at, visible }) {
  if (!visible) return null;
  const inside = (byte) => (text.charCodeAt(byte) & 0xc0) === 0x80;
  let first = at;
  while (first > 0 && inside(first)) first--;
  let before = first - 1;
  while (before > 0 && inside(before)) before--;
  const own = [...decoded(text.slice(first, first + 4))][0];
  const last = first < at ? own : first > 0 ? decoded(text.slice(before, first)) : "";
  return isWord(own) && isWord(last) ? "continues" : "begins";
}

/** The figures of a line over some of its tokens; `strings` are the places of the string literals in `text`. */
function figuresOf(tokens, text, strings) {
  const peak = peakOf(tokens);
  const inString = peak.visible && strings.some(([from, to]) => peak.at >= from && peak.at < to);
  return {
    ...valuesIn(tokens), classes: byClass(tokens, valuesIn), off_favourite: tokens.some(({ rank }) => rank > 1), impossible: tokens.some((token) => checkGenerated(token).length > 0),
    peak: { ...shown(peak), class: inString ? "string" : peak.class ?? "other", word: wordAt(text, peak), margin: marginOf(peak), ratio: peak.top?.length ? ratioOf(peak) : null },
  };
}

/** The scored tokens of each line, by its number from 0, and the tokens of white space alone that stand before its first visible one: `{scored, lead}`. */
function byLine(placed) {
  const lines = new Map();
  let blank = [];
  for (const token of placed) {
    const visible = /\S/.test(Buffer.from(token.bytes).toString("latin1"));
    if (!visible) {
      blank.push({ ...token, visible });
      continue;
    }
    if (!lines.has(token.line)) lines.set(token.line, { scored: [], lead: blank });
    blank = [];
    if (token.scored) lines.get(token.line).scored.push({ ...token, visible });
  }
  return lines;
}

/** The figures of a line with and without its lead. */
const bothOf = ({ scored, lead }, text, strings) => ({ plain: figuresOf(scored, text, strings), lead: figuresOf([...lead, ...scored], text, strings) });
const placesOfLines = (text, at) => text.split("\n").map((own) => { const begin = at; at += own.length + 1; return { begin, own }; });

/**
 * Where a run first generated a line with each of some comparison texts: a map from the text to `{request, agent, phase,
 * begin, figures}`, with `begin` a byte of the joined tokens of that phase of the request. The requests are searched in
 * their order, and the text of each phase is split into lines. A line without a scored token is passed over.
 */
function firstProductions(run, wanted) {
  const { language } = run.task;
  const { tail } = languageOf(language);
  const found = new Map();
  for (const request of run.requests) {
    if (found.size === wanted.size) break;
    const here = new Map();
    const generated = generatedWithTop(request);
    for (const phase of PHASES) {
      // The keywords of a language are told apart inside a call alone; a line of code in the reasoning has them too.
      const tokens = generated.flatMap((token, order) => (token.phase === phase ? [{ ...token, phase: "tool_call", order }] : []));
      const { bytes, starts } = joinTokens(tokens);
      const text = bytes.toString("latin1");
      const hits = placesOfLines(text, 0).map((place, line) => ({ ...place, line, like: likeOf(decoded(place.own), tail) })).filter(({ like }) => wanted.has(like) && !found.has(like));
      if (!hits.length) continue;
      const lines = byLine(placedIn({ text, from: 0, to: text.length, tokens, starts }, language));
      for (const { begin, own, line, like } of hits) {
        const placed = lines.get(line);
        if (!placed?.scored.length || here.get(like)?.order <= placed.scored[0].order) continue;
        here.set(like, { order: placed.scored[0].order, phase, begin, own, placed, text });
      }
    }
    for (const [like, { phase, begin, own, placed, text }] of here) {
      // A line alone: the quotes of the prose around it would open strings. The code of Pong is JavaScript.
      const strings = stringsIn(own, language === "html" ? "javascript" : language).map(([from, to]) => [begin + from, begin + to]);
      found.set(like, { request: request.n, agent: request.agent ?? null, phase, begin, figures: bothOf(placed, text, strings) });
    }
  }
  return found;
}

/**
 * The whole writes of a run as `writesOf` gives them, without their values: `{request, lines}`, where a line of code with
 * scored tokens has `values`, its figures by way of scoring, and with `first` its `first_production`: `{where, searched,
 * request, agent, phase}`. `where` is `whole_write` when the line is scored there today, `same_write` when a line above
 * it in the same write has the same text, and `earlier` for any other place.
 */
function exploredWrites(run, first) {
  const { language } = run.task;
  const writes = contentsOf(run).map((write) => {
    const placed = byLine(placedIn(write, language));
    const strings = stringsIn(write.text.slice(write.from, write.to), language).map(([from, to]) => [write.from + from, write.from + to]);
    const begins = placesOfLines(write.text.slice(write.from, write.to), write.from);
    const lines = linesOfText(write.content, language).map((line, index) => {
      const own = placed.get(index);
      return { ...line, begin: begins[index].begin, figures: line.code && own?.scored.length ? bothOf(own, write.text, strings) : null };
    });
    return { request: write.request, from: write.from, to: write.to, lines };
  });
  const searched = ({ figures, like }) => figures !== null && like.length >= LEAST_SEARCHED;
  const found = first ? firstProductions(run, new Set(writes.flatMap(({ lines }) => lines.filter(searched).map(({ like }) => like)))) : new Map();
  return writes.map(({ request, from, to, lines }) => ({
    request,
    lines: lines.map((line) => {
      if (!line.figures) return {};
      const values = { whole_write: line.figures.plain, with_lead: line.figures.lead };
      if (!first) return { values };
      const at = searched(line) ? found.get(line.like) : undefined;
      const inThisWrite = at?.request === request && at.phase === "tool_call" && at.begin >= from && at.begin < to;
      const own = !at || (inThisWrite && at.begin === line.begin);
      const figures = own ? line.figures : at.figures;
      const place = own ? { request, agent: run.byNumber.get(request).agent ?? null, phase: "tool_call" } : { request: at.request, agent: at.agent, phase: at.phase };
      return {
        values: { ...values, first_production: figures.plain, first_production_with_lead: figures.lead },
        first_production: { where: own ? "whole_write" : inThisWrite ? "same_write" : "earlier", searched: searched(line), ...place },
      };
    }),
  }));
}

/**
 * A reader of whole writes in the place of `writesOf`, by way of scoring: `as(way)(run)` gives the writes of `writesOf`
 * with the values of each line scored in that way. What a run generated is read once. How many tokens a line has, which
 * chooses its like lines, stays that of the whole write.
 */
export function exploredBy(writesOf, options) {
  const known = new Map();
  const read = (run) => {
    if (!known.has(run)) {
      const explored = exploredWrites(run, options["first-production"] === true);
      known.set(run, writesOf(run).map((write, at) => ({ ...write, lines: write.lines.map((line, index) => ({ ...line, ...explored[at].lines[index] })) })));
    }
    return known.get(run);
  };
  const as = (way) => (run) => read(run).map((write) => ({ ...write, lines: write.lines.map((line) => (line.values ? { ...line, ...line.values[way] } : line)) }));
  return { read, as };
}

/** What the lines of an exploration have beside the values of a look; nothing for the lines of `writesOf`. */
export const exploredOf = ({ values, first_production: first, margin, ratio, peak }) => (values ? { margin, ratio, peak, values, ...(first ? { first_production: first } : {}) } : {});

/** The values that an output shows of a line, by way of scoring: today's, and those asked for. */
const shownValues = (values, ways) => Object.fromEntries(["whole_write", ...ways.filter((way) => way !== "whole_write")].map((way) => {
  const { classes, impossible, ...own } = values[way];
  return [way, { ...own, ...(impossible ? { impossible } : {}) }];
}));
const shownLine = ({ values, first_production: first }, ways) => ({ ...(first ? { first_production: first } : {}), values: shownValues(values, ways) });

/** The row of an event line, whose `about` says which it is, with its like lines. */
export const rowOf = (about, event, likeLines, ways) => ({ ...about, ...shownLine(event, ways), like_lines: likeLines.map((line) => ({ number: line.number, ...shownLine(line, ways) })) });

/** Of the events `{run, request, peak, controls}` and of their like lines, each line once: what the tokens of largest entropy were. */
export function peaksOf(events) {
  const count = (peaks) => {
    const of = (names, nameOf) => Object.fromEntries(names.map((name) => [name, peaks.filter((peak) => nameOf(peak) === name).length]));
    return {
      lines: peaks.length, class: of(PEAK_CLASSES, (peak) => peak.class), word: of(["begins", "continues", "none"], ({ word }) => word ?? "none"),
      rank: of(["favourite", "another"], ({ rank }) => (rank === 1 ? "favourite" : "another")),
    };
  };
  const controls = new Map(events.flatMap(({ run, request, controls: own }) => own.map((line) => [`${run}:${request}:${line.number}`, line.peak])));
  return { events: count(events.map(({ peak }) => peak)), like_lines: count([...controls.values()]) };
}

/** How many lines of code of the first whole write of a run were searched for, and how many of them it generated earlier, by phase. */
export function producedOf(writes) {
  if (!writes.length) return null;
  const lines = writes[0].lines.filter((line) => line.first_production?.searched).map((line) => line.first_production);
  const earlier = lines.filter(({ where }) => where === "earlier");
  return {
    request: writes[0].request, lines: lines.length, earlier: earlier.length, by_phase: Object.fromEntries(PHASES.map((name) => [name, earlier.filter(({ phase }) => phase === name).length])),
    same_write: lines.filter(({ where }) => where === "same_write").length,
  };
}
