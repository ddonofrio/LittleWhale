// Synthetic recordings in the recorder's format (contract.md, section 4), with the markings of two annotators, for the
// tests. The same seed writes the same values. Variants: `effect`, a difference planted at every kind of event;
// `none`, the same events over values that know nothing of them; `few`, the planted difference with a few events only.

import { join } from "node:path";
import { requestFolder, write, writeJson, writeLines } from "../records.mjs";
import { random } from "../stats.mjs";

const WORDS = "ball paddle score wall speed canvas draw loop key move check file game left right width height angle reset start stop frame player point color text update value line center".split(" ");
const PIECES = /<\/?tool_call>|<\/?think>|<\|\w+\|>| ?[A-Za-z_]+|\d|\n *|[^\w\s]|\s/g;
const CLOSING = /<!DOCTYPE html>|<\/[a-z]+>/g;

const vocabulary = new Map();
const idOf = (text) => vocabulary.get(text) ?? (vocabulary.set(text, vocabulary.size + 100), vocabulary.size + 99);

/** A distribution whose favourite has probability `best`: each next of four has half of what is left, a thousand share the rest. */
function distribution(best) {
  const probabilities = [best];
  let left = 1 - best;
  for (let rank = 2; rank <= 5; rank++) probabilities.push((left /= 2));
  const entropy = -probabilities.reduce((sum, p) => sum + p * Math.log(p), 0) - left * Math.log(left / 1000);
  return { probabilities, entropy, margin: Math.log(probabilities[0] / probabilities[1]) };
}

const record = (text, best, rank) => {
  const { probabilities, entropy, margin } = distribution(best);
  return { text, logprob: Math.log(probabilities[rank - 1]), rank, entropy, margin, probabilities };
};

export function writeBatch(folder, { seed = 1, variant = "effect", runs = 3 } = {}) {
  writeJson(join(folder, "manifest.json"), { synthetic: true, seed, variant });
  for (let number = 1; number <= runs; number++) writeRun(folder, `run-${number}`, random(`${seed}:${variant}:${number}`), variant);
}

