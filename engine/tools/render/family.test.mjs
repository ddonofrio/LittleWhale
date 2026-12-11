import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import render, { NOT_SHOWN, PLUGIN, TOOLS_PLUGIN } from "./family.mjs";
import { showOfPresent } from "./show.mjs";

test("the render family is a sound declaration", () => {
  assert.deepEqual(problemsOfFamily(render), []);
});

test("present mounts tool-present and the family's plugin, which asks the client to show what is presented", () => {
  const out = render.compile({ tools: ["present"] });
  assert.deepEqual(out.preset, [{ id: "tool-present", name: "@deepseek-ai/dsh-tool-present" }, { id: "littlewhale-render", name: PLUGIN }]);
  assert.deepEqual(out.surface, { present: { from: "present" } });
});

test("chart and render_html are mounted in the tools plugin when the client shows charts and pages", () => {
  const out = render.compile({ agent: { name: "Lead" }, tools: ["chart", "render_html"], client: { shows: ["chart", "html"] } });
  assert.deepEqual(out.preset, [{ id: "littlewhale-render-tools", name: TOOLS_PLUGIN, config: { tools: ["chart", "render_html"] } }]);
  assert.deepEqual(Object.keys(out.surface), ["chart", "render_html"]);
  assert.deepEqual(out.notes, []);
});

test("a tool the client cannot draw is not offered, and a note says what the client must show", () => {
  const out = render.compile({ agent: { name: "Lead" }, tools: ["present", "chart", "render_html"], client: { shows: ["chart"] } });
  assert.deepEqual(Object.keys(out.surface), ["present", "chart"]);
  assert.deepEqual(out.notes, [NOT_SHOWN("render_html", "Lead", "html")]);
  assert.equal(out.notes[0], 'The tool render_html is not offered to Lead: it needs a client that shows HTML pages (client.shows "html"), and this node\'s client does not.');
});

test("a present result becomes a show event of its files, keeping only paths and descriptions", () => {
  assert.deepEqual(showOfPresent({ session: "s", value: { turn: 2, files: [{ path: "/a.md", description: "A.", extra: 1 }, { path: "/b.md" }] } }), {
    what: "file",
    session: "s",
    turn: 2,
    files: [{ path: "/a.md", description: "A." }, { path: "/b.md" }],
  });
});

test("a present result without files shows nothing", () => {
  assert.equal(showOfPresent({ session: "s", value: { files: [] } }), null);
  assert.equal(showOfPresent({ session: "s", value: { files: [{ path: "" }] } }), null);
  assert.deepEqual(showOfPresent({ value: { files: [{ path: "/a" }] } }), { what: "file", session: null, turn: null, files: [{ path: "/a" }] });
});
