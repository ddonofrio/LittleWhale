import assert from "node:assert/strict";
import { test } from "node:test";
import { inlineBlock } from "../knowledge-injection/rules.mjs";
import {
  anchorQuery, archivable, chronological, documentName, isThinQuery, MAX_TOOL_ARGS_CHARS, MAX_TOOL_RESULT_CHARS, mergeRecalls, ownText, recallBlock, recallQueries, recallTopK,
  renderTurn, searchCost, searchTopK, startsGroup, transcriptName, transcriptText, wasCut, withoutRecall,
} from "./rules.mjs";

const user = (text, kind = "user") => ({ role: "user", content: [{ type: "text", text }], source: { kind } });
const assistant = (text, calls = []) => ({ role: "assistant", content: [...(text ? [{ type: "text", text }] : []), ...calls.map(([id, name, args]) => ({ type: "tool-call", id, name, arguments: args }))], source: {} });
const result = (id, text) => ({ role: "tool", toolCallId: id, content: [{ type: "text", text }], source: {} });

test("a turn group is rendered as role lines, tool calls and results capped, prompts and injected retrievals left out", () => {
  const group = [
    { role: "system", content: [{ type: "text", text: "You are lead." }] },
    user(`${recallBlock("old passages")}What is in a.txt?`),
    assistant("Reading.", [["c1", "read", JSON.stringify({ path: "a.txt", pad: "x".repeat(MAX_TOOL_ARGS_CHARS) })]]),
    result("c1", "y".repeat(MAX_TOOL_RESULT_CHARS + 10)),
    assistant("", [["rag_auto_0123456789ab", "knowledge_search", "{}"]]),
    result("rag_auto_0123456789ab", "injected"),
    assistant("It holds y."),
  ];
  const text = renderTurn(group);
  const lines = text.split("\n");
  assert.equal(lines[0], "user: What is in a.txt?");
  assert.ok(lines[1].startsWith('assistant called read: {"path":"a.txt"') && lines[1].endsWith(" ..."));
  assert.equal(lines[1].length, "assistant called read: ".length + MAX_TOOL_ARGS_CHARS + 4);
  assert.equal(lines[2], "assistant: Reading.");
  assert.equal(lines[3], `tool result: ${"y".repeat(MAX_TOOL_RESULT_CHARS)} ...`);
  assert.equal(lines[4], "assistant: It holds y.");
  assert.equal(lines.length, 5);
  assert.equal(documentName(group), "earlier turn (user + assistant + tool)");
});

test("markers, summaries, prompts, and the runtime's reminders are not archived", () => {
  assert.equal(archivable(user("[3 earlier turns were dropped]", "littlewhale-context-drop")), false);
  assert.equal(archivable(user("summary", "compact-checkpoint")), false);
  assert.equal(archivable(user("<system-reminder>", "runtime-context")), false);
  assert.equal(archivable({ role: "developer", content: [] }), false);
  assert.equal(archivable(user("hello")), true);
});

test("a user's own text loses a recall block and an injected block it starts with", () => {
  assert.equal(withoutRecall(`${recallBlock("passages")}Question?`), "Question?");
  assert.equal(withoutRecall("Plain."), "Plain.");
  assert.equal(ownText(`${recallBlock("passages")}${inlineBlock("<chunk>x</chunk>")}Question?`), "Question?");
});

test("a query is thin when it names nothing: a continuation, or short function words; 80 characters never are", () => {
  assert.equal(isThinQuery("continue"), true);
  assert.equal(isThinQuery("Go on..."), true);
  assert.equal(isThinQuery("what about that"), true);
  assert.equal(isThinQuery("what is ZQXVARA123?"), false);
  assert.equal(isThinQuery(`${"and ".repeat(25)}`), false);
  assert.equal(isThinQuery(""), true);
});