function writeRun(batch, name, next, variant) {
  const folder = join(batch, name);
  const effect = variant !== "none";
  const pick = (list) => list[Math.floor(next() * list.length)];
  const between = (low, high) => low + Math.floor(next() * (high - low + 1));
  const sentence = (count) => Array.from({ length: count }, () => pick(WORDS)).join(" ");
  const drawn = (best) => { let rank = 1; let u = next() - best; for (let p = (1 - best) / 2; u > 0 && rank < 5; p /= 2) { rank++; u -= p; } return rank; };
  const index = [];
  const events = { ana: [], ben: [] };
  const mark = (annotators, event) => {
    if (annotators.includes("ana")) events.ana.push({ run: name, ...event, annotator: "ana" });
    if (annotators.includes("ben")) events.ben.push({ run: name, ...event, end: event.end - event.start > 3 ? event.end - 1 : event.end, annotator: "ben" });
  };

  /** Read text: ordinary, or as surprising as an error the agent did not expect. */
  const read = (text, surprising = false) => text.match(PIECES).map((piece) => (surprising ? { ...record(piece, 0.6, 5), rank: 400, logprob: -5 - next() } : (() => { const best = 0.4 + 0.59 * next(); return record(piece, best, drawn(best)); })()));

  const conversations = variant === "few" ? 1 : 5;
  for (let conversation = 0; conversation < conversations; conversation++) {
    const agent = conversation % 2 ? "checker" : "builder";
    const messages = [{ role: "system", content: `You are the ${agent}. ${sentence(20)}.` }, { role: "user", content: `Write Pong. ${sentence(10)}.` }];
    const stream = [...read(`<|im_start|>system\n${messages[0].content}<|im_end|>\n<|im_start|>user\n${messages[1].content}<|im_end|>\n`)];
    let previous = null;
    for (let step = 0; step < 4; step++) {
      const n = index.length + 1;
      if (previous) {
        stream.push(...read("\n<|im_start|>user"));
        for (const call of previous.calls) {
          const failed = next() < 0.5;
          const content = failed ? `Error: ${sentence(12)}` : `Done: ${sentence(between(8, 30))}`;
          messages.push({ role: "tool", tool_call_id: call.id, content });
          stream.push(...read("\n<tool_response>\n"));
          const start = stream.length;
          stream.push(...read(content, failed && effect));
          if (failed) mark(["ana", "ben"], { request: n, agent, side: "read", start, end: stream.length, first_wrong: null, type: "bad_call", reason: "The tool failed" });
          stream.push(...read("\n</tool_response>"));
        }
        stream.push(...read("<|im_end|>\n"));
      }
      stream.push(...read("<|im_start|>assistant\n<think>\n"));
      const prompt = [...stream];

      const thought = sentence(600);
      const answer = `I write the ${pick(WORDS)} now.`;
      const lines = Array.from({ length: 50 }, () => pick([
        () => `  let ${pick(WORDS)}${between(1, 9)} = ${pick(WORDS)} + ${between(1, 9)};`,
        () => `  ${pick(WORDS)}.${pick(WORDS)}(${pick(WORDS)}, ${between(1, 9)});`,
        () => `  <div>${pick(WORDS)}</div>`,
      ])());
      const page = ["<!DOCTYPE html>", "<html>", ...lines, "</html>"].join("\n");
      const command = `cat ${pick(WORDS)}.html`;
      const callText = `<tool_call>\n<function=write>\n<parameter=path>\ngame/pong.html\n</parameter>\n<parameter=content>\n${page}\n</parameter>\n</function>\n</tool_call>\n<tool_call>\n<function=bash>\n<parameter=command>\n${command}\n</parameter>\n</function>\n</tool_call>`;

      const parts = [["thinking", `${thought}\n</think>\n\n`], ["text", `${answer}\n\n`], ["tool_call", callText], ["end", "<|im_end|>"]];
      const tokens = parts.flatMap(([phase, text]) => {
        const closing = [...text.matchAll(CLOSING)].map((match) => [match.index, match.index + match[0].length]);
        let at = 0;
        return text.match(PIECES).map((piece) => {
          const from = at;
          at += piece.length;
          return { piece, phase, boilerplate: closing.some(([start, end]) => from >= start && from < end) };
        });
      });
      const planned = new Array(tokens.length).fill(null);
      const mine = [];
      // Two stretches of the thought, in either order, so that no kind of event has a place of its own.
      const places = next() < 0.5 ? [between(70, 200), between(300, 450)] : [between(300, 450), between(70, 200)];
      if (next() < 0.7) mine.push({ start: places[0], end: places[0] + 8, first_wrong: places[0] + 2, type: pick(["bad_call", "false_belief", "drift"]), reason: "The file is not there" });
      if (next() < 0.7) mine.push({ start: places[1], end: places[1] + 90, first_wrong: null, type: "loop", reason: "The same words again" });
      const line = between(8, 45);
      const code = tokens.findIndex((token, at) => token.phase === "tool_call" && token.piece === "!" && tokens[at + 1].piece === "DOCTYPE") - 1;
      let start = code;
      for (let seen = 0; seen < line; start++) if (tokens[start].piece.startsWith("\n")) seen++;
      let end = start;
      while (!tokens[end].piece.startsWith("\n")) end++;
      mine.push({ start, end, first_wrong: start, type: "defect", reason: "The ball does not bounce" });
      if (effect) {
        for (const event of mine) {
          if (event.type === "loop") for (let at = event.start; at < event.end; at++) planned[at] = [0.9999, 1];
          else if (event.type === "defect") {
            for (let at = event.start; at < event.end; at++) planned[at] = [0.4 + 0.1 * next(), 5];
            for (const back of [3, 11, 25]) planned[event.start - back] = [0.94, 2];
          } else for (let at = event.first_wrong - 63; at <= event.first_wrong; at++) planned[at] = next() < 0.6 ? [0.35 + 0.1 * next(), 5] : [0.95, 1];
        }
      }
      const generated = tokens.map(({ piece, phase, boilerplate }, at) => {
        let [best, rank] = planned[at] ?? [];
        if (!best) {
          const free = at === 0 || tokens[at - 1].piece.trim() === "let";
          best = boilerplate ? 0.999 : free ? 0.4 : /\w/.test(piece) ? 0.4 + 0.599 * Math.sqrt(next()) : 0.92 + 0.0799 * next();
          rank = boilerplate || (effect && best > 0.85) ? 1 : drawn(best);
        }
        return { ...record(piece, best, rank), phase };
      });
      for (const event of mine) mark(["ana", "ben"], { request: n, agent, side: "generated", ...event });
      const firstText = tokens.findIndex((token) => token.phase === "text");
      if (step === 0) mark(["ana"], { request: n, agent, side: "generated", start: firstText, end: firstText + 3, first_wrong: null, type: "recovery", reason: "It starts over" });

      const calls = [{ id: `call-${n}-1`, function: { name: "write", arguments: JSON.stringify({ path: "game/pong.html", content: page }) } }, { id: `call-${n}-2`, function: { name: "bash", arguments: JSON.stringify({ command }) } }].map((call) => ({ ...call, type: "function" }));
      const line_ = { n, at: "2026-12-31T00:00:00.000Z", path: "/v1/chat/completions", status: 200, agent, tools: ["write", "bash"], messages: messages.length, extends: previous?.n ?? null, seed: 100000 + n, prompt_tokens: prompt.length, completion_tokens: generated.length, finish_reason: "tool_calls" };
      writeRequest(join(folder, "requests", requestFolder(n)), { messages, prompt, generated, thought, answer, calls, line: line_ });
      index.push(line_);
      messages.push({ role: "assistant", content: answer, reasoning_content: thought, tool_calls: calls });
      stream.push(...generated.map((token) => ({ ...token, logprob: Math.min(0, token.logprob + 0.02 * (next() - 0.5)) })));
      previous = { n, calls };
      if (step === 3) write(join(folder, "environment", "game", "pong.html"), page);
    }
  }
  writeJson(join(folder, "run.json"), { seed: 1, outcome: "answered", requests: index.length, failed_checks: [] });
  writeLines(join(folder, "requests.jsonl"), index);
  for (const [annotator, list] of Object.entries(events)) writeLines(join(batch, "markings", `${name}.${annotator}.events.jsonl`), list);
}

