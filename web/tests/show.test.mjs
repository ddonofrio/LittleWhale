// What a harness shows: a chart drawn from its configuration as SVG, without running anything, and a page's frame.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chartSvg, chartTable } from "../public/chart-svg.js";
import { OFFLINE_POLICY, offlineDocument, pageFrame } from "../public/show-page.js";

test("bar, line, pie, doughnut, polar area, scatter, and bubble charts are drawn; another type shows its data as a table", () => {
  const data = { labels: ["Mon", "Tue"], datasets: [{ label: "Sales", data: [3, 5], backgroundColor: "#ff0000" }, { label: "Costs", data: [1, 2] }] };
  for (const type of ["bar", "line", "pie", "doughnut", "polarArea"]) assert.match(chartSvg({ type, data }), /^<svg /, type);
  assert.match(chartSvg({ type: "bar", data, options: { indexAxis: "y", scales: { x: { stacked: true } } } }), /<rect /);
  assert.match(chartSvg({ type: "line", data: { labels: ["a", "b"], datasets: [{ data: [1, 2], fill: true }] } }), /fill-opacity="0.25"/);
  assert.match(chartSvg({ type: "scatter", data: { datasets: [{ data: [{ x: 1, y: 2 }, { x: 3, y: 4 }] }] } }), /<circle /);
  assert.equal(chartSvg({ type: "radar", data }), null);
  assert.deepEqual(chartTable({ type: "radar", data }), { head: ["", "Sales", "Costs"], rows: [["Mon", "3", "1"], ["Tue", "5", "2"]] });
});

test("nothing a configuration holds reaches the drawing but numbers, escaped text, and plain colors", () => {
  const svg = chartSvg({ type: "bar", data: { labels: ["<script>alert(1)</script>"], datasets: [{ label: '"><img onerror=x>', data: [1], backgroundColor: "url(javascript:x)" }] } });
  assert.ok(!svg.includes("<script>") && !svg.includes("<img") && !svg.includes("javascript:"), svg);
});

test("a page without network access gets the offline policy first; every page is sandboxed with scripts only", () => {
  assert.equal(offlineDocument("<html><head><title>x</title></head></html>"), `<html><head><meta http-equiv="Content-Security-Policy" content="${OFFLINE_POLICY}"><title>x</title></head></html>`);
  assert.ok(offlineDocument("<!DOCTYPE html><p>hi</p>").startsWith("<!DOCTYPE html><head><meta http-equiv"));
  assert.deepEqual(pageFrame("<p>x</p>", true), { sandbox: "allow-scripts", srcdoc: "<p>x</p>", csp: null, referrerpolicy: "no-referrer" });
  const offline = pageFrame("<p>x</p>", false);
  assert.equal(offline.sandbox, "allow-scripts");
  assert.ok(!offline.sandbox.includes("allow-same-origin"));
  assert.match(offline.srcdoc, /default-src 'none'/);
  assert.match(OFFLINE_POLICY, /connect-src 'none'/);
});
