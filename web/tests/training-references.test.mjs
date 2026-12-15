// The reference library (web/training-references.mjs): an entry written from a training's reference with nothing of
// the machine, read and checked, refused with a sentence when it is malformed, listed the person's first, and found
// for a problem or not, with the reason. Every model, path and training here is made up.
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { NOT_KEPT, copyReference, listReferences, outsideNote, outsideTools, readReference, referenceFor, withoutProvider, writeReference } from "../training-references.mjs";
import { traceText } from "../trainer.mjs";

const WORKFLOW = "11111111-1111-4111-8111-111111111111";
const AGENT = "44444444-4444-4444-8444-444444444444";
const PRINT = "a".repeat(64);
const READING = "b".repeat(64);

const record = (more = {}) => ({
  workflow: { id: WORKFLOW, name: "Notes" },
  agentId: AGENT,
  problemSet: "notes",
  problem: { dir: "rain", name: "Rain", print: PRINT },
  arrives: { on: "message" },
  reading: READING,
  madeBy: { key: "acme\nlarge-1", modelId: "large-1", name: "Large One", vendor: "acme", effort: null },
  measuredAt: "2026-12-15T10:34:00.000Z",
  ...more,
});

let home;
let root;
before(async () => {
  home = await mkdtemp(join(tmpdir(), "littlewhale-references-"));
  root = await mkdtemp(join(tmpdir(), "littlewhale-references-root-"));
});
after(async () => {
  await rm(home, { recursive: true, force: true });
  await rm(root, { recursive: true, force: true });
});

/**
 * A training's reference/<problem>/ as a run leaves it, its texts naming the run's folder, the home and the person's
 * home folder, with a cost in its numbers and its trace, its scratch, logs and definitions.
 */
async function madeReference(training) {
  const reference = join(training, "reference", "rain");
  await mkdir(reference, { recursive: true });
  await writeFile(join(reference, "matters.json"), JSON.stringify([{ text: "It says it rains.", in1: true, in2: true }]));
  for (const run of ["1", "2"]) {
    const folder = join(reference, run);
    const work = join(folder, "work");
    await mkdir(join(folder, "files", "notes"), { recursive: true });
    await mkdir(join(work, ".git"), { recursive: true });
    await mkdir(join(folder, "home", "boards"), { recursive: true });
    await writeFile(join(work, "notes.md"), "It rains.");
    await writeFile(join(folder, "home", "boards", "state.json"), "{}");
    await writeFile(join(folder, "output.md"), `# Answer\nWritten in ${work}/notes.md.\n`);
    await writeFile(join(folder, "files", "notes", "rain.md"), `See ${await realpath(work)}/notes.md and ${homedir()}/elsewhere.\n`);
    await writeFile(join(folder, "files", "picture.bin"), Buffer.from([0, 1, 2, 3]));
    await writeFile(join(folder, "stats.json"), JSON.stringify({ calls: 3, cost: { cost: 1.25, tokens: { input: 4 } } }));
    await writeFile(join(folder, "failures.json"), JSON.stringify([{ tool: "read", arguments: `{"path":"${work}/missing.md"}`, error: "no such file", kind: "error" }]));
    await writeFile(
      join(folder, "trace.jsonl"),
      [
        { sessionId: "s1", type: "tool/call", data: { name: "read", arguments: `{"path":"${work}/notes.md"}` } },
        { sessionId: "s1", type: "plugin:littlewhale/cost-accounting", data: { kind: "request", tokens: { input: 4 }, cost: 0.04, costFrom: "catalog" } },
        { sessionId: "s1", type: "system/message", data: { text: `The home is ${home}.` } },
      ].map((event) => `${JSON.stringify(event)}\n`).join(""),
    );
    await writeFile(join(folder, "run.json"), JSON.stringify({ messages: [{ text: `Work in ${work}.` }] }));
    await writeFile(join(folder, "definition.json"), JSON.stringify({ home }));
  }
  return reference;
}

/** Every file of a folder, path → text. */
async function allFiles(folder) {
  const files = new Map();
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) files.set(join(entry.parentPath, entry.name).slice(folder.length + 1), await readFile(join(entry.parentPath, entry.name), "utf8"));
  }
  return files;
}