function writeRequest(folder, { messages, prompt, generated, thought, answer, calls, line }) {
  const bytes = (text) => [...Buffer.from(text)];
  const alternatives = (token) => token.probabilities.map((p, index) => {
    const text = index === token.rank - 1 ? token.text : `~${index}`;
    return { id: idOf(text), token: text, bytes: bytes(text), logprob: Math.log(p) };
  });
  const records = generated.map((token, i) => ({ i, id: idOf(token.text), position: prompt.length + i, token: token.text, bytes: bytes(token.text), logprob: token.logprob, rank: token.rank, entropy: token.entropy, margin: token.margin, phase: token.phase, top: alternatives(token) }));
  writeJson(join(folder, "request.json"), { model: "omnicoder-9b", messages, logprobs: true, top_logprobs: 20 });
  writeLines(join(folder, "generated.jsonl"), records);
  writeLines(join(folder, "prompt.jsonl"), prompt.map((token, position) => ({ position, id: idOf(token.text), text: token.text, bytes: bytes(token.text), logprob: token.logprob, rank: token.rank, entropy: token.entropy, margin: token.margin })).slice(1));
  writeJson(join(folder, "meta.json"), { status: 200, aborted: false, finish_reason: line.finish_reason, usage: { prompt_tokens: line.prompt_tokens, completion_tokens: line.completion_tokens } });
  const chunk = (delta, more = {}) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, ...more }] })}\n\n`;
  write(join(folder, "response.sse"), [
    chunk({ reasoning_content: thought }), chunk({ content: answer }), chunk({ tool_calls: calls }),
    chunk({}, { logprobs: { content: records.map((r) => ({ token: r.token, logprob: r.logprob, lwie_entropy: r.entropy, lwie_margin: r.margin, lwie_rank: r.rank })) } }),
    chunk({}, { finish_reason: "tool_calls" }), "data: [DONE]\n\n",
  ].join(""));
}
