// Argument values typed by the tool's schema (ported from Unsloth's tool_healing.py).
import assert from "node:assert/strict";
import { test } from "node:test";
import { coerceArguments, readSchema } from "./coerce.mjs";

const properties = {
  count: { type: "integer" },
  ratio: { type: "number" },
  all: { type: "boolean" },
  tags: { type: "array", items: { type: "integer" } },
  options: { type: "object", properties: { deep: { type: "boolean" } } },
  maybe: { type: ["integer", "null"] },
  name: { type: "string" },
};

test("numbers, booleans, and null written as text are typed", () => {
  assert.deepEqual(coerceArguments({ count: "5", ratio: "0.5", all: "yes", maybe: "null", name: "5" }, properties), { count: 5, ratio: 0.5, all: true, maybe: null, name: "5" });
  assert.deepEqual(coerceArguments({ all: "no" }, properties), { all: false });
});

test("values that do not read as their type stay as written", () => {
  assert.deepEqual(coerceArguments({ count: "five", all: "maybe" }, properties), { count: "five", all: "maybe" });
});

test("arrays and objects written as JSON text are read, and their items typed", () => {
  assert.deepEqual(coerceArguments({ tags: "[1, \"2\"]", options: '{"deep": "true"}' }, properties), { tags: [1, 2], options: { deep: true } });
});

test("with repair, a broken array or object is read after its brackets are balanced", () => {
  assert.deepEqual(coerceArguments({ tags: "[1, 2" }, properties, { repair: true }), { tags: [1, 2] });
  assert.deepEqual(coerceArguments({ tags: "[1, 2" }, properties), { tags: "[1, 2" });
});

test("no schema leaves the arguments alone", () => {
  assert.deepEqual(coerceArguments({ a: "1" }, undefined), { a: "1" });
});

test("a schema reads its types, nullable or not", () => {
  assert.ok(readSchema({ type: ["integer", "null"] }));
});