test("what the trainer writes to a person's library holds nothing of the machine: no path, no cost, no scratch", async () => {
  const training = join(home, "trainings", "77777777-7777-4777-8777-777777777777");
  const reference = await madeReference(training);
  const entry = await writeReference(home, reference, record());
  assert.equal(entry, join(home, "references", WORKFLOW, "notes", "rain"));
  const files = await allFiles(entry);
  assert.deepEqual([...files.keys()].sort(), [
    "1/failures.json", "1/files/notes/rain.md", "1/files/picture.bin", "1/output.md", "1/run.json", "1/stats.json", "1/trace.jsonl",
    "2/failures.json", "2/files/notes/rain.md", "2/files/picture.bin", "2/output.md", "2/stats.json",
    "matters.json", "record.json",
  ]);
  const user = homedir();
  for (const [path, text] of files) {
    if (path.endsWith(".bin")) continue;
    for (const local of [home, await realpath(home), user, training, "/work/.git"]) assert.ok(!text.includes(local), `${path} holds ${local}`);
    assert.doesNotMatch(text, /"cost(From)?":\s*[^n\s]/, `${path} holds a cost`);
  }
  assert.equal(files.get("1/output.md"), "# Answer\nWritten in <run>/work/notes.md.\n", "the run's folder is <run>");
  assert.equal(files.get("1/files/notes/rain.md"), "See <run>/work/notes.md and ~/elsewhere.\n", "the resolved folder too, and the person's home folder is ~");
  assert.deepEqual([...(await readFile(join(entry, "1", "files", "picture.bin")))], [0, 1, 2, 3], "a binary file is kept as it is");
  assert.deepEqual(JSON.parse(files.get("1/stats.json")), { calls: 3, cost: null });
  assert.deepEqual(JSON.parse(files.get("1/trace.jsonl").split("\n")[1]).data, { kind: "request", tokens: { input: 4 } });
  assert.match(files.get("1/trace.jsonl"), /The home is <home>\./);
  assert.equal((await readReference(entry)).problem, undefined, "the entry reads");
});

test("an entry is written whole over the one of its workflow and problem", async () => {
  const training = join(home, "trainings", "88888888-8888-4888-8888-888888888888");
  const reference = await madeReference(training);
  await writeReference(home, reference, record({ measuredAt: "2026-12-15T11:00:00.000Z" }));
  await writeReference(home, reference, record({ measuredAt: "2026-12-15T12:00:00.000Z" }));
  assert.deepEqual(await readdir(join(home, "references", WORKFLOW, "notes")), ["rain"]);
  assert.equal((await readReference(join(home, "references", WORKFLOW, "notes", "rain"))).record.measuredAt, "2026-12-15T12:00:00.000Z");
  await assert.rejects(writeReference(home, reference, record({ madeBy: { ...record().madeBy, providerId: "p1" } })), /madeBy has no field providerId/, "a record naming a provider is refused");
});

test("a malformed entry is refused with a sentence that says what is wrong", async () => {
  const training = join(home, "trainings", "99999999-9999-4999-8999-999999999999");
  const reference = await madeReference(training);
  const good = await writeReference(home, reference, record({ problemSet: "broken" }));
  const cases = [
    [async (dir) => rm(join(dir, "record.json")), "record.json is missing"],
    [async (dir) => writeFile(join(dir, "record.json"), "{"), "record.json does not read as JSON"],
    [async (dir) => writeFile(join(dir, "record.json"), JSON.stringify(record({ reading: "short" }))), "record.json: reading is the print of what the reference read in the place"],
    [async (dir) => writeFile(join(dir, "matters.json"), "[]"), "matters.json is a list of matters, at least one"],
    [async (dir) => writeFile(join(dir, "matters.json"), JSON.stringify([{ text: "x" }])), "matters.json: matter 1 is {text, in1, in2}"],
    [async (dir) => rm(join(dir, "1", "trace.jsonl")), "1/trace.jsonl is missing: run 1 keeps output.md, stats.json, failures.json, trace.jsonl, run.json"],
    [async (dir) => writeFile(join(dir, "2", "trace.jsonl"), ""), "2/trace.jsonl is there: run 2 is kept for the measure, without its trace"],
    [async (dir) => writeFile(join(dir, "2", "failures.json"), "{}"), "2/failures.json does not read as a list"],
  ];
  for (const [spoil, sentence] of cases) {
    await writeReference(home, reference, record({ problemSet: "broken" }));
    await spoil(good);
    assert.equal((await readReference(good)).problem, sentence);
  }
  const listed = (await listReferences(home, root)).find((entry) => entry.dir === good);
  assert.equal(listed.problem, cases.at(-1)[1], "a malformed entry is listed with what is wrong with it");
  assert.equal(listed.record, undefined, "and is never taken");
});

