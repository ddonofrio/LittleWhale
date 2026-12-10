// Name repair, argument repair modes, and the texts the model and the user read (Kilo Code's and Unsloth's).
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cutOffArguments,
  fillToolResultIds,
  invalidArgumentsText,
  isExecutionClass,
  newCallId,
  parseProblem,
  repairArguments,
  repairName,
  singleStringArgument,
  UNPARSED_KEY,
} from "./rules.mjs";

const offered = ["read", "todo_write", "bash", "web_search", "grep", "Grep"];

test("case repair lowercases a name only into an offered one", () => {
  assert.equal(repairName("READ", offered, "case"), "read");
  assert.equal(repairName(" Read ", offered, "case"), "read");
  assert.equal(repairName("READ_FILE", offered, "case"), "READ_FILE");
  assert.equal(repairName("READ", offered, "off"), "READ");
});

test("close-match repair takes a unique match, never an execution-class tool, and never an ambiguous one", () => {
  assert.equal(repairName("todo-write", offered, "fuzzy"), "todo_write");
  assert.equal(repairName("TODO_WRITE", offered, "fuzzy"), "todo_write");
  assert.equal(repairName("BASH", offered, "fuzzy"), "BASH");
  assert.equal(repairName("GREP", offered, "fuzzy"), "GREP");
  assert.equal(repairName("reäd", offered, "fuzzy"), "reäd");
});

test("a web_fetch alias with a URL goes to web_search only when it is offered", () => {
  assert.equal(repairName("web_fetch", offered, "fuzzy", { url: "https://example.com" }), "web_search");
  assert.equal(repairName("fetch_url", offered, "fuzzy", { href: "https://example.com" }), "web_search");
  assert.equal(repairName("download", offered, "fuzzy", { url: "https://example.com" }), "download");
  assert.equal(repairName("web_fetch", offered, "fuzzy", { query: "x" }), "web_fetch");
  assert.equal(repairName("web_fetch", ["read"], "fuzzy", { url: "https://example.com" }), "web_fetch");
});

test("execution-class tools include shells, writers, and MCP tools", () => {
  for (const name of ["bash", "pwsh", "write", "edit", "apply_patch", "run_code", "mcp__git__commit"]) assert.equal(isExecutionClass(name), true, name);
  assert.equal(isExecutionClass("read"), false);
});

const READ = { type: "object", properties: { file_path: { type: "string" }, limit: { type: "number" } }, required: ["file_path"] };

test("end the turn leaves every text as sent", () => {
  assert.deepEqual(repairArguments("{bad", { mode: "fail-turn", parameters: READ }), { text: "{bad", how: "unchanged" });
});

test("tell the model marks text that is not a JSON object, and leaves JSON alone", () => {
  assert.deepEqual(repairArguments('{"file_path": "a"}', { mode: "report", parameters: READ }), { text: '{"file_path": "a"}', how: "unchanged" });
  const marked = repairArguments("{bad", { mode: "report", parameters: READ });
  assert.equal(marked.how, "unparsed");
  assert.equal(JSON.parse(marked.text)[UNPARSED_KEY], "{bad");
  assert.equal(repairArguments("[1]", { mode: "report", parameters: READ }).how, "unparsed");
});

test("repair heals relaxed JSON, schema types, broken brackets, and raw text for a one-string tool", () => {
  const heal = (raw) => repairArguments(raw, { mode: "heal", parameters: READ });
  assert.deepEqual(JSON.parse(heal("{'file_path': 'a',}").text), { file_path: "a" });
  assert.deepEqual(JSON.parse(heal('{"file_path": "a", "limit": "3"}').text), { file_path: "a", limit: 3 });
  assert.deepEqual(JSON.parse(heal('{"file_path": "a"}}').text), { file_path: "a" });
  assert.deepEqual(JSON.parse(heal("a.txt").text), { file_path: "a.txt" });
  assert.equal(heal('{"file_path": "a"}').how, "unchanged");
});

test("repair reports text cut off before its end, and relaxed objects naming no declared property", () => {
  const heal = (raw) => repairArguments(raw, { mode: "heal", parameters: READ });
  assert.equal(heal('{"file_path": "a.t').how, "unparsed");
  const todo = { type: "object", properties: { todos: { type: "array" } }, required: ["todos"] };
  assert.equal(repairArguments("{'other': 1}", { mode: "heal", parameters: todo }).how, "unparsed");
});

test("a tool has a single string argument only when exactly one string is required", () => {
  assert.equal(singleStringArgument(READ), "file_path");
  assert.equal(singleStringArgument({ type: "object", properties: { a: { type: "string" }, b: { type: "string" } }, required: ["a", "b"] }), null);
  assert.equal(singleStringArgument({ type: "object", properties: { n: { type: "number" } }, required: ["n"] }), null);
});

test("the invalid-arguments text is Kilo Code's", () => {
  assert.equal(invalidArgumentsText("read", "missing file_path"), "The read tool was called with invalid arguments: missing file_path.\nPlease rewrite the input so it satisfies the expected schema.");
  assert.match(parseProblem("{bad"), /JSON/);
  assert.equal(parseProblem("[1]"), "the arguments are not a JSON object");
});

test("cut-off arguments replay as parseable JSON naming their length", () => {
  assert.deepEqual(JSON.parse(cutOffArguments('{"a": "b')), { error: "arguments were cut off after 8 characters and could not be read" });
});

test("tool results without an id take their call's id, by name first, else a new one", () => {
  const messages = [
    { role: "assistant", tool_calls: [{ id: "c1", function: { name: "read" } }, { id: "c2", function: { name: "grep" } }] },
    { role: "tool", name: "grep", content: "x" },
    { role: "tool", content: "y" },
    { role: "tool", content: "z" },
  ];
  const { messages: out, changed } = fillToolResultIds(messages);
  assert.equal(changed, true);
  assert.deepEqual(out.slice(1, 3).map((m) => m.tool_call_id), ["c2", "c1"]);
  assert.match(out[3].tool_call_id, /^call_[0-9a-f]{16}$/);
  assert.match(newCallId(), /^call_[0-9a-f]{16}$/);
  assert.equal(fillToolResultIds([{ role: "user", content: "x" }]).changed, false);
});
