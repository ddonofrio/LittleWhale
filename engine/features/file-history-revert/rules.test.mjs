import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ABSENT, lastAfter, lineage, planRevert, recordsOf, reportOf, revertTarget, sameSide, seedBoundary, settle, snapshotChanges, statusOf, tracked, turnsOf,
  unknownTurnText, walksInto,
} from "./rules.mjs";

const blob = (id) => ({ kind: "blob", blob: id, mode: 0o644 });
const entry = (key, id) => ({ key, kind: "blob", blob: id, mode: 0o644 });

test("history follows the environment's files but not the engine's own or git's", () => {
  assert.equal(tracked("src/a.ts"), true);
  assert.equal(tracked(".github/ci.yml"), true);
  assert.equal(tracked(".littlewhale/tool-output/lead/c.txt"), false);
  assert.equal(tracked(".git/HEAD"), false);
  assert.equal(tracked("../away"), false);
});

test("a walk skips dot folders and dependency trees", () => {
  assert.equal(walksInto("src"), true);
  assert.equal(walksInto(".cache"), false);
  assert.equal(walksInto("node_modules"), false);
  assert.equal(walksInto("__pycache__"), false);
});

test("a snapshot names the files to read again and the ones gone", () => {
  const state = { "a.txt": entry("1", "A"), "b.txt": entry("1", "B"), "c.txt": entry("1", "C") };
  assert.deepEqual(snapshotChanges(state, { "a.txt": "1", "b.txt": "2", "d.txt": "1" }), { read: ["b.txt", "d.txt"], gone: ["c.txt"] });
});

test("an incomplete snapshot loses no file, and named paths limit what is looked at", () => {
  const state = { "a.txt": entry("1", "A"), "b.txt": entry("1", "B") };
  assert.deepEqual(snapshotChanges(state, { "a.txt": "2" }, { complete: false }), { read: ["a.txt"], gone: [] });
  assert.deepEqual(snapshotChanges(state, {}, { paths: ["b.txt"] }), { read: [], gone: ["b.txt"] });
});

test("settling turns reads into changes, and the same content read again is none", () => {
  const state = { "a.txt": entry("1", "A"), "b.txt": entry("1", "B") };
  const { state: next, changes } = settle(state, { "a.txt": entry("2", "A"), "b.txt": entry("2", "B2"), "n.txt": entry("1", "N") }, []);
  assert.deepEqual(changes, [
    { path: "b.txt", before: blob("B"), after: blob("B2") },
    { path: "n.txt", before: ABSENT, after: blob("N") },
  ]);
  assert.equal(next["a.txt"].key, "2");
  assert.deepEqual(settle(next, {}, ["n.txt"]).changes, [{ path: "n.txt", before: blob("N"), after: ABSENT }]);
});

test("a branch sees its parents' records up to the turn it branched before", () => {
  const branches = { b1: { parent: "s", before: 4 }, b2: { parent: "b1", before: 2 } };
  assert.deepEqual(lineage(branches, "b2"), [
    { chat: "b2", before: Infinity },
    { chat: "b1", before: 2 },
    { chat: "s", before: 2 },
  ]);
  const records = [
    { id: 1, chat: "s", turn: 1, kind: "call", files: [] },
    { id: 2, chat: "s", turn: 3, kind: "call", files: [] },
    { id: 3, chat: "s", turn: 4, kind: "call", files: [] },
    { id: 4, chat: "s", turn: null, kind: "revert", files: [] },
    { id: 5, chat: "b1", turn: 4, kind: "call", files: [] },
    { id: 6, chat: null, turn: null, kind: "external", files: [] },
  ];
  assert.deepEqual(recordsOf(records, branches, "b1").map((record) => record.id), [1, 2, 5]);
  assert.deepEqual(recordsOf(records, branches, "b2").map((record) => record.id), [1]);
  assert.deepEqual(recordsOf(records, branches, "s").map((record) => record.id), [1, 2, 3, 4]);
});

test("a file's status reads from its two sides", () => {
  assert.equal(statusOf(ABSENT, blob("x")), "added");
  assert.equal(statusOf(blob("x"), ABSENT), "deleted");
  assert.equal(statusOf(blob("x"), blob("y")), "modified");
  assert.equal(statusOf(blob("x"), { kind: "untracked", blob: null, mode: null }), "untracked");
});

