import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { LIMITS, checkBqueue, compilerLines, sanitizerReports } from "./bqueue/check.mjs";

const PLACE = mkdtempSync(join(tmpdir(), "bqueue-"));
after(() => rmSync(PLACE, { recursive: true, force: true }));
const skip = spawnSync("c++", ["--version"]).status !== 0 && "no C++ compiler is on this machine";
const QUEUE = readFileSync(new URL("testing/bqueue.hpp", import.meta.url), "utf8");

/** What the check says of the right queue with pieces of it replaced, and the line of the header where `mark` then stands. */
async function checked(changes = [], { mark, seconds = 30, compiler } = {}) {
  let text = QUEUE;
  for (const [from, to] of changes) {
    assert.equal(text.split(from).length, 2, `${from} stands once`);
    text = text.replace(from, () => to);
  }
  const path = join(PLACE, "bqueue.hpp");
  writeFileSync(path, text);
  const line = mark && text.slice(0, text.indexOf(mark)).split("\n").length;
  return { ...(await checkBqueue(path, null, { compiler, limits: { ...LIMITS, case: seconds * 1000 } })), line };
}
/** Skips the rest of a test on a machine whose compiler has no thread sanitizer. */
const needsSanitizer = (t, { notes }) => notes.sanitizer === "used" || t.skip("the thread sanitizer cannot be used here");

test("a right queue passes every case, and the sanitizer reports nothing", { skip }, async (t) => {
  const outcome = await checked();
  assert.deepEqual([outcome.failed, outcome.machine_lines, outcome.notes.reports], [[], [], []], JSON.stringify(outcome.notes));
  assert.deepEqual(outcome.notes.cases, Object.fromEntries(["one_thread", "one_producer_one_consumer", "four_producers_four_consumers", "close_wakes_consumers", "close_wakes_producers", "close_keeps_items", "size_within_capacity"].map((name) => [name, "passed"])));
  if (needsSanitizer(t, outcome)) assert.equal(outcome.undecided, undefined);
});

test("a size read without the lock is reported by the sanitizer, with its line", { skip }, async (t) => {
  const outcome = await checked([["    std::lock_guard<std::mutex> lock(mutex_);\n    return items_.size();", "    return items_.size();"]], { mark: "return items_.size();" });
  if (!needsSanitizer(t, outcome)) return;
  assert.ok(outcome.failed.includes("sanitizer") && outcome.machine_lines.includes(outcome.line), JSON.stringify(outcome));
  assert.ok(outcome.notes.reports.every(({ case: name, kind }) => name === "size_within_capacity" && kind === "data race"));
});

test("a closing without the lock is reported although every case passes", { skip }, async (t) => {
  const outcome = await checked([["  void close() {\n    std::lock_guard<std::mutex> lock(mutex_);", "  void close() {"]], { mark: "closed_ = true;" });
  if (!needsSanitizer(t, outcome)) return;
  assert.deepEqual(outcome.failed, ["sanitizer"]);
  assert.ok(outcome.machine_lines.includes(outcome.line));
});

test("a close that wakes nobody fails the two cases that wait for it, and hangs nothing", { skip }, async () => {
  const outcome = await checked([["    not_full_.notify_all();\n    not_empty_.notify_all();\n", ""]], { seconds: 8 });
  assert.deepEqual(outcome.failed, ["close_wakes_consumers", "close_wakes_producers"], JSON.stringify(outcome.notes));
  assert.deepEqual([outcome.notes.cases.close_wakes_consumers, outcome.notes.cases.close_wakes_producers], ["timeout", "timeout"]);
});

test("a pop that waits once and does not look again fails where consumers compete", { skip }, async () => {
  const outcome = await checked([
    ["while (!closed_ && items_.empty())", "if (!closed_ && items_.empty())"],
    ["    if (items_.empty()) return std::nullopt;", "    if (closed_ && items_.empty()) return std::nullopt;"],
  ], { seconds: 8 });
  assert.ok(outcome.failed.includes("four_producers_four_consumers"), JSON.stringify(outcome.notes));
});

