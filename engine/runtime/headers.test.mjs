import assert from "node:assert/strict";
import { test } from "node:test";
import { readLabels } from "../gateway/labels.mjs";
import { labelHeaders } from "./headers.mjs";

test("a request's labels name its session, turn, step, purpose, and fields, as the gateway reads them", () => {
  const headers = labelHeaders({ session: "s1", turn: 2, step: 3, purpose: "compaction", fields: { temperature: 0.2 } });
  assert.deepEqual(readLabels(headers), { session: "s1", turn: 2, step: 3, purpose: "compaction", fields: { temperature: 0.2 }, malformed: [] });
});

test("labels that are unknown are left out", () => {
  assert.deepEqual(labelHeaders({ session: undefined, turn: undefined, fields: {} }), {});
});
