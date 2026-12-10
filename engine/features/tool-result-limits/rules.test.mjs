import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DELEGATE_HINT,
  GAP,
  HARD_CAP_CHARS,
  KILO_READ_HINT,
  NO_READER_HINT,
  READ_TOOL_HINT,
  budgetsOf,
  bytesOf,
  directionOf,
  keepHead,
  keepTail,
  limitResult,
  noticeOf,
  replaceShellSpillPaths,
  resumeCommand,
  shellSpillPaths,
  spillPathOf,
  zeroRoomStub,
} from "./rules.mjs";

const LIMITS = { maxSize: null, unit: "chars", maxLines: null, windowPercent: 100, fitToRoom: false, keeps: "head", hint: "exactCommand" };
const READERS = { read: true, bash: true, subagent: false };
const SPILL = { path: ".littlewhale/tool-output/lead/c1.txt", complete: true };
const numbered = (count, width = 0) => Array.from({ length: count }, (_, i) => `line ${i + 1}`.padEnd(width, ".")).join("\n");
const run = (text, limits, more = {}) => limitResult({ text, tool: "echo", limits: { ...LIMITS, ...limits }, window: null, room: null, readers: READERS, spill: SPILL, ...more });

test("a result under every limit is left as it is", () => {
  assert.equal(run("short", { maxSize: 100 }), null);
});

test("a token limit counts four characters a token, notice included", () => {
  const text = "x".repeat(120_000);
  const out = run(text, { maxSize: 12_500, unit: "tokens", keeps: "headAndTail", hint: "readTool" });
  assert.ok(out.content.length + out.notice.length <= 50_000);
  assert.ok(out.content.includes(GAP));
  assert.ok(out.content.startsWith("xxx") && out.content.endsWith("xxx"));
  assert.match(out.notice, /^\n\n\(Omitted \d+ bytes\. Full formatted result stored at: \.littlewhale\/tool-output\/lead\/c1\.txt\. Use read with offset\/limit, or grep this path to search within it\.\)$/);
});

test("a byte limit counts UTF-8 bytes", () => {
  const text = "é".repeat(1000);
  const out = run(text, { maxSize: 600, unit: "bytes", hint: "readTool" });
  assert.ok(bytesOf(out.content) + bytesOf(out.notice) <= 600);
});

test("a line limit keeps the first lines and the notice counts the rest in lines", () => {
  const out = run(numbered(2500), { maxLines: 2000, hint: "delegate" });
  assert.equal(out.content, numbered(2000));
  assert.equal(out.notice, `\n\n...500 lines truncated...\n\nThe tool call succeeded but the output was truncated. Full output saved to: ${SPILL.path}\n${KILO_READ_HINT}`);
});

test("the delegate hint is given to an agent that can launch a subagent", () => {
  const out = run(numbered(30), { maxLines: 10, hint: "delegate" }, { readers: { read: true, bash: false, subagent: true } });
  assert.ok(out.notice.endsWith(DELEGATE_HINT));
});

test("the exact command names the next page of lines", () => {
  const out = run(numbered(100, 20), { maxSize: 400, hint: "exactCommand" });
  const shown = out.content.split("\n").length;
  assert.ok(out.notice.includes(`showing lines 1-${shown} of 100`));
  assert.ok(out.notice.endsWith(`-- continue with:\n  read ${JSON.stringify({ file_path: SPILL.path, offset: shown + 1, limit: shown })})`), out.notice);
  assert.match(out.notice, /chars for the model;/);
});

test("without read, the exact command is sed on the next lines", () => {
  const out = run(numbered(100, 20), { maxSize: 400 }, { readers: { read: false, bash: true, subagent: false } });
  const shown = out.content.split("\n").length;
  assert.ok(out.notice.endsWith(`sed -n '${shown + 1},${shown * 2}p' ${SPILL.path})`), out.notice);
});

test("a cut inside one long line resumes by byte offset in a shell", () => {
  const out = run("y".repeat(10_000), { maxSize: 2000 }, { readers: { read: false, bash: true, subagent: false } });
  assert.match(out.notice, new RegExp(`tail -c \\+${out.content.length + 1} \\S+ \\| head -c \\d+\\)$`));
});

test("an agent with no reader is told it cannot open the file", () => {
  const out = run(numbered(100, 20), { maxSize: 400, hint: "readTool" }, { readers: { read: false, bash: false, subagent: false } });
  assert.ok(out.notice.endsWith(`${NO_READER_HINT})`));
  assert.equal(noticeOf("exactCommand", { tool: "x", size: 10, totalBytes: 10, totalLines: 1, head: "a", tail: "", boundary: true, byLines: false, status: "", spill: SPILL, readers: { read: false, bash: false, subagent: false } }).endsWith(".)"), true);
});

test("toolDefault keeps the tail of a shell result and the head of others", () => {
  assert.equal(directionOf("toolDefault", "bash"), "tail");
  assert.equal(directionOf("toolDefault", "web_fetch"), "head");
  const out = limitResult({ text: numbered(500), tool: "bash", limits: { ...LIMITS, maxSize: 500, keeps: "toolDefault" }, window: null, room: null, readers: READERS, spill: SPILL });
  assert.ok(out.content.endsWith("line 500"));
  assert.ok(out.notice.includes("showing lines"));
});

test("a shell's status lines survive a cut that keeps the head", () => {
  const out = run(`${numbered(500)}\n[exit code: 2]`, { maxSize: 500 });
  assert.ok(out.content.startsWith("line 1\n"));
  assert.ok(out.content.endsWith("\n[exit code: 2]"));
});