test("a problem's reference: the person's entry first, then LittleWhale's, else why it is measured", async () => {
  const fresh = await mkdtemp(join(tmpdir(), "littlewhale-references-find-"));
  const library = await mkdtemp(join(tmpdir(), "littlewhale-references-library-"));
  try {
    const reference = await madeReference(join(fresh, "trainings", "77777777-7777-4777-8777-777777777777"));
    const wanted = { workflowId: WORKFLOW, problemSet: "notes", problem: "rain", print: PRINT, arrives: { on: "message" }, reading: READING };
    assert.deepEqual(await referenceFor(fresh, wanted, library), { measure: "none" });
    const own = await writeReference(fresh, reference, record());
    const maker = join(fresh, "maker");
    await writeReference(maker, reference, record({ measuredAt: "2026-12-01T00:00:00.000Z" }));
    await cp(join(maker, "references"), join(library, "references", "littlewhale"), { recursive: true });
    const found = await referenceFor(fresh, wanted, library);
    assert.equal(found.entry.library, "own");
    assert.equal(found.entry.dir, own);
    await rm(own, { recursive: true });
    assert.equal((await referenceFor(fresh, wanted, library)).entry.library, "littlewhale", "LittleWhale's when the person has none");
    assert.deepEqual(await referenceFor(fresh, { ...wanted, reading: "c".repeat(64) }, library), { measure: "texts" });
    assert.deepEqual(await referenceFor(fresh, { ...wanted, print: "d".repeat(64) }, library), { measure: "problem" });
    assert.deepEqual(await referenceFor(fresh, { ...wanted, arrives: { on: "board", board: "b", column: "c", type: "t" } }, library), { measure: "problem" });
    assert.deepEqual(await referenceFor(fresh, { ...wanted, workflowId: "11111111-1111-4111-8111-222222222222" }, library), { measure: "none" }, "another workflow");
    const into = join(fresh, "taken");
    await copyReference(join(library, "references", "littlewhale", WORKFLOW, "notes", "rain"), into);
    assert.deepEqual((await readdir(into)).sort(), ["1", "2", "matters.json"], "taking an entry is a copy of its matters and runs");
  } finally {
    await rm(fresh, { recursive: true, force: true });
    await rm(library, { recursive: true, force: true });
  }
});

