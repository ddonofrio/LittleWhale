import assert from "node:assert/strict";
import { test } from "node:test";
import { askedText, entryText, isAsking } from "./chat.mjs";
import { SOURCE } from "./texts.mjs";

const text = (value) => ({ type: "text", text: value });
const user = (value, kind) => ({ role: "user", content: [text(value)], ...(kind ? { source: { kind } } : {}) });

test("each message says who speaks", () => {
  assert.equal(entryText(user("Go.", "user"), 100), "user: Go.");
  assert.equal(entryText(user("Go.", "agent-message"), 100), "whoever launched it: Go.");
  assert.equal(entryText(user("Your current task: x", SOURCE), 100), "you: Your current task: x");
  assert.equal(entryText(user("Continue.", "littlewhale-nudge"), 100), "harness: Continue.");
  assert.equal(entryText({ role: "assistant", content: [{ type: "reasoning", text: "hm" }, text("Done.")] }, 100), "agent: Done.");
});

test("a call and a result are cut at the length given, and thoughts are left out", () => {
  const call = { role: "assistant", content: [{ type: "reasoning", text: "hm" }, { type: "tool-call", id: "1", name: "write", arguments: "x".repeat(50) }] };
  assert.match(entryText(call, 10), /^agent called write: x{10}\D/);
  assert.match(entryText({ role: "tool", toolCallId: "1", content: [text("y".repeat(50))] }, 10), /^tool result: y{10}[^y]/);
});

test("what a launched agent answered, left, or gave back is read whole, and any other result is cut", () => {
  const result = (value) => entryText({ role: "tool", toolCallId: "1", content: [text(value)] }, 40);
  const answer = `<task id="coder-1" state="completed">\n<task_result>\n${"y".repeat(3000)}\nIt stands.\n</task_result>\n</task>`;
  const left = `coder-1 leaves this to you.\n\n${"- a task\n".repeat(20)}- the last`;
  const failed = `<task id="coder-1" state="error">\n<task_error>\n${"y".repeat(500)}\n</task_error>\n</task>`;
  const stopped = `<task id="coder-1" state="stopped">\n${"- a part\n".repeat(20)}</task>`;
  for (const whole of [answer, `${answer}\n\n${left}`, failed, stopped]) assert.equal(result(whole), `tool result: ${whole}`);
  assert.equal(result(`A page about ${answer}`).length, "tool result: ".length + 40 + " ...".length, "a text that only holds such a result is not one");
});

test("the brief of a launch is cut as any arguments are, and an agent's own answer is whole", () => {
  const launch = { role: "assistant", content: [{ type: "tool-call", id: "1", name: "subagent", arguments: "x".repeat(50) }] };
  assert.match(entryText(launch, 10), /^agent called subagent: x{10}\D/);
  const answer = "y".repeat(3000);
  assert.equal(entryText({ role: "assistant", content: [text(answer)] }, 10), `agent: ${answer}`);
  assert.equal(entryText(user(answer, "subagent-settled"), 10), `harness: ${answer}`, "so is one that came later, from a launch in the background");
});

test("a picture is named, not shown", () => {
  assert.equal(entryText({ role: "tool", toolCallId: "1", content: [{ type: "image" }] }, 100), "tool result: [a picture]");
  assert.equal(entryText({ role: "tool", toolCallId: "1", content: [text("The page"), { type: "image" }, { type: "image" }] }, 100), "tool result: The page [2 pictures]");
});

test("the system prompt is not part of the chat", () => {
  assert.equal(entryText({ role: "system", content: [text("You are…")] }, 100), "");
});

test("a brief and a user's message ask for work; the harness's messages do not", () => {
  assert.equal(isAsking(user("Go.")), true);
  assert.equal(isAsking(user("Go.", "agent-message")), true);
  assert.equal(isAsking(user("Go.", SOURCE)), false);
  assert.equal(askedText(user("Agent mini-coder sent a message: Fix it.\nNow.", "agent-message")), "Fix it.\nNow.");
});
