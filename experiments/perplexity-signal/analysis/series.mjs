// The descriptive look of step 3: the summaries of each reply along each run, with the events drawn on them. Data files
// and one page that needs nothing else. It draws no conclusion.

import { join } from "node:path";
import { TYPES, readFrozen } from "./events.mjs";
import { openBatch, parametersOf, runScript, write, writeJson, writeLines } from "./records.mjs";
import { SIGNALS, replySummaries, resultSummaries } from "./signals.mjs";

const PHASES = ["thinking", "text", "tool_call"];
const LEFT = 130;
const PLOT = 130;
const ROW = 16;
const escape = (text) => String(text).replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
const round = (value) => (value === null || value === undefined ? "" : value.toFixed(2));

/** A plot of one value per request: `points` are `{request, value, kind, title}`. */
function panel(title, points, xOf, width, top, eventful) {
  const most = Math.max(1e-9, ...points.map((point) => point.value));
  const yOf = (value) => top + PLOT - 10 - (value / most) * (PLOT - 35);
  const ticks = [0, most / 2, most].map((value) => `<line class="grid" x1="${LEFT}" x2="${width}" y1="${yOf(value)}" y2="${yOf(value)}"/><text x="${LEFT - 8}" y="${yOf(value) + 4}" text-anchor="end">${round(value)}</text>`);
  const lines = eventful.map((request) => `<line class="event" x1="${xOf(request)}" x2="${xOf(request)}" y1="${yOf(most)}" y2="${yOf(0)}"/>`);
  const dots = points.map((point) => `<circle class="${point.kind}" cx="${xOf(point.request)}" cy="${yOf(point.value)}" r="4"><title>${escape(point.title)}</title></circle>`);
  return `<text class="name" x="0" y="${top + 12}">${escape(title)}</text>${ticks.join("")}${lines.join("")}${dots.join("")}`;
}

function drawing(run, replies, results, events) {
  const requests = run.requests.map((request) => request.n);
  const step = Math.max(12, Math.min(40, 900 / requests.length));
  const width = LEFT + step * requests.length + 20;
  const xOf = (n) => LEFT + step * (requests.indexOf(n) + 0.5);
  const eventful = [...new Set(events.map((event) => event.request))];
  const point = (name) => (reply) => ({ request: reply.request, value: reply[name], kind: reply.phase, title: `Request ${reply.request}, ${reply.agent}, ${reply.phase}: ${round(reply[name])} over ${reply.tokens} tokens` });
  const parts = [
    panel("Entropy of each reply, upper quantile (nats)", replies.map(point("entropy_quantile")), xOf, width, 0, eventful),
    panel("Surprisal of each reply, upper quantile (nats)", replies.map(point("surprisal_quantile")), xOf, width, PLOT, eventful),
    panel("Surprisal of each tool result as read, mean (nats)", results.filter((result) => result.tokens).map((result) => ({ request: result.request, value: result.surprisal_mean, kind: "read", title: `Request ${result.request}, ${result.agent}, result of ${result.tool}: ${round(result.surprisal_mean)} over ${result.tokens} tokens` })), xOf, width, 2 * PLOT, eventful),
  ];
  let top = 3 * PLOT + 15;
  for (const type of Object.keys(TYPES)) {
    parts.push(`<text x="0" y="${top + 4}">${type.replace("_", " ")}</text>`);
    for (const event of events.filter((other) => other.type === type)) {
      parts.push(`<rect class="${event.agreed ? "agreed" : "disputed"}" x="${xOf(event.request) - 4}" y="${top - 4}" width="8" height="8"><title>${escape(`Request ${event.request}, ${event.side}, ${event.agreed ? "agreed" : "disputed"}: ${event.reason}`)}</title></rect>`);
    }
    top += ROW;
  }
  const every = Math.ceil(30 / step);
  parts.push(`<text x="0" y="${top + 4}">request</text>`, ...requests.filter((_, index) => index % every === 0).map((n) => `<text x="${xOf(n)}" y="${top + 4}" text-anchor="middle">${n}</text>`));
  return `<div class="wide"><svg width="${width}" height="${top + 12}" role="img" aria-label="Summaries of each reply of ${run.name}">${parts.join("")}</svg></div>`;
}

