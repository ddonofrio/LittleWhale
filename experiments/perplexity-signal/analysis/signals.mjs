// Step 2 of the procedure: the signals of each token and their summaries. A script, no model.

import { join } from "node:path";
import { languageOf } from "./languages.mjs";
import { openTask, optionsOf, taskAbout } from "./options.mjs";
import { generatedOf, joinTokens, locateMessages, newMessages, parametersOf, promptOf, replayOf, runScript, segmentsOf, toolOf, writeJson, writeLines } from "./records.mjs";
import { mean, median, quantile } from "./stats.mjs";

/** The parameters the procedure leaves open, written into every output. Entropy and surprisal are in nats. */
export const SIGNALS = {
  quantile: 0.9, // the "upper quantile"
  doubt_entropy: 1, // doubt: the entropy is at least this
  unlucky_entropy: 0.5, // unlucky draw: the entropy is at most this, and the token is not the favourite
  low_confidence_surprisal: Math.LN2, // a low-confidence token: the model gave it less than one half
  windows: [16, 64, 256],
  low_run_window: 64, // abnormally low surprisal: a window of this many tokens whose mean is within ...
  low_run_quantile: 0.05, // ... this lowest share of the windows of the same run, agent and phase
};

const TAGS = /<\/?(?:tool_call|think|function|parameter)\b[=>]?/g;
/** Two names joined by a slash, or a file name with a known ending; not the slash of a closing tag. */
const PATHS = /(?<![<\w./~-])[\w.~-]*(?:\/[\w.~-]+)+|\b[\w-]+\.(?:html|js|mjs|css|json|md|txt|py|ts|png|sh)\b/g;

/**
 * The class of each token of a reply: `word` (identifier or string content), `number`, `path`, `syntax` (punctuation,
 * the tags of a call, and the language's keywords inside a call) or `whitespace`.
 */
export function classesOf(tokens, language) {
  const { keywords } = languageOf(language);
  const { bytes, starts } = joinTokens(tokens);
  const text = bytes.toString("latin1"); // one character per byte, so an offset is a byte
  const cover = (pattern) => {
    const covered = new Uint8Array(text.length + 1);
    for (const match of text.matchAll(pattern)) covered.fill(1, match.index, match.index + match[0].length);
    return covered;
  };
  const tags = cover(TAGS);
  const paths = cover(PATHS);
  return tokens.map((token, index) => {
    const own = text.slice(starts[index], starts[index + 1]);
    const core = starts[index] + Math.max(0, own.search(/\S/));
    if (!own.trim()) return own ? "whitespace" : "syntax";
    if (tags[core]) return "syntax";
    if (paths[core]) return "path";
    if (/[A-Za-z_\x80-\xff]/.test(own)) return token.phase === "tool_call" && keywords.has(own.trim()) ? "syntax" : "word";
    return /\d/.test(own) ? "number" : "syntax";
  });
}

/** The two groups the procedure compares within: what the text is about, against syntax and whitespace. */
export const groupOf = (name) => (name === "syntax" || name === "whitespace" ? "form" : "content");

export function annotate(tokens, parameters, language) {
  const classes = classesOf(tokens, language);
  return tokens.map((token, i) => ({
    i, surprisal: -token.logprob || 0, entropy: token.entropy, margin: token.margin, rank: token.rank, phase: token.phase, class: classes[i], group: groupOf(classes[i]),
    doubt: token.entropy >= parameters.doubt_entropy, unlucky: token.entropy <= parameters.unlucky_entropy && token.rank > 1,
  }));
}

export function summary(rows, parameters) {
  const of = (name) => {
    const values = rows.map((row) => row[name]);
    return { [`${name}_mean`]: mean(values), [`${name}_quantile`]: quantile(values, parameters.quantile), [`${name}_max`]: quantile(values, 1) };
  };
  return { tokens: rows.length, ...of("surprisal"), ...of("entropy"), low_confidence: rows.filter((row) => row.surprisal > parameters.low_confidence_surprisal).length };
}

/** The tool results a run read, each where it was first read, with its tokens: `{request, source, message, tool, rows}`. */
export function toolResults(run) {
  const results = [];
  const seen = new Set();
  for (const request of run.requests) {
    const added = newMessages(request).filter(({ message }) => message.role === "tool" && !seen.has(`${request.agent}:${message.tool_call_id}:${message.content}`));
    if (!added.length) continue;
    const source = replayOf(run, request);
    const tokens = source ? promptOf(source) : [];
    const joined = joinTokens(tokens);
    const places = source ? locateMessages(source.body.messages, joined) : new Map();
    for (const { index, message } of added) {
      seen.add(`${request.agent}:${message.tool_call_id}:${message.content}`);
      const place = places.get(index);
      const span = place && joined.span(place.from, place.to);
      const rows = span ? tokens.slice(span.start, span.end).map((token) => ({ ...token, surprisal: -token.logprob || 0 })) : null;
      results.push({ request, source, message: index, tool: toolOf(request, message), rows });
    }
  }
  return results;
}