test("a thin message recalls with the last instruction, else the last earlier message that names something, else nothing", () => {
  const instruction = "Please migrate the billing service to the new cluster and keep the old database read-only until Monday.";
  assert.equal(anchorQuery([user("short note on KITE"), user(instruction), user("ok")]), instruction);
  assert.equal(anchorQuery([user("short note on KITE"), user("ok")]), "short note on KITE");
  assert.equal(anchorQuery([user("ok"), user("thanks")]), null);
  assert.deepEqual(recallQueries("continue", [user(instruction)]), { query: "continue", anchor: instruction });
  assert.deepEqual(recallQueries("What about KITE?", []), { query: "What about KITE?", anchor: null });
  assert.equal(recallQueries("continue", [user("ok")]), null);
});

test("a recall takes up to four passages of 500 tokens within its room, and a search fits what the room affords", () => {
  assert.equal(recallTopK(2048), 4);
  assert.equal(recallTopK(1100), 2);
  assert.equal(recallTopK(300), 1);
  assert.equal(recallTopK(0), 0);
  assert.equal(searchTopK(undefined, null), 4);
  assert.equal(searchTopK(20, null), 8);
  assert.equal(searchTopK(undefined, 1600), 3);
  assert.equal(searchTopK(6, 1100), 2);
  assert.equal(searchTopK(undefined, 400), 0);
  assert.equal(searchCost("abcd"), 1 + 8);
  assert.equal(searchCost("ééab"), 2 + 0 + 8);
});

test("several queries' passages merge with the anchors first, then come oldest first", () => {
  const hit = (id, ordinal) => ({ id, ordinal, document: id, index: 0 });
  const merged = mergeRecalls([[hit(1, 9), hit(2, 8), hit(3, 7)], [hit(4, 2), hit(1, 9)]], 3);
  assert.deepEqual(merged.map((item) => item.id), [4, 2, 1]);
  assert.deepEqual(chronological([hit(5, 3), hit(6, 1)]).map((item) => item.id), [6, 5]);
});

test("turn groups open at user and system messages and at tool calls", () => {
  assert.equal(startsGroup(user("hi")), true);
  assert.equal(startsGroup(assistant("", [["c", "read", "{}"]])), true);
  assert.equal(startsGroup(assistant("text")), false);
  assert.equal(startsGroup(result("c", "x")), false);
});

test("a conversation was cut once it holds a drop's marker or a summary", () => {
  const whole = [user("<system-reminder>", "runtime-context"), user("Hello."), assistant("Hi.")];
  assert.equal(wasCut(whole), false);
  assert.equal(wasCut([user("[1 earlier turn was dropped]", "littlewhale-context-drop"), ...whole]), true);
  assert.equal(wasCut([user("summary", "compact-checkpoint"), ...whole]), true);
});

test("the transcript holds every message but prompts, with thoughts, calls, and results", () => {
  assert.equal(transcriptName("lead agent/1"), "transcript-lead_agent_1.md");
  const text = transcriptText("lead", [
    { role: "system", content: [{ type: "text", text: "secret prompt" }] },
    user("Hello."),
    { role: "assistant", content: [{ type: "reasoning", text: "thinking" }, { type: "text", text: "Hi." }, { type: "tool-call", id: "c1", name: "read", arguments: '{"path":"a"}' }], source: {} },
    result("c1", "file text"),
    user("[1 earlier turn was dropped]", "littlewhale-context-drop"),
  ]);
  assert.equal(text, '# Chat transcript (lead)\n\n## user\n\nHello.\n\n## assistant (thinking)\n\nthinking\n\n## assistant\n\nHi.\n\n## assistant called read\n\n{"path":"a"}\n\n## tool result (c1)\n\nfile text\n');
});

test("a turn can be cut shorter and name who speaks", () => {
  const group = [assistant("Reading.", [["c1", "read", "a".repeat(50)]]), result("c1", "b".repeat(50))];
  const text = renderTurn(group, { argsChars: 5, resultChars: 6, nameOf: (message) => (message.role === "assistant" ? "agent" : message.role) });
  const [called, said, answered] = text.split("\n").filter((line) => /^(agent|tool)/.test(line));
  assert.match(called, /^agent called read: a{5}(?!a)/);
  assert.equal(said, "agent: Reading.");
  assert.match(answered, /^tool result: b{6}(?!b)/);
});
