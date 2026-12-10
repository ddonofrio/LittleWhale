// Relaxed JSON (ported from Unsloth's relaxed_json.py), cut-off detection, and bracket repair.
import assert from "node:assert/strict";
import { test } from "node:test";
import { looksCutOff, relaxedJsonObject, relaxedObjectEnd, repairBrackets, strictify, strictJson } from "./json.mjs";

test("strict JSON parses, and anything else gives undefined", () => {
  assert.deepEqual(strictJson('{"a": 1}'), { a: 1 });
  assert.equal(strictJson("{'a': 1}"), undefined);
});

test("the relaxed spelling: single quotes, trailing commas, Python literals", () => {
  assert.deepEqual(relaxedJsonObject("{'a': 'x', 'b': [1, 2,],}"), { a: "x", b: [1, 2] });
  assert.deepEqual(relaxedJsonObject("{'on': True, 'off': False, 'none': None}"), { on: true, off: false, none: null });
  assert.deepEqual(relaxedJsonObject("{'quote': \"it's\"}"), { quote: "it's" });
  assert.equal(relaxedJsonObject("not json"), null);
});

test("an object spelled as a JSON string is unwrapped", () => {
  assert.deepEqual(relaxedJsonObject(JSON.stringify('{"a": 1}')), { a: 1 });
  assert.deepEqual(relaxedJsonObject(JSON.stringify(JSON.stringify('{"a": 1}'))), { a: 1 });
});

test("strictify turns a relaxed text into JSON text", () => {
  assert.deepEqual(JSON.parse(strictify("{'a': True,}")), { a: true });
});

test("the end of a relaxed object is found past nested braces and quoted braces", () => {
  const text = "x {'a': '}', 'b': {'c': 1}} y";
  assert.equal(relaxedObjectEnd(text, 2), text.indexOf("} y"));
});

test("text that stops before its end looks cut off; text that is only wrong does not", () => {
  assert.equal(looksCutOff('{"file_path": "a.t'), true);
  assert.equal(looksCutOff('{"a": 1, "b": '), true);
  assert.equal(looksCutOff('{"a": [1, 2}'), false);
  assert.equal(looksCutOff('{"a": 1}}'), false);
});

test("brackets that do not balance are balanced", () => {
  assert.deepEqual(repairBrackets('{"todos": [{"content": "x"}}'), { todos: [{ content: "x" }] });
  assert.deepEqual(repairBrackets('{"a": [1, 2'), { a: [1, 2] });
  assert.deepEqual(repairBrackets('{"a": "line\nnext"}'), { a: "line\nnext" });
  assert.equal(repairBrackets('{"a": }'), undefined);
});
