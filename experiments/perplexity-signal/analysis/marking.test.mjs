// The blind side: the bundle, the marks, their match and their freeze.

import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { blocksOf, writeBundle } from "./blind-bundle.mjs";
import { faultsOf, freeze, matchAnnotators, readFrozen } from "./events.mjs";
import { generatedOf, openBatch, openRun, promptOf, readLines, writeLines } from "./records.mjs";
import { resolveMarks } from "./resolve-marks.mjs";
import { writeBatch } from "./testing/synthetic.mjs";

const folder = mkdtempSync(join(tmpdir(), "marking-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const batch = join(folder, "batch");
writeBatch(batch, { variant: "few", runs: 2 });
const [run] = openBatch(batch);

const filesOf = (root) => readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name)).sort();
const everything = (root) => filesOf(root).map((file) => `${file.slice(root.length)}\n${readFileSync(file, "utf8")}`).join("\n");

test("no value and no name of a value reaches the blind bundle", () => {
  symlinkSync(join(run.folder, "requests"), join(run.folder, "environment", "link"));
  writeBundle(run, join(folder, "bundle"));
  const text = everything(join(folder, "bundle"));
  assert.doesNotMatch(text, /logprob|entropy|margin|\brank\b|surprisal|probabilit|alternative|lwie|"top"|"bytes"/i);
  const numbers = new Set();
  const collect = (value, key) => {
    if (typeof value === "number" && !Number.isInteger(value)) numbers.add(String(value).slice(0, 7));
    else if (value && typeof value === "object") for (const [name, inner] of Object.entries(value)) collect(inner, name);
  };
  for (const request of run.requests) for (const name of ["generated.jsonl", "prompt.jsonl"]) collect(readLines(join(request.folder, name)));
  assert.ok(numbers.size > 1000);
  for (const number of numbers) assert.ok(!text.includes(number), number);
  assert.doesNotMatch(text, /~\d/, "an alternative the model did not choose");
});

test("the blind bundle is the same, byte for byte, when every value is another", () => {
  const other = join(folder, "other");
  writeBatch(other, { variant: "few", runs: 1 });
  for (const request of openRun(join(other, "run-1")).requests) {
    for (const name of ["generated.jsonl", "prompt.jsonl"]) {
      writeLines(join(request.folder, name), readLines(join(request.folder, name)).map((token) => ({ ...token, logprob: -9, rank: 7, entropy: 8, margin: 6, ...(token.top && { top: [] }) })));
    }
    const response = join(request.folder, "response.sse");
    writeFileSync(response, readFileSync(response, "utf8").replace(/"(logprob|lwie_\w+)":[-\d.e]+/g, '"$1":-5'));
  }
  writeBundle(openRun(join(other, "run-1")), join(folder, "other-bundle"));
  assert.equal(everything(join(folder, "other-bundle")), everything(join(folder, "bundle")));
});

test("the bundle shows each message and each reply once, and the files", () => {
  const text = everything(join(folder, "bundle"));
  for (const request of run.requests) {
    const thinking = request.n < run.requests.length ? run.requests[request.n].body.messages.at(-3).reasoning_content : "";
    if (thinking) assert.equal(text.split(thinking).length, 2);
  }
  assert.equal(text.split(run.requests[0].body.messages[0].content).length, 2);
  assert.ok(filesOf(join(folder, "bundle")).some((file) => file.endsWith("files/game/pong.html")));
  assert.ok(!filesOf(join(folder, "bundle")).some((file) => file.includes("link")));
});

test("a reply without token records is shown from its raw response, and cannot be marked", () => {
  const cut = join(folder, "cut");
  writeBatch(cut, { variant: "few", runs: 1 });
  rmSync(join(cut, "run-1", "requests", "0002", "generated.jsonl"));
  const cutRun = openRun(join(cut, "run-1"));
  const blocks = blocksOf(cutRun.requests[1]);
  assert.ok(blocks.some((block) => block.id === "0002:text" && /^I write the/.test(block.text)));
  assert.throws(() => resolveMarks(cutRun, [{ block: "0002:text", quote: "write", type: "drift", reason: "r" }], "ana"), /no token records/);
});

const textOf = (tokens) => Buffer.concat(tokens.map((token) => Buffer.from(token.bytes))).toString();
const resolve = (mark) => resolveMarks(run, [{ type: "defect", reason: "r", ...mark }], "ana")[0];

test("a quote of a reply becomes the tokens that carry it", () => {
  const block = blocksOf(run.requests[0]).find((other) => other.id === "0001:tool_call");
  const line = block.text.split("\n").find((text) => /^ {2}let /.test(text));
  const event = resolve({ block: block.id, quote: line, occurrence: 1, first_wrong: "=" });
  const tokens = generatedOf(run.requests[0]);
  // The line starts inside the token of the newline and its indent.
  assert.equal(textOf(tokens.slice(event.start, event.end)), `\n${line}`);
  assert.equal(textOf([tokens[event.first_wrong]]), "=");
  assert.equal(event.side, "generated");
});

test("a quote of a tool result becomes the positions the model read it at", () => {
  const request = run.requests[1];
  const message = request.body.messages.at(-1);
  const block = `0002:read:${request.body.messages.length - 1}`;
  const whole = resolve({ block });
  const positions = (event) => textOf(promptOf(request).filter((token) => token.position >= event.start && token.position < event.end));
  assert.equal(positions(whole), message.content);
  assert.equal(whole.side, "read");
  const word = message.content.split(" ")[1];
  assert.equal(positions(resolve({ block, quote: word, occurrence: 1 })).trim(), word);
});