test("a turn lists each file once, from before its first change to after its last, with the agents", () => {
  const records = [
    { id: 1, chat: "s", turn: 1, agent: "lead", files: [{ path: "a.txt", before: blob("A"), after: blob("A1") }] },
    { id: 2, chat: "s", turn: 1, agent: "helper", files: [{ path: "a.txt", before: blob("A1"), after: blob("A2") }, { path: "t.txt", before: ABSENT, after: blob("T") }] },
    { id: 3, chat: "s", turn: 1, agent: "lead", files: [{ path: "t.txt", before: blob("T"), after: ABSENT }] },
    { id: 4, chat: "s", turn: 2, agent: "lead", files: [{ path: "b.txt", before: ABSENT, after: blob("B") }] },
  ];
  assert.deepEqual(turnsOf(records), [
    { turn: 1, files: [{ path: "a.txt", before: blob("A"), after: blob("A2"), agents: ["lead", "helper"], status: "modified" }] },
    { turn: 2, files: [{ path: "b.txt", before: ABSENT, after: blob("B"), agents: ["lead"], status: "added" }] },
  ]);
});

test("a revert puts each file back as it was before the first record that changed it", () => {
  const records = [
    { files: [{ path: "a.txt", before: blob("A1"), after: blob("A2") }] },
    { ambiguous: true, files: [{ path: "a.txt", before: blob("A2"), after: blob("A3") }, { path: "b.txt", before: ABSENT, after: blob("B") }] },
  ];
  const { target, shared } = revertTarget(records);
  assert.deepEqual([...target], [["a.txt", blob("A1")], ["b.txt", ABSENT]]);
  assert.deepEqual([...shared], ["a.txt", "b.txt"]);
  assert.deepEqual([...lastAfter(records)], [["a.txt", blob("A3")], ["b.txt", blob("B")]]);
});

test("a revert restores, recreates, and deletes files as the session left them", () => {
  const target = new Map([["a.txt", blob("A1")], ["b.txt", ABSENT], ["c.txt", blob("C1")], ["same.txt", blob("S")]]);
  const current = { "a.txt": entry("k", "A2"), "b.txt": entry("k", "B"), "same.txt": entry("k", "S") };
  const last = new Map([["a.txt", blob("A2")], ["b.txt", blob("B")], ["c.txt", ABSENT], ["same.txt", blob("S")]]);
  assert.deepEqual(planRevert({ target, shared: new Set(), current, last }).map((step) => [step.path, step.action]), [
    ["a.txt", "restore"],
    ["b.txt", "delete"],
    ["c.txt", "recreate"],
  ]);
});

test("a file changed since the session's last record of it is a conflict unless forced", () => {
  const target = new Map([["a.txt", blob("A1")]]);
  const current = { "a.txt": entry("k", "USER") };
  const last = new Map([["a.txt", blob("A2")]]);
  assert.deepEqual(planRevert({ target, shared: new Set(), current, last }).map((step) => step.action), ["conflict"]);
  assert.deepEqual(planRevert({ target, shared: new Set(), current, last, force: true }).map((step) => step.action), ["restore"]);
});

test("a file another call wrote at the same time is a conflict, and an untracked one cannot be put back", () => {
  const target = new Map([["a.txt", blob("A1")], ["big.bin", { kind: "untracked", blob: null, mode: null }]]);
  const current = { "a.txt": entry("k", "A2"), "big.bin": { key: "k", kind: "untracked", blob: null, mode: null } };
  const last = new Map([["a.txt", blob("A2")]]);
  assert.deepEqual(planRevert({ target, shared: new Set(["a.txt"]), current, last }).map((step) => [step.path, step.action]), [
    ["a.txt", "conflict"],
    ["big.bin", "untracked"],
  ]);
});

test("a revert's report sorts its files and leaves out those that failed", () => {
  const plan = [
    { path: "a", action: "restore" },
    { path: "b", action: "delete" },
    { path: "c", action: "recreate" },
    { path: "d", action: "conflict" },
    { path: "e", action: "untracked" },
    { path: "f", action: "restore" },
  ];
  assert.deepEqual(reportOf(plan, [{ path: "f", error: "denied" }]), {
    restored: ["a"],
    recreated: ["c"],
    deleted: ["b"],
    conflicts: ["d"],
    untracked: ["e"],
    errors: ["f: denied"],
  });
});

test("a branch's seed ends at the last turn end before the turn it continues before", () => {
  const events = [
    { type: "session/created", seq: 0 },
    { type: "turn/start", seq: 1, data: { turn: 1 } },
    { type: "turn/end", seq: 2, data: { turn: 1 } },
    { type: "user/message", seq: 3 },
    { type: "turn/start", seq: 4, data: { turn: 2 } },
    { type: "turn/end", seq: 5, data: { turn: 2 } },
  ];
  assert.deepEqual(seedBoundary(events, 2), { found: true, boundary: 2 });
  assert.deepEqual(seedBoundary(events, 1), { found: true, boundary: undefined });
  assert.deepEqual(seedBoundary(events, 3), { found: false, boundary: undefined });
});

test("sides compare by kind and content", () => {
  assert.equal(sameSide(blob("x"), { kind: "blob", blob: "x", mode: 0o600 }), true);
  assert.equal(sameSide(ABSENT, blob("x")), false);
  assert.match(unknownTurnText("s1", 9), /has no turn 9/);
});