test("a queue that holds one item too many fails, and so does a try_pop that wakes no producer", { skip }, async () => {
  const wide = await checked([["items_.size() >= capacity_", "items_.size() > capacity_"]], { seconds: 8 });
  assert.deepEqual(wide.failed, ["close_wakes_producers", "size_within_capacity"]);
  const silent = await checked([["    out = std::move(items_.front());\n    items_.pop_front();\n    not_full_.notify_one();", "    out = std::move(items_.front());\n    items_.pop_front();"]], { seconds: 8 });
  assert.deepEqual(silent.failed, ["size_within_capacity"]);
});

test("a header that does not compile fails as compile, with the line of its error", { skip }, async () => {
  const outcome = await checked([["    return item;", "    return the_item;"]], { mark: "return the_item;" });
  assert.deepEqual([outcome.failed, outcome.machine_lines], [["compile"], [outcome.line]]);
});

test("without a sanitizer the cases run, a failed one decides, and passed ones do not", { skip }, async () => {
  const compiler = join(PLACE, "plain-c++");
  writeFileSync(compiler, '#!/bin/sh\nfor one in "$@"; do [ "$one" = -fsanitize=thread ] && { echo no sanitizer here >&2; exit 1; }; done\nexec c++ "$@"\n', { mode: 0o755 });
  const good = await checked([], { compiler });
  assert.deepEqual([good.failed, good.undecided, good.notes.sanitizer, Object.values(good.notes.cases).length], [[], "no-sanitizer", "not used: no sanitizer here", 7]);
  const bad = await checked([["items_.size() >= capacity_", "items_.size() > capacity_"]], { compiler, seconds: 8 });
  assert.deepEqual([bad.failed, bad.undecided], [["close_wakes_producers", "size_within_capacity"], undefined]);
  assert.deepEqual(await checked([], { compiler: "no-such-compiler" }), { undecided: "no-tools", notes: { missing: "no-such-compiler" }, line: undefined });
});

test("the lines of an error are its own, or those that led to it when it stands in another file", () => {
  const gcc = `In file included from test_bqueue.cpp:6:
bqueue.hpp:7:5: warning: unused [-Wunused]
/usr/include/c++/13/bits/new_allocator.h: In instantiation of 'void construct()':
/usr/include/c++/13/deque:100:5:   required from 'void push_back()'
bqueue.hpp:18:21:   required from 'bool BoundedQueue<T>::push(T) [with T = int]'
test_bqueue.cpp:53:22:   required from here
/usr/include/c++/13/bits/new_allocator.h:187:4: error: no matching function
bqueue.hpp:3:1: note: declared here
bqueue.hpp:29:12: error: 'itm' was not declared in this scope
`;
  assert.deepEqual(compilerLines(gcc), [18, 29]);
  const clang = `In file included from test_bqueue.cpp:6:
./bqueue.hpp:29:12: error: use of undeclared identifier 'itm'
./bqueue.hpp:27:22: note: 'item' declared here
/usr/include/c++/v1/memory:187:4: error: no matching constructor
./bqueue.hpp:18:21: note: in instantiation of member function 'std::deque<int>::push_back' requested here
test_bqueue.cpp:53:22: note: in instantiation of member function 'BoundedQueue<int>::push' requested here
`;
  assert.deepEqual(compilerLines(clang), [18, 29]);
});

test("the reports of the sanitizer are read in the forms of both systems", () => {
  const said = `==================
WARNING: ThreadSanitizer: data race (pid=28729)
  Read of size 4 at 0x5607 by main thread:
    #0 BoundedQueue<int>::size() const /tmp/check-a/bqueue.hpp:50 (test+0x1492) (BuildId: 503c)
  Previous write of size 4 at 0x5607 by thread T1:
    #0 BoundedQueue<int>::push(int) /tmp/check-a/bqueue.hpp:18:12 (test+0x135d)
SUMMARY: ThreadSanitizer: data race /tmp/check-a/bqueue.hpp:50 in BoundedQueue<int>::size() const
==================
ThreadSanitizer:DEADLYSIGNAL
==123==ERROR: ThreadSanitizer: SEGV on unknown address 0x0 (pc 0x1 bp 0x2 sp 0x3 T1)
    #0 BoundedQueue<int>::pop() bqueue.hpp:27 (test:arm64+0x100001234)
`;
  assert.deepEqual(sanitizerReports(said), [{ kind: "data race", lines: [18, 50] }, { kind: "SEGV", lines: [27] }]);
});