test("a tool result read in a request that was not replayed is found in the later one that was", () => {
  const last = join(folder, "last-only");
  writeBatch(last, { variant: "few", runs: 1 });
  for (const n of ["0001", "0002", "0003"]) rmSync(join(last, "run-1", "requests", n, "prompt.jsonl"));
  const index = run.requests[1].body.messages.length - 1;
  const [event] = resolveMarks(openRun(join(last, "run-1")), [{ block: `0002:read:${index}`, type: "bad_call", reason: "r" }], "ana");
  assert.equal(event.request, 4);
  const { request, ...here } = resolve({ block: `0002:read:${index}`, type: "bad_call" });
  assert.deepEqual({ start: event.start, end: event.end }, { start: here.start, end: here.end });
});

test("a long mark runs from its quote to the text it ends with", () => {
  const event = resolve({ block: "0001:tool_call", quote: "<!DOCTYPE", through: "<html>" });
  assert.match(textOf(generatedOf(run.requests[0]).slice(event.start, event.end)), /^<!DOCTYPE html>\n<html>$/);
});

test("a mark that is not certain is refused", () => {
  assert.throws(() => resolve({ block: "0001:tool_call", quote: "let" }), /name the occurrence/);
  assert.throws(() => resolve({ block: "0001:tool_call", quote: "not there" }), /not in the block/);
  assert.throws(() => resolve({ block: "0009:text", quote: "x" }), /no block/);
  assert.throws(() => resolve({ block: "0001:text", quote: "write", occurence: 1 }), /unknown field/);
});

const event = (more) => ({ run: "run-1", request: 1, agent: "builder", side: "generated", start: 10, end: 20, first_wrong: null, type: "drift", reason: "r", annotator: "ana", ...more });

test("each fault of an event is found", () => {
  assert.deepEqual(faultsOf(run, [event()]), []);
  const fault = (more, pattern) => assert.match(faultsOf(run, [event(more)]).join("\n"), pattern);
  fault({ type: "other" }, /unknown type/);
  fault({ request: 99 }, /no request/);
  fault({ agent: "scout" }, /of agent builder/);
  fault({ end: 1e6 }, /not within/);
  fault({ end: 10 }, /not within/);
  fault({ side: "read", start: 0 }, /not within 1-/);
  fault({ first_wrong: 20 }, /outside the span/);
  fault({ reason: "" }, /empty/);
  fault({ note: 1 }, /unknown field/);
});

test("overlapping events of two annotators agree, one to one, and the rest are disputed", () => {
  const ben = (more) => event({ annotator: "ben", ...more });
  const { agreed, disputed } = matchAnnotators(
    [event({ first_wrong: 14 }), event({ start: 40, end: 50 }), event({ start: 100, end: 110 })],
    [ben({ start: 12, end: 25, first_wrong: 13 }), ben({ start: 20, end: 22 }), ben({ start: 45, end: 60, type: "loop" }), ben({ start: 100, end: 110, request: 2 })],
  );
  assert.equal(agreed.length, 2);
  assert.deepEqual([agreed[0].start, agreed[0].end, agreed[0].anchor, agreed[0].outer], [12, 20, 13, { start: 10, end: 25 }]);
  assert.deepEqual([agreed[1].start, agreed[1].end, agreed[1].anchor, agreed[1].types], [45, 50, 45, ["drift", "loop"]]);
  assert.deepEqual(disputed.map(({ start, request }) => [request, start]), [[1, 100], [1, 20], [2, 100]]);
});

test("spans that only touch do not overlap, and an equal type is matched first", () => {
  assert.equal(matchAnnotators([event()], [event({ start: 20, end: 30 })]).agreed.length, 0);
  const { agreed } = matchAnnotators([event({ type: "loop" })], [event({ start: 10, end: 20 }), event({ start: 18, end: 20, type: "loop" })]);
  assert.deepEqual([agreed.length, agreed[0].types, agreed[0].start], [1, ["loop"], 18]);
});

test("the markings are refused without a freeze and after any change to them", () => {
  const markings = join(batch, "markings");
  const runs = openBatch(batch);
  assert.throws(() => readFrozen(runs, markings), /not frozen/);
  freeze(runs, markings);
  assert.ok(readFrozen(runs, markings).agreed.length);
  assert.throws(() => freeze(runs, markings), /already frozen/);
  writeFileSync(join(markings, "added.txt"), "x");
  assert.throws(() => readFrozen(runs, markings), /changed after the freeze: added.txt/);
  rmSync(join(markings, "added.txt"));
  const file = join(markings, "run-1.ana.events.jsonl");
  const before = readFileSync(file);
  appendFileSync(file, "\n");
  assert.throws(() => readFrozen(runs, markings), /changed after the freeze: run-1.ana/);
  writeFileSync(file, before);
  readFrozen(runs, markings);
  rmSync(file);
  assert.throws(() => readFrozen(runs, markings), /changed after the freeze/);
});

test("markings of one annotator only are not frozen", () => {
  const alone = join(folder, "alone");
  writeBatch(alone, { variant: "few", runs: 1 });
  rmSync(join(alone, "markings", "run-1.ben.events.jsonl"));
  assert.throws(() => freeze(openBatch(alone), join(alone, "markings")), /two annotators/);
});