const table = (names, rows) => `<div class="wide"><table><tr>${names.map((name) => `<th>${escape(name)}</th>`).join("")}</tr>${rows.map((row) => `<tr>${names.map((name) => `<td>${escape(typeof row[name] === "number" && !Number.isInteger(row[name]) ? round(row[name]) : row[name] ?? "")}</td>`).join("")}</tr>`).join("")}</table></div>`;

const STYLE = `:root{color-scheme:light dark;--surface:#fff;--ink:#191919;--soft:#666;--grid:#e7e7e7;--one:#257de0;--two:#f47230;--three:#00b894}
@media(prefers-color-scheme:dark){:root{--surface:#191919;--ink:#efefef;--soft:#9c9c9c;--grid:#303030;--one:#338ced;--two:#e76624;--three:#00a888}}
body{background:var(--surface);color:var(--ink);font:14px/1.5 system-ui,sans-serif;margin:24px auto;max-width:1100px;padding:0 16px}
.wide{overflow-x:auto}svg text{fill:var(--soft);font-size:11px}svg .name{fill:var(--ink);font-size:12px}
.grid{stroke:var(--grid)}.event{stroke:var(--soft);stroke-dasharray:2 3}circle{stroke:var(--surface);stroke-width:1.5}
.thinking{fill:var(--one)}.text{fill:var(--two)}.tool_call{fill:var(--three)}.read,.agreed{fill:var(--ink)}.disputed{fill:var(--surface);stroke:var(--ink)}
.legend span{margin-right:18px}.legend svg{vertical-align:middle;margin-right:5px}table{border-collapse:collapse;font-size:12px}th,td{padding:2px 8px;text-align:right;border-bottom:1px solid var(--grid)}`;

export function writeSeries(runs, markings, folder, parameters = SIGNALS) {
  const events = [
    ...markings.agreed.flatMap((event) => event.types.map((type) => ({ ...event, type, agreed: true, reason: event.reasons.join(" / ") }))),
    ...markings.disputed.map((event) => ({ ...event, agreed: false })),
  ].map(({ run, request, agent, side, start, end, anchor, type, agreed, reason }) => ({ run, request, agent, side, start, end, anchor, type, agreed, reason }));
  const label = (run) => (row) => ({ run: run.name, ...row });
  const data = runs.map((run) => ({ run, replies: replySummaries(run, parameters).map(label(run)), results: resultSummaries(run, parameters).map(label(run)) }));
  writeJson(join(folder, "parameters.json"), parameters);
  writeLines(join(folder, "replies.jsonl"), data.flatMap(({ replies }) => replies));
  writeLines(join(folder, "tool-results.jsonl"), data.flatMap(({ results }) => results));
  writeLines(join(folder, "events.jsonl"), events);

  const key = (kind, text, shape = `<circle class="${kind}" cx="6" cy="6" r="4"/>`) => `<span><svg width="12" height="12">${shape}</svg>${text}</span>`;
  const square = (kind) => `<rect class="${kind}" x="2" y="2" width="8" height="8"/>`;
  const legend = `<p class="legend">${PHASES.map((phase) => key(phase, phase.replace("_", " "))).join("")}${key("read", "tool result")}${key("", "event both marked", square("agreed"))}${key("", "event one marked", square("disputed"))}</p>`;
  const sections = data.map(({ run, replies, results }) => `<h2>${escape(run.name)}</h2>${drawing(run, replies, results, events.filter((event) => event.run === run.name))}
<details><summary>The values</summary>${table(["request", "agent", "phase", "tokens", "entropy_mean", "entropy_quantile", "entropy_max", "surprisal_mean", "surprisal_quantile", "surprisal_max", "low_confidence"], replies)}</details>`);
  write(join(folder, "series.html"), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Uncertainty along each run</title><style>${STYLE}</style></head>
<body><h1>Uncertainty along each run</h1><p>Descriptive only: anything seen here is a lead for the next batch, seen after looking. The upper quantile is ${parameters.quantile}. A dotted line marks a request with an event. Point at a mark for its values.</p>${legend}${sections.join("\n")}</body></html>
`);
}

await runScript(import.meta.url, "<batch> <markings folder> <series folder> [--parameter value ...]", 3, (...args) => {
  const { places: [batch, markings, folder], parameters } = parametersOf(args, SIGNALS);
  const runs = openBatch(batch);
  writeSeries(runs, readFrozen(runs, markings), folder, parameters);
});
