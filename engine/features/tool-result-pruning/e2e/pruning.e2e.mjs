// The tool-result-pruning feature through the public API: head and tail kept, old results cleared, the minimum
// worth clearing, protected tools, the paired replacement and the original kept in the log, each moment a prune runs
// at, a request over the size limit, the smallest and largest values, and an agent's own options.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { CORE, contextOptions, recordsOf, smallAgent, typesOf } from "../../compaction-strategy/e2e/helpers.mjs";
import { CLEARED, PRUNE_MARKER } from "../rules.mjs";

/** The features this file's harnesses mount: pruning runs when compaction's triggers call it. */
const FEATURES = [...CORE, "tool-result-pruning"];

/** A text file of `chars` characters in lines of 50, named by `word`. */
const page = (word, chars) => Array.from({ length: Math.ceil(chars / 50) }, (_, index) => `${word} ${String(index).padStart(4, "0")} ${"z".repeat(38)}\n`).join("").slice(0, chars);

/** Pruning options over the harness's defaults (no pruning at all), merged with the context options. */
const options = (pruning = {}, own = {}, features = FEATURES) =>
  contextOptions({ "tool-result-pruning": { pruneToolResults: "off", pruneWhen: "underPressure", pruneThresholdChars: 8192, pruneHeadChars: 4096, pruneTailChars: 1024, pruneProtectTokens: 0, pruneMinFreedTokens: 0, ...pruning }, ...own }, features);

/** The prunes recorded in the lead's session. */
const prunes = (h) => recordsOf(h, "tool-result-pruning");

/** The texts of the tool results the lead's last request carried, by call order. */
const lastResults = (h) => toolResults(h.requests().at(-1)).map((result) => result.text);

/** The tool results of a session's log, each version in order: `{ seq, callId, text }`. */
const loggedResults = (h) =>
  h.sessionEvents(h.node.session).filter((event) => event.type === "tool/result").map((event) => ({ seq: event.seq, callId: event.data.message.toolCallId ?? event.data.callId, text: event.data.message.content.map((block) => block.text ?? "").join("") }));

/** A harness whose lead reads each file in one turn per file, then answers one more message, under some options. */
async function turnsOfReads(t, files, { pruning, own, agent = {}, features = FEATURES, agentOptions, more = [] } = {}) {
  const names = Object.keys(files);
  const h = await harness(t, {
    features,
    agents: [smallAgent({ tools: ["read"], contextWindow: 100000, ...agent })],
    files,
    options: options(pruning, own, features),
    ...(agentOptions ? { agentOptions } : {}),
    script: [...names.flatMap((name) => [call("read", { file_path: name }), say(`Read ${name}.`)]), say("Nothing else."), ...more],
  });
  for (const name of names) await h.send(`Read ${name}.`);
  // A last turn, whose request shows what the prunes at the end of the earlier turns did.
  await h.send("Anything else?");
  return h;
}

test("headTail under pressure cuts results over the threshold to head, marker, and tail before any compaction, and leaves the turns alone", async (t) => {
  covers(t, "tool-result-pruning#head-tail", "tool-result-pruning#under-pressure", "tool-result-pruning.pruneToolResults:headTail", "tool-result-pruning.pruneWhen:underPressure", "tool-result-pruning.pruneThresholdChars:typical", "tool-result-pruning.pruneHeadChars:typical", "tool-result-pruning.pruneTailChars:typical", "preset:deepseek");
  const files = { "a.txt": page("alpha", 10000), "b.txt": page("bravo", 5000), "c.txt": page("charlie", 20000) };
  const h = await harness(t, {
    features: FEATURES,
    preset: "deepseek",
    agents: [smallAgent({ tools: ["read"], contextWindow: 8000 })],
    files,
    options: contextOptions({ "compaction-strategy": { compactionStrategy: "rolling" } }, FEATURES),
    script: [call("read", { file_path: "a.txt" }), call("read", { file_path: "b.txt" }), call("read", { file_path: "c.txt" }), say("All read.")],
  });
  await h.send("Read the three files.");
  const [prune] = prunes(h);
  assert.equal(prune.mode, "headTail");
  assert.equal(prune.reason, "pressure");
  assert.deepEqual([prune.threshold, prune.head, prune.tail], [8192, 4096, 1024]);
  // The originals, as the tools returned them.
  const originals = loggedResults(h).slice(0, 3).map((result) => result.text);
  const [a, b, c] = lastResults(h);
  assert.equal(a, originals[0].slice(0, 4096) + PRUNE_MARKER + originals[0].slice(-1024));
  assert.equal(b, originals[1]);
  assert.equal(c, originals[2].slice(0, 4096) + PRUNE_MARKER + originals[2].slice(-1024));
  // Below the threshold again: no turn was dropped.
  assert.equal(recordsOf(h, "compaction-strategy").length, 0);
});