test("the window share bounds a result to window x 4 x percent characters", () => {
  assert.equal(budgetsOf({ ...LIMITS, windowPercent: 35 }, { tool: "x", window: 8192, room: null }).chars, 11_468);
  const out = run("z".repeat(40_000), { windowPercent: 35 }, { window: 8192 });
  assert.ok(out.content.length + out.notice.length <= 11_468);
});

test("the window share never goes below 2,000 characters", () => {
  assert.equal(budgetsOf({ ...LIMITS, windowPercent: 1 }, { tool: "x", window: 1000, room: null }).chars, 2000);
});

test("read is left to the hard cap and the room", () => {
  const budget = budgetsOf({ ...LIMITS, maxSize: 10, maxLines: 1, windowPercent: 1 }, { tool: "read", window: 1000, room: null });
  assert.deepEqual(budget, { chars: HARD_CAP_CHARS, bytes: null, lines: null, roomChars: null });
  assert.equal(limitResult({ text: numbered(50), tool: "read", limits: { ...LIMITS, maxSize: 10 }, window: null, room: null, readers: READERS, spill: SPILL }), null);
});

test("the hard cap cuts every result to 256,000 characters", () => {
  const out = run("w".repeat(300_000), {});
  assert.ok(out.content.length + out.notice.length <= HARD_CAP_CHARS);
});

test("an estimated room is halved; a measured one is not", () => {
  assert.equal(budgetsOf({ ...LIMITS, fitToRoom: true }, { tool: "x", window: null, room: { tokens: 1000, measured: false } }).roomChars, 2000);
  assert.equal(budgetsOf({ ...LIMITS, fitToRoom: true }, { tool: "x", window: null, room: { tokens: 1000, measured: true } }).roomChars, 4000);
  assert.equal(budgetsOf({ ...LIMITS, fitToRoom: false }, { tool: "x", window: null, room: { tokens: 1000, measured: true } }).roomChars, null);
});

test("with no room left the result is the stub, its status line kept", () => {
  const text = `${numbered(200)}\n[exit code: 1]`;
  const out = run(text, { fitToRoom: true }, { room: { tokens: 50, measured: false } });
  assert.equal(out.content, `[exit code: 1]\n${zeroRoomStub(text.length, SPILL)}`);
  assert.equal(out.notice, null);
  assert.equal(out.starved, true);
  assert.equal(zeroRoomStub(10, null), "(output omitted: 10 chars, no context room left)");
});

test("a short result is not replaced by a longer stub", () => {
  assert.equal(run("tiny", { fitToRoom: true }, { room: { tokens: 0, measured: true } }), null);
});

test("a limit smaller than the notice keeps only the notice", () => {
  const out = run(numbered(50), { maxSize: 1 });
  assert.equal(out.content, "");
  assert.ok(out.notice.length > 0);
});

test("a result that could not be saved says so", () => {
  assert.match(run(numbered(50), { maxSize: 100 }, { spill: null }).notice, /The full output is not retained here\.\)$/);
  assert.match(run(numbered(50), { maxSize: 100, hint: "readTool" }, { spill: null }).notice, /could not be saved/);
});

test("the head is cut on a line break in its second half, the tail from one in its first half", () => {
  assert.deepEqual(keepHead("aaaa\nbbbb\ncccc", { chars: 12, bytes: null, lines: null }), { text: "aaaa\nbbbb", boundary: true, byLines: false });
  assert.deepEqual(keepTail("aaaa\nbbbb\ncccc", { chars: 12, bytes: null, lines: null }), { text: "bbbb\ncccc", boundary: true, byLines: false });
  assert.deepEqual(keepHead("a\nbbbbbbbbbbbb", { chars: 8, bytes: null, lines: null }), { text: "a\nbbbbbb", boundary: false, byLines: false });
  assert.deepEqual(keepTail("1\n2\n3\n4", { chars: 100, bytes: null, lines: 2 }), { text: "3\n4", boundary: true, byLines: true });
});

test("the resume command keeps within read's 2,000 lines", () => {
  assert.equal(resumeCommand({ path: "f", readers: READERS, from: 3001, to: 9000, page: 3000, bytes: null }), `read {"file_path":"f","offset":3001,"limit":2000}`);
});

test("a shell result's saved streams are found and renamed", () => {
  const text = "out\n[output truncated; full output: /tmp/a/1.txt]\n[stderr]\nerr\n[output truncated; full output: /tmp/a/2.txt]";
  assert.deepEqual(shellSpillPaths(text), ["/tmp/a/1.txt", "/tmp/a/2.txt"]);
  assert.equal(replaceShellSpillPaths(text, { "/tmp/a/1.txt": "x/1.txt", "/tmp/a/2.txt": "x/2.txt" }), "out\n[output truncated; full output: x/1.txt]\n[stderr]\nerr\n[output truncated; full output: x/2.txt]");
  assert.deepEqual(shellSpillPaths("[some output was dropped from memory; full output: /t/1, /t/2]"), ["/t/1", "/t/2"]);
});

test("a saved result's path is made of safe names", () => {
  assert.equal(spillPathOf("lead", "call/1:x"), ".littlewhale/tool-output/lead/call_1_x.txt");
  assert.equal(spillPathOf("..", "c", "-2"), ".littlewhale/tool-output/_/c-2.txt");
});

test("READ_TOOL_HINT is DeepSeek Harness's retrieval hint", () => {
  assert.equal(READ_TOOL_HINT, "Use read with offset/limit, or grep this path to search within it.");
});
