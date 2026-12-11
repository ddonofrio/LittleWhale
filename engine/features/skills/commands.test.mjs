import assert from "node:assert/strict";
import { test } from "node:test";
import { commandFiles, commandList, controlCommand, controlResultText, expandTemplate, parseCommandLine, parseTemplateFile, putShellOutputs, shellCommandsOf, tokenize } from "./commands.mjs";

test("a command is / at the start, a lowercase name, then the end or whitespace", () => {
  assert.deepEqual(parseCommandLine("/review a b"), { name: "review", input: "a b" });
  assert.deepEqual(parseCommandLine("/compact"), { name: "compact", input: "" });
  assert.deepEqual(parseCommandLine("/plan\nline two"), { name: "plan", input: "line two" });
  for (const text of ["review", " /review", "/Review", "/usr/bin ls", "/a/b"]) assert.equal(parseCommandLine(text), null);
});

test("arguments split on whitespace, and a quoted run stays whole without its quotes", () => {
  assert.deepEqual(tokenize(`a "b c" 'd' e`), ["a", "b c", "d", "e"]);
});

test("$ARGUMENTS takes the whole input, the highest $N takes the rest, and without placeholders the input follows a blank line", () => {
  assert.equal(expandTemplate("Review $ARGUMENTS now.", "a b"), "Review a b now.");
  assert.equal(expandTemplate("first=$1 rest=$2", "x y z"), "first=x rest=y z");
  assert.equal(expandTemplate("$1 and $3", "x"), "x and ");
  assert.equal(expandTemplate("Do the thing.", "with care"), "Do the thing.\n\nwith care");
  assert.equal(expandTemplate("Do the thing.", "  "), "Do the thing.");
});

test("a template's !`cmd` commands are found in order and replaced by their outputs", () => {
  assert.deepEqual(shellCommandsOf("a !`date` b !`ls -1`"), ["date", "ls -1"]);
  assert.equal(putShellOutputs("a !`date` b !`ls`", ["D", "L"]), "a D b L");
});

test("a command file's front matter gives its description, agent, model, and subtask", () => {
  assert.deepEqual(parseTemplateFile("---\ndescription: Review code\nagent: coder\nsubtask: true\n---\n\nReview $ARGUMENTS\n"), { description: "Review code", agent: "coder", model: null, subtask: true, template: "Review $ARGUMENTS" });
  assert.deepEqual(parseTemplateFile("Just text $1"), { description: "", agent: null, model: null, subtask: null, template: "Just text $1" });
});

test("control commands map to the node commands they run", () => {
  assert.deepEqual(controlCommand("compact", "", "s"), { command: "compact", params: { session: "s" } });
  assert.deepEqual(controlCommand("plan", "draft it", "s"), { command: "plan-mode", params: { session: "s", active: true, text: "draft it" } });
  assert.deepEqual(controlCommand("plan", "off", "s"), { command: "plan-mode", params: { session: "s", active: false } });
  assert.deepEqual(controlCommand("goal", "", "s"), { command: "goal", params: { session: "s", action: "show" } });
  assert.deepEqual(controlCommand("goal", "pause", "s"), { command: "goal", params: { session: "s", action: "pause" } });
  assert.deepEqual(controlCommand("goal", "ship it", "s"), { command: "goal", params: { session: "s", action: "create", objective: "ship it" } });
  assert.deepEqual(controlCommand("permission", " ask ", "s"), { command: "permission-mode", params: { session: "s", mode: "ask" } });
  assert.equal(controlCommand("review", "", "s"), null);
  assert.equal(controlResultText("plan", { text: "Plan mode on." }), "Plan mode on.");
  assert.equal(controlResultText("permission", { mode: "ask" }), "Permission mode: ask.");
});

test("a client's list of commands: the controls the node answers, then command files, then skills, each name once", async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = await mkdtemp(join(tmpdir(), "lw-commands-"));
  try {
    const [first, second] = [join(root, "a"), join(root, "b")];
    await mkdir(first);
    await mkdir(second);
    await writeFile(join(first, "review.md"), "---\ndescription: Review the change\n---\nReview $ARGUMENTS");
    await writeFile(join(second, "review.md"), "Shadowed");
    await writeFile(join(second, "Bad Name.md"), "Not a command name");
    await writeFile(join(second, "notes.txt"), "Not a command file");
    const files = commandFiles([first, second, join(root, "missing")]);
    assert.deepEqual(files, [{ name: "review", description: "Review the change" }]);
    const listed = commandList({ controls: ["plan", "compact"], files: [...files, { name: "compact", description: "" }], skills: [{ name: "pdf-tools", description: "PDFs" }, { name: "review" }, { name: "Upper" }] });
    assert.deepEqual(listed.map((item) => [item.name, item.kind]), [["compact", "control"], ["plan", "control"], ["review", "file"], ["pdf-tools", "skill"]]);
    assert.equal(listed[1].usage, "/plan [text] | /plan off");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