test("below the threshold underPressure prunes nothing", async (t) => {
  covers(t, "tool-result-pruning#under-pressure");
  const h = await turnsOfReads(t, { "a.txt": page("alpha", 10000) }, { pruning: { pruneToolResults: "headTail" } });
  assert.equal(prunes(h).length, 0);
  assert.ok(!lastResults(h)[0].includes(PRUNE_MARKER));
});

test("each pruned result is one prune price and one tool/result replacing it, the call stays paired, and the log keeps the original", async (t) => {
  covers(t, "tool-result-pruning#paired-replace", "tool-result-pruning#original-kept");
  const h = await turnsOfReads(t, { "a.txt": page("alpha", 3000) }, { pruning: { pruneToolResults: "headTail", pruneWhen: "everyTurn", pruneThresholdChars: 500, pruneHeadChars: 100, pruneTailChars: 100 } });
  const types = typesOf(h);
  const at = types.lastIndexOf("compaction/prune");
  assert.equal(types[at + 1], "tool/result");
  const events = h.sessionEvents(h.node.session);
  const replacement = events.findLast((event) => event.type === "tool/result");
  const prune = events.findLast((event) => event.type === "compaction/prune");
  assert.deepEqual(replacement.surfaceOp, { op: "replace", startSeq: prune.data.shadowedSeqs[0], endSeq: prune.data.shadowedSeqs[0] });
  const [original, pruned] = loggedResults(h);
  assert.equal(original.callId, pruned.callId);
  assert.ok(!original.text.includes(PRUNE_MARKER), "the original stays whole in the log");
  assert.ok(pruned.text.includes(PRUNE_MARKER));
});

test("clearOld at the end of every turn clears results older than the last two user turns", async (t) => {
  covers(t, "tool-result-pruning#clear-old", "tool-result-pruning#every-turn", "tool-result-pruning.pruneToolResults:clearOld", "tool-result-pruning.pruneWhen:everyTurn", "tool-result-pruning.pruneProtectTokens:min", "tool-result-pruning.pruneMinFreedTokens:min");
  const files = { "a.txt": page("alpha", 2000), "b.txt": page("bravo", 2000), "c.txt": page("charlie", 2000), "d.txt": page("delta", 2000) };
  const h = await turnsOfReads(t, files, { pruning: { pruneToolResults: "clearOld", pruneWhen: "everyTurn" } });
  const [a, b, c, d] = lastResults(h);
  assert.equal(a, CLEARED);
  assert.equal(b, CLEARED);
  assert.match(c, /charlie/);
  assert.match(d, /delta/);
  assert.ok(prunes(h).every((record) => record.reason === "turn-end"));
});

test("clearOld keeps the newest pruneProtectTokens of tool output", async (t) => {
  covers(t, "tool-result-pruning.pruneProtectTokens:typical");
  const files = { "a.txt": page("alpha", 2400), "b.txt": page("bravo", 2400), "c.txt": page("charlie", 2400), "d.txt": page("delta", 2400) };
  const h = await turnsOfReads(t, files, { pruning: { pruneToolResults: "clearOld", pruneWhen: "everyTurn", pruneProtectTokens: 1000 } });
  const [a, b] = lastResults(h);
  assert.equal(a, CLEARED);
  assert.match(b, /bravo/, "the newest prunable result fits the protected tokens");
});

