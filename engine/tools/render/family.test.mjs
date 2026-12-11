import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import render, { PLUGIN, TOOLS_PLUGIN } from "./family.mjs";
import { filesOfPresent } from "./show.mjs";

test("the render family is a sound declaration", () => {
  assert.deepEqual(problemsOfFamily(render), []);
});

test("present mounts tool-present and the family's plugin, which asks the client to show what is presented", () => {
  const out = render.compile({ tools: ["present"] });
  assert.deepEqual(out.preset, [{ id: "tool-present", name: "@deepseek-ai/dsh-tool-present" }, { id: "littlewhale-render", name: PLUGIN }]);
  assert.deepEqual(out.surface, { present: { from: "present" } });
});

test("chart and render_html are mounted in the tools plugin", () => {
  const out = render.compile({ agent: { name: "Lead" }, tools: ["chart", "render_html"], client: { shows: ["chart", "html"] } });
  assert.deepEqual(out.preset, [{ id: "littlewhale-render-tools", name: TOOLS_PLUGIN, config: { tools: ["chart", "render_html"] } }]);
  assert.deepEqual(Object.keys(out.surface), ["chart", "render_html"]);
  assert.deepEqual(out.notes ?? [], []);
});

test("chart and render_html declare the kind the client must show as a need", () => {
  const needs = Object.fromEntries(render.tools.map((tool) => [tool.id, tool.needs ?? {}]));
  assert.deepEqual(needs, { present: {}, chart: { shows: "chart" }, render_html: { shows: "html" } });
});

test("a present result gives its files with their descriptions", () => {
  assert.deepEqual(filesOfPresent({ turn: 2, files: [{ path: "/a.md", description: "A.", extra: 1 }, { path: "/b.md" }] }), [
    { path: "/a.md", description: "A." },
    { path: "/b.md", description: null },
  ]);
});

test("a present result without files gives none", () => {
  assert.deepEqual(filesOfPresent({ files: [] }), []);
  assert.deepEqual(filesOfPresent({ files: [{ path: "" }] }), []);
  assert.deepEqual(filesOfPresent(undefined), []);
});
