// The environment feature's reading of what a call names, through the public API: paths that climb out, links that
// point out, glob prefixes, every declared path argument, a shell's working folder, its place before
// the permission rules, and the folder an "always" answer saves.
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

/** A folder outside every environment, holding `outside.txt`, removed when the test ends. */
async function awayFolder(t) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "lw-away-")));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, "outside.txt"), "far away");
  return folder;
}

/** Run each call under `outside: refuse`, and give the text of each result. */
async function refused(t, tools, script, spec = {}) {
  const { features = ["environment"], options = {}, ...rest } = spec;
  const h = await harness(t, { features, agents: [{ tools }], options: { ...options, environment: { outside: "refuse" } }, script: [...script, say("Done.")], ...rest });
  await h.send("Go.");
  return { h, texts: h.requests().slice(1).map((request) => toolResults(request).at(-1)?.text ?? "") };
}

const REFUSED = /^Error: \w+ was refused: .* is outside this agent.s folder/;

test("a relative path that climbs out of the folder is outside", async (t) => {
  covers(t, "environment#traversal-outside");
  const { texts } = await refused(t, ["read"], [call("read", { file_path: "sub/../../x.txt" })]);
  assert.match(texts[0], REFUSED);
});

test("a path through a link inside the folder that points outside is outside", async (t) => {
  covers(t, "environment#link-resolved");
  const away = await awayFolder(t);
  const h = await harness(t, { features: ["environment"], agents: [{ tools: ["read"] }], options: { environment: { outside: "refuse" } }, script: [call("read", { file_path: "link/outside.txt" }), say("Done.")] });
  await symlink(away, join(h.folder, "link"));
  await h.send("Read.");
  assert.match(toolResults(h.requests()[1]).at(-1).text, REFUSED);
});

test("a glob whose fixed folder is outside is outside", async (t) => {
  covers(t, "environment#glob-prefix");
  const { texts } = await refused(t, ["glob"], [call("glob", { pattern: "/etc/*" })]);
  assert.match(texts[0], REFUSED);
});

test("every declared path argument is checked: each of present's files", async (t) => {
  covers(t, "environment#declared-paths");
  const away = await awayFolder(t);
  const { texts } = await refused(t, ["present"], [call("present", { files: [{ path: "in.txt" }, { path: join(away, "outside.txt") }] })], { files: { "in.txt": "inside" }, client: { shows: ["file"] } });
  assert.match(texts[0], REFUSED);
});

test("a shell command whose working folder is outside is outside", async (t) => {
  covers(t, "environment#shell-workdir");
  const away = await awayFolder(t);
  const { texts } = await refused(t, ["bash"], [call("bash", { command: "ls", workdir: away, description: "List" }), call("bash", { command: "echo inside", description: "Echo" })]);
  assert.match(texts[0], REFUSED);
  assert.match(texts[1], /inside/);
});

test("a call outside is refused even when every permission rule allows it", async (t) => {
  covers(t, "environment#before-rules");
  const away = await awayFolder(t);
  const { texts } = await refused(t, ["read"], [call("read", { file_path: join(away, "outside.txt") })], {
    features: ["environment", "permission-rules"],
    options: { "permission-rules": { permissionRules: [{ permission: "*", pattern: "*", action: "allow" }] } },
  });
  assert.match(texts[0], REFUSED);
});

test("under ask, always for a path outside saves its folder, and a later call in that folder runs without asking", async (t) => {
  covers(t, "environment#always-folder");
  const away = await awayFolder(t);
  await writeFile(join(away, "other.txt"), "also far");
  const h = await harness(t, {
    features: ["environment", "approval-flow"],
    agents: [{ tools: ["read"] }],
    client: { approvals: true },
    options: { environment: { outside: "ask" } },
    answer: () => ({ choice: "always" }),
    script: [call("read", { file_path: join(away, "outside.txt") }), call("read", { file_path: join(away, "other.txt") }), say("Done.")],
  });
  await h.send("Read both.");
  const asked = h.eventsOf("interaction");
  assert.equal(asked.length, 1);
  assert.equal(asked[0].permission, "external_directory");
  assert.deepEqual(asked[0].always, [`${away}/*`]);
  assert.match(toolResults(h.requests()[2]).at(-1).text, /also far/);
});