/** The stretches where windows of the run's own lowest surprisal lie, joined; one list per series of surprisals. */
export function lowRuns(series, { low_run_window: size, low_run_quantile: share }) {
  const means = series.map((values) => {
    const windows = [];
    let sum = 0;
    values.forEach((value, index) => {
      sum += value - (index >= size ? values[index - size] : 0);
      if (index >= size - 1) windows.push(Math.max(0, sum / size));
    });
    return windows;
  });
  const limit = quantile(means.flat(), share);
  return means.map((windows, index) => {
    const runs = [];
    windows.forEach((value, start) => {
      if (value > limit + 1e-12) return;
      if (runs.length && start <= runs.at(-1).end) runs.at(-1).end = start + size;
      else runs.push({ start, end: start + size });
    });
    return runs.map((run) => ({ ...run, surprisal_mean: mean(series[index].slice(run.start, run.end)) }));
  });
}

/** The per-reply summaries by phase of a run. */
export const replySummaries = (run, parameters) => run.requests.flatMap((request) => {
  const rows = annotate(generatedOf(request), parameters);
  return [...new Set(rows.map((row) => row.phase))].filter((phase) => phase !== "end")
    .map((phase) => ({ request: request.n, agent: request.agent, phase, ...summary(rows.filter((row) => row.phase === phase), parameters) }));
});

export const resultSummaries = (run, parameters) => toolResults(run).map(({ request, source, message, tool, rows }) => ({
  request: request.n, agent: request.agent, message, tool, tokens: rows?.length ?? 0,
  ...(rows && {
    replay: source.n, start: rows[0].position, end: rows.at(-1).position + 1,
    surprisal_mean: mean(rows.map((row) => row.surprisal)), surprisal_quantile: quantile(rows.map((row) => row.surprisal), parameters.quantile),
    rank_median: median(rows.map((row) => row.rank)), rank_quantile: quantile(rows.map((row) => row.rank), parameters.quantile), rank_first_share: rows.filter((row) => row.rank === 1).length / rows.length,
  }),
  next_reply_entropy: generatedOf(request)[0]?.entropy ?? null,
}));

export function signalsOfRun(run, folder, parameters) {
  const out = (name) => join(folder, run.name, `${name}.jsonl`);
  const replies = run.requests.map((request) => ({ request, rows: annotate(generatedOf(request), parameters, run.task.language) }));
  const label = (request) => ({ request: request.n, agent: request.agent });
  const segments = replies.flatMap(({ request, rows }) => segmentsOf(rows).map((segment) => ({ request, phase: segment.phase, start: segment.start, rows: rows.slice(segment.start, segment.end) })));

  writeLines(out("tokens"), replies.flatMap(({ request, rows }) => rows.map((row) => ({ ...label(request), ...row }))));
  writeLines(out("windows"), segments.flatMap((segment) => parameters.windows.flatMap((size) =>
    Array.from({ length: Math.ceil(segment.rows.length / size) }, (_, index) => ({
      ...label(segment.request), phase: segment.phase, size, start: segment.start + index * size, ...summary(segment.rows.slice(index * size, (index + 1) * size), parameters),
    })))));
  writeLines(out("replies"), replySummaries(run, parameters));
  writeLines(out("tool-results"), resultSummaries(run, parameters));
  const groups = Map.groupBy(segments, (segment) => `${segment.request.agent}\n${segment.phase}`);
  writeLines(out("low-surprisal"), [...groups.values()].flatMap((group) =>
    lowRuns(group.map((segment) => segment.rows.map((row) => row.surprisal)), parameters).flatMap((runs, index) =>
      runs.map((low) => ({ ...label(group[index].request), phase: group[index].phase, start: group[index].start + low.start, end: group[index].start + low.end, surprisal_mean: low.surprisal_mean })))));
}

await runScript(import.meta.url, "[--task <code>] <batch> <signals folder> [--parameter value ...]", 2, (...args) => {
  const { rest, options } = optionsOf(args, ["task"]);
  const { places: [batch, folder], parameters } = parametersOf(rest, SIGNALS);
  const { runs, task } = openTask(batch, options.task);
  writeJson(join(folder, "parameters.json"), { ...taskAbout(task), ...parameters });
  for (const run of runs) signalsOfRun(run, folder, parameters);
});
