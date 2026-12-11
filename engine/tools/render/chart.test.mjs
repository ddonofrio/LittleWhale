import assert from "node:assert/strict";
import { test } from "node:test";
import { chartOf, INVALID_JSON, INVALID_SPEC, NO_TITLE } from "./chart.mjs";

const SPEC = '{"type":"bar","data":{"labels":["A","B"],"datasets":[{"data":[1,2]}]}}';

test("a Chart.js configuration given as a string is parsed and kept with its title and description", () => {
  assert.deepEqual(chartOf({ title: " Sales ", description: "By quarter", spec: SPEC }), {
    chart: { title: "Sales", description: "By quarter", spec: { type: "bar", data: { labels: ["A", "B"], datasets: [{ data: [1, 2] }] } } },
  });
  assert.equal(chartOf({ title: "x", spec: JSON.parse(SPEC) }).chart.spec.type, "bar", "an object means the same");
  assert.equal(chartOf({ title: "x", spec: SPEC }).chart.description, null);
});

test("an area chart becomes a line whose datasets fill, unless a dataset says otherwise", () => {
  const { chart } = chartOf({ title: "x", spec: '{"type":"area","data":{"datasets":[{"data":[1]},{"data":[2],"fill":false}]}}' });
  assert.equal(chart.spec.type, "line");
  assert.deepEqual(chart.spec.data.datasets, [{ fill: true, data: [1] }, { fill: false, data: [2] }]);
});

test("a spec that is not JSON, or lacks type or data, is refused with Kilo Code's sentences", () => {
  assert.deepEqual(chartOf({ title: "x", spec: "graph TD; A-->B" }), { error: INVALID_JSON });
  assert.deepEqual(chartOf({ title: "x", spec: '{"type":"bar"}' }), { error: INVALID_SPEC });
  assert.deepEqual(chartOf({ title: "x", spec: "[1]" }), { error: INVALID_SPEC });
  assert.deepEqual(chartOf({ spec: SPEC }), { error: NO_TITLE });
});