test("what a web tool brought from outside is not kept: its result, and every repeat of it, become a note", async () => {
  const outside = await outsideTools();
  assert.ok(outside.has("web_fetch") && outside.has("web_search"), "the tool library's web tools");
  assert.ok(!outside.has("read") && !outside.has("bash"));
  const page = `<html>${"A page someone else wrote. ".repeat(20)}</html>`;
  const call = (id, name, args) => ({ sessionId: "s1", type: "tool/call", data: { callId: id, name, arguments: JSON.stringify(args) } });
  const result = (id, text, isError = false) => ({ sessionId: "s1", type: "tool/result", data: { message: { role: "tool", toolCallId: id, isError, content: [{ type: "text", text }] }, meta: { url: "https://example.org/page" } } });
  const events = [
    call("c1", "web_fetch", { url: "https://example.org/page" }),
    result("c1", page),
    call("c2", "web_search", { queries: ["pointer lock", "walk with keys"] }),
    result("c2", "Error: Search failed: rate limited.", true),
    call("c3", "web_search", { query: "pointer lock" }),
    result("c3", "1. A result someone else wrote."),
    call("c4", "read", { path: "notes.md" }),
    result("c4", "Our own notes."),
    { sessionId: "s1", type: "compaction/record", data: { summary: `Earlier: ${page} and more.` } },
  ];
  const training = join(home, "trainings", "66666666-6666-4666-8666-666666666666");
  const reference = await madeReference(training);
  await writeFile(join(reference, "1", "trace.jsonl"), events.map((event) => `${JSON.stringify(event)}\n`).join(""));
  const entry = await writeReference(home, reference, record({ problemSet: "web" }));
  const kept = (await readFile(join(entry, "1", "trace.jsonl"), "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  const fetched = outsideNote("web_fetch", JSON.stringify({ url: "https://example.org/page" }), page.length);
  assert.equal(fetched, `Not kept: this web_fetch call, for https://example.org/page, brought ${page.length} characters from outside the project. That text is its owner's, so a reference keeps only this note.`);
  assert.deepEqual(kept[1].data.message.content, [{ type: "text", text: fetched }]);
  assert.deepEqual(kept[1].data.meta, { url: "https://example.org/page" }, "what the call was for stays");
  assert.equal(kept[3].data.message.content[0].text, "Error: Search failed: rate limited.", "an error brought nothing from outside: it stays");
  assert.equal(kept[5].data.message.content[0].text, outsideNote("web_search", JSON.stringify({ query: "pointer lock" }), 31));
  assert.match(kept[5].data.message.content[0].text, /^Not kept: this web_search call, for the search "pointer lock", brought 31 characters/);
  assert.equal(kept[7].data.message.content[0].text, "Our own notes.", "a tool that reads the project is kept");
  assert.equal(kept[8].data.summary, `Earlier: ${fetched} and more.`, "a repeat of the text elsewhere in the trace becomes the note too");
  assert.ok(!JSON.stringify(kept).includes("someone else wrote. A page"));
  assert.ok(kept[1].data.message.content[0].text.startsWith(NOT_KEPT));
});

test("what only the provider can use is not kept: replay state, signatures, response and request ids; the readable parts stay", async () => {
  const replay = { kind: "anthropic", version: 1, api: "messages", provider: "invented", model: "invented-large", response: { responseId: "msg_0123", prefixDigest: "d1g3st", stopReason: "tool_use" }, blocks: [{ thinkingSignature: "c2lnbmF0dXJl" }, { encryptedContent: "ZW5j", redacted: "cmVk" }] };
  const message = {
    role: "assistant",
    id: "m-1",
    source: { kind: "model", provider: "invented", model: "invented-large", replayState: replay },
    content: [{ type: "reasoning", text: "I should read the notes." }, { type: "text", text: "Reading." }, { type: "tool-call", id: "toolu_abc", name: "read", arguments: "{\"path\":\"notes.md\"}" }],
  };
  const events = [
    { sessionId: "s1", type: "littlewhale/agent", data: { name: "Lead" } },
    { sessionId: "s1", type: "step/start", data: { turn: 1, step: 1 } },
    {
      sessionId: "s1",
      type: "assistant/message",
      data: {
        message,
        stream: [
          { type: "chunk", chunk: { type: "tool-call-delta", index: 2, id: "toolu_abc", argumentsDelta: "{}" } },
          { type: "chunk", chunk: { type: "usage", usage: { input: 4, output: 9 } } },
          { type: "chunk", chunk: { type: "finish", reason: "tool-calls", replayState: replay } },
        ],
      },
    },
    { sessionId: "s1", type: "tool/call", data: { callId: "toolu_abc", name: "read", arguments: "{\"path\":\"notes.md\"}" } },
    { sessionId: "s1", type: "tool/result", data: { message: { role: "tool", toolCallId: "toolu_abc", source: { kind: "tool", callId: "toolu_abc" }, isError: false, content: [{ type: "text", text: "It rains." }] } } },
    { sessionId: "s1", type: "turn/end", data: { reason: { kind: "error", error: { message: "Overloaded.", code: "OVERLOADED", status: 529, requestId: "req_987" } } } },
  ];
  const kept = withoutProvider(structuredClone(events));
  const text = JSON.stringify(kept);
  for (const gone of ["replayState", "msg_0123", "d1g3st", "c2lnbmF0dXJl", "ZW5j", "cmVk", "req_987", "toolu_abc", "requestId", "Signature", "encrypted", "prefixDigest", "responseId"]) assert.ok(!text.includes(gone), `${gone} is gone`);
  const kept1 = kept[2].data.message;
  assert.deepEqual(kept1.source, { kind: "model", provider: "invented", model: "invented-large" }, "the provider and model the message names stay");
  assert.deepEqual(kept1.content.map((block) => block.text ?? block.name), ["I should read the notes.", "Reading.", "read"]);
  assert.equal(kept1.content[2].id, "call-1", "a provider's call id becomes call-<n>");
  assert.equal(kept[2].data.stream[0].chunk.id, "call-1");
  assert.deepEqual(kept[2].data.stream[1].chunk.usage, { input: 4, output: 9 }, "the usage stays");
  assert.deepEqual(kept[2].data.stream[2].chunk, { type: "finish", reason: "tool-calls" });
  assert.equal(kept[3].data.callId, "call-1");
  assert.equal(kept[4].data.message.toolCallId, "call-1", "a call is still paired with its result");
  assert.equal(kept[4].data.message.source.callId, "call-1");
  assert.deepEqual(kept[5].data.reason.error, { message: "Overloaded.", code: "OVERLOADED", status: 529 });
  assert.equal(traceText(kept), traceText(events), "the trace reads for the adjuster as it did");
});
