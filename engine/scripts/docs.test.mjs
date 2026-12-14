import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { anchorOf, documents, kindText, needsText, ownerOf, README_BEGIN, README_END, renderFamilyIndex, renderFeatureIndex, REPOSITORY, valueText, withCounts, withGenerated } from "./docs.mjs";

test("every generated document is what npm run docs writes", async () => {
  for (const document of await documents()) {
    const text = await readFile(join(REPOSITORY, document.path), "utf8").catch(() => null);
    assert.ok(text === document.text, `${document.path} is not what the registries say. Run \`npm run docs\` and commit the result.`);
  }
});

test("an anchor is made as GitHub makes it", () => {
  assert.equal(anchorOf("Turns (`turn-lifecycle`)"), "turns-turn-lifecycle");
  assert.equal(anchorOf("`createEngine(options)`"), "createengineoptions");
  assert.equal(anchorOf("Ask the user"), "ask-the-user");
});

test("an option's kind and values are said in words", () => {
  assert.equal(kindText({ kind: "number", min: 0, max: 10, unlimited: true }), "number: 0 to 10, or no limit");
  assert.equal(kindText({ kind: "select", choices: [{ id: "a", label: "Alpha" }] }), "select: `a` (Alpha)");
  assert.equal(valueText({ kind: "number" }, null), "no limit");
  assert.equal(valueText({ kind: "toggle" }, false), "off");
  assert.equal(valueText({ kind: "list" }, []), "none");
  assert.equal(valueText({ kind: "text" }, "a`b"), "``a`b``");
});

test("what a tool needs and whose it is are said in words", () => {
  assert.equal(needsText({ id: "x", needs: { binary: "git" } }), "the program `git`");
  assert.equal(needsText({ id: "x", needs: { platform: "win32", client: "questions" } }), "Windows; a client that answers questions");
  assert.equal(needsText({ id: "chart", needs: { shows: "chart" } }), "a client that shows `chart`");
  assert.equal(ownerOf("vendor/kilo/files/read.json"), "Kilo Code");
  assert.equal(ownerOf("littlewhale/agents/subagent.json"), "LittleWhale");
});

test("the counts replace what lies between the README's markers", () => {
  const readme = `before\n${README_BEGIN}\nold\n${README_END}\nafter\n`;
  assert.equal(withCounts(readme, `${README_BEGIN}\nnew\n${README_END}`), `before\n${README_BEGIN}\nnew\n${README_END}\nafter\n`);
  assert.throws(() => withCounts("no markers", "x"), /no "<!-- begin/);
});

test("npm run docs writes the folder lists of features/README.md and tools/README.md", async () => {
  const paths = (await documents()).map((document) => document.path);
  assert.ok(paths.includes("engine/features/README.md"));
  assert.ok(paths.includes("engine/tools/README.md"));
});

test("the features' list links each folder's README by group, with the summary its feature declares", () => {
  const features = [
    { id: "b-two", title: "Two", summary: "What two does." },
    { id: "a-one", title: "One", summary: "What one | does." },
  ];
  const text = renderFeatureIndex({ features, groups: [{ id: "g", title: "Group", features: ["b-two", "a-one", "missing"] }, { id: "e", title: "Empty", features: [] }] });
  assert.equal(
    text,
    [
      README_BEGIN,
      "### Group",
      "",
      "| Folder | Feature | What it does |",
      "|---|---|---|",
      "| [`b-two/`](b-two/README.md) | Two | What two does. |",
      "| [`a-one/`](a-one/README.md) | One | What one \\| does. |",
      README_END,
    ].join("\n"),
  );
});

test("the families' list links each folder's README in alphabetical order, with the tools it runs", () => {
  const families = [
    { id: "shell", title: "Shell", tools: [{ id: "bash" }] },
    { id: "files", title: "Files", tools: [{ id: "read" }, { id: "write" }] },
  ];
  assert.equal(
    renderFamilyIndex({ families }),
    [
      README_BEGIN,
      "| Folder | Family | Tools |",
      "|---|---|---|",
      "| [`files/`](files/README.md) | Files | `read`, `write` |",
      "| [`shell/`](shell/README.md) | Shell | `bash` |",
      README_END,
    ].join("\n"),
  );
});

test("a generated part replaces what lies between a file's markers, and a file without them is named", () => {
  const text = `top\n${README_BEGIN}\nold\n${README_END}\n`;
  assert.equal(withGenerated(text, `${README_BEGIN}\nnew\n${README_END}`, "engine/features/README.md"), `top\n${README_BEGIN}\nnew\n${README_END}\n`);
  assert.throws(() => withGenerated("no markers", "x", "engine/tools/README.md"), /engine\/tools\/README\.md has no "<!-- begin/);
});