test("clearOld changes nothing when no more than pruneMinFreedTokens would be freed", async (t) => {
  covers(t, "tool-result-pruning#clear-old-minimum", "tool-result-pruning.pruneMinFreedTokens:typical");
  const files = { "a.txt": page("alpha", 2000), "b.txt": page("bravo", 2000), "c.txt": page("charlie", 2000) };
  const h = await turnsOfReads(t, files, { pruning: { pruneToolResults: "clearOld", pruneWhen: "everyTurn", pruneMinFreedTokens: 100000 } });
  assert.equal(prunes(h).length, 0);
  assert.match(lastResults(h)[0], /alpha/);
});

test("a result of a protected tool is never cleared", async (t) => {
  covers(t, "tool-result-pruning#protected-tools");
  const features = [...FEATURES, "agent-definition", "swarm-shared-state"];
  const value = "v".repeat(3000);
  const h = await harness(t, {
    features,
    agents: [smallAgent({ tools: ["memory_write", "memory_read"], contextWindow: 100000 })],
    options: options({ pruneToolResults: "clearOld", pruneWhen: "everyTurn" }, {}, features),
    script: [call("memory_write", { key: "notes", value }), call("memory_read", { key: "notes" }), say("Noted."), say("Two."), say("Three."), say("Four.")],
  });
  for (const text of ["Remember.", "Two.", "Three.", "Four."]) await h.send(text);
  const [written, read] = lastResults(h);
  assert.equal(written, CLEARED);
  assert.equal(read, value);
});

test("afterCompaction prunes after a compaction, not before it", async (t) => {
  covers(t, "tool-result-pruning#after-compaction", "tool-result-pruning.pruneWhen:afterCompaction");
  const features = [...FEATURES, "rolling-drop"];
  const h = await harness(t, {
    features,
    agents: [smallAgent({ tools: ["read"] })],
    files: { "a.txt": page("alpha", 2400) },
    options: options({ pruneToolResults: "headTail", pruneWhen: "afterCompaction", pruneThresholdChars: 500, pruneHeadChars: 100, pruneTailChars: 100 }, { "compaction-strategy": { compactionStrategy: "rolling" } }, features),
    script: [say("One."), say("Two."), say("Three."), call("read", { file_path: "a.txt" }), say("Read.")],
  });
  for (const word of ["first", "second", "third"]) await h.send(`${word} ${"x".repeat(1600)}`);
  await h.send("Read a.txt.");
  const types = typesOf(h);
  const compaction = types.indexOf("plugin:littlewhale/compaction-strategy");
  const prune = types.indexOf("plugin:littlewhale/tool-result-pruning");
  assert.ok(compaction >= 0, "a compaction ran");
  assert.ok(prune > compaction, "the prune followed it");
  assert.ok(lastResults(h)[0].includes(PRUNE_MARKER));
});

test("a request over maxRequestBytes is pruned instead of compacted; with pruning off it is compacted", async (t) => {
  covers(t, "tool-result-pruning#payload", "tool-result-pruning.pruneToolResults:off");
  const features = [...FEATURES, "rolling-drop"];
  const run = (pruneToolResults) =>
    turnsOfReads(t, { "a.txt": page("alpha", 6000) }, {
      features,
      pruning: { pruneToolResults, pruneThresholdChars: 1000, pruneHeadChars: 100, pruneTailChars: 100 },
      own: { "compaction-triggers": { maxRequestBytes: 4000 }, "compaction-strategy": { compactionStrategy: "rolling" } },
    });
  const pruned = await run("headTail");
  assert.equal(prunes(pruned)[0].reason, "payload");
  assert.ok(!recordsOf(pruned, "compaction-strategy").some((record) => record.reason === "payload"));
  const off = await run("off");
  assert.equal(prunes(off).length, 0);
  assert.ok(recordsOf(off, "compaction-strategy").some((record) => record.reason === "payload"));
});

