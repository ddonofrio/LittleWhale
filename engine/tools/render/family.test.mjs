import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import render, { PLUGIN } from "./family.mjs";
import { showOfPresent } from "./show.mjs";

test("the render family is a sound declaration", () => {
  assert.deepEqual(problemsOfFamily(render), []);
});

test("present mounts tool-present and the family's plugin, which asks the client to show what is presented", () => {
  const out = render.compile({ tools: ["present"] });
  assert.deepEqual(out.preset, [{ id: "tool-present", name: "@deepseek-ai/dsh-tool-present" }, { id: "littlewhale-render", name: PLUGIN }]);
  assert.deepEqual(out.surface, { present: { from: "present" } });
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