test("the smallest head-and-tail values leave only the marker", async (t) => {
  covers(t, "tool-result-pruning.pruneThresholdChars:min", "tool-result-pruning.pruneHeadChars:min", "tool-result-pruning.pruneTailChars:min");
  const h = await turnsOfReads(t, { "a.txt": page("alpha", 2000) }, { pruning: { pruneToolResults: "headTail", pruneWhen: "everyTurn", pruneThresholdChars: 1, pruneHeadChars: 0, pruneTailChars: 0 } });
  assert.equal(lastResults(h)[0], PRUNE_MARKER);
});

test("the largest values are accepted, and then nothing is pruned", async (t) => {
  covers(t, "tool-result-pruning.pruneThresholdChars:max", "tool-result-pruning.pruneHeadChars:max", "tool-result-pruning.pruneTailChars:max", "tool-result-pruning.pruneProtectTokens:max", "tool-result-pruning.pruneMinFreedTokens:max");
  const files = { "a.txt": page("alpha", 2000), "b.txt": page("bravo", 2000), "c.txt": page("charlie", 2000) };
  const head = await turnsOfReads(t, files, { pruning: { pruneToolResults: "headTail", pruneWhen: "everyTurn", pruneThresholdChars: 10000000, pruneHeadChars: 10000000, pruneTailChars: 10000000 } });
  const clear = await turnsOfReads(t, files, { pruning: { pruneToolResults: "clearOld", pruneWhen: "everyTurn", pruneProtectTokens: 1000000, pruneMinFreedTokens: 1000000 } });
  for (const h of [head, clear]) {
    assert.equal(prunes(h).length, 0);
    assert.match(lastResults(h)[0], /alpha/);
  }
});

test("an agent's own head-and-tail options override the harness's", async (t) => {
  covers(t, "tool-result-pruning.pruneToolResults:per-agent", "tool-result-pruning.pruneWhen:per-agent", "tool-result-pruning.pruneThresholdChars:per-agent", "tool-result-pruning.pruneHeadChars:per-agent", "tool-result-pruning.pruneTailChars:per-agent");
  const h = await turnsOfReads(t, { "a.txt": page("alpha", 3000) }, {
    pruning: { pruneToolResults: "off" },
    agentOptions: { lead: { "tool-result-pruning": { pruneToolResults: "headTail", pruneWhen: "everyTurn", pruneThresholdChars: 600, pruneHeadChars: 50, pruneTailChars: 70 } } },
  });
  const [record] = prunes(h);
  assert.deepEqual([record.mode, record.when, record.threshold, record.head, record.tail], ["headTail", "everyTurn", 600, 50, 70]);
  const [original] = loggedResults(h);
  assert.equal(lastResults(h)[0], original.text.slice(0, 50) + PRUNE_MARKER + original.text.slice(-70));
});

test("an agent's own clearing options override the harness's", async (t) => {
  covers(t, "tool-result-pruning.pruneProtectTokens:per-agent", "tool-result-pruning.pruneMinFreedTokens:per-agent");
  const files = { "a.txt": page("alpha", 2000), "b.txt": page("bravo", 2000), "c.txt": page("charlie", 2000) };
  const h = await turnsOfReads(t, files, {
    pruning: { pruneToolResults: "clearOld", pruneWhen: "everyTurn", pruneProtectTokens: 1000000, pruneMinFreedTokens: 1000000 },
    agentOptions: { lead: { "tool-result-pruning": { pruneProtectTokens: 3, pruneMinFreedTokens: 1 } } },
  });
  const [record] = prunes(h);
  assert.deepEqual([record.protectTokens, record.minFreed], [3, 1]);
  assert.equal(lastResults(h)[0], CLEARED);
});

test("a session pruned at the end of a turn is continued by a restarted node, with the pruned results", async (t) => {
  covers(t, "tool-result-pruning#paired-replace");
  const files = { "a.txt": page("alpha", 2000), "b.txt": page("bravo", 2000), "c.txt": page("charlie", 2000) };
  const h = await turnsOfReads(t, files, { pruning: { pruneToolResults: "clearOld", pruneWhen: "everyTurn" }, more: [say("Continued.")] });
  const session = h.node.session;
  await h.node.close();
  const again = await h.open({ session });
  const answer = await again.send("Go on.");
  assert.equal(answer.error, false, answer.text);
  assert.equal(lastResults(h)[0], CLEARED);
});
