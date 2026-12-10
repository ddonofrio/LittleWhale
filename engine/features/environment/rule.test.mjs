import assert from "node:assert/strict";
import { homedir } from "node:os";
import { test } from "node:test";
import { askText, decide, isInside, pathsOf, readOnlyText, refusalText, resolvePath } from "./rule.mjs";

const FOLDER = "/work/env";
const call = (tool, args, outside = "refuse") => decide({ tool, args, folder: FOLDER, outside });

test("a path inside the folder is inside; a sibling with the same prefix is not", () => {
  assert.ok(isInside(FOLDER, "/work/env"));
  assert.ok(isInside(FOLDER, "/work/env/a/b.txt"));
  assert.ok(!isInside(FOLDER, "/work/env-other/a.txt"));
  assert.ok(!isInside(FOLDER, "/work"));
  assert.ok(isInside(FOLDER, "/work/env/..hidden"));
});

test("relative paths resolve inside the folder, and `~` is the home folder", () => {
  assert.equal(resolvePath("a.txt", FOLDER), "/work/env/a.txt");
  assert.equal(resolvePath("../x", FOLDER), "/work/x");
  assert.equal(resolvePath("~/notes", FOLDER), `${homedir()}/notes`);
});

test("the paths of a patch are the files it adds, updates, deletes, and moves to", () => {
  const input = "*** Begin Patch\n*** Add File: a.txt\n+hi\n*** Update File: /etc/hosts\n*** Move to: b.txt\n*** Delete File: c.txt\n*** End Patch";
  assert.deepEqual(pathsOf("apply_patch", { input }), ["a.txt", "/etc/hosts", "b.txt", "c.txt"]);
});

test("a glob pattern reaches outside only through an absolute prefix", () => {
  assert.deepEqual(pathsOf("glob", { pattern: "**/*.js" }), []);
  assert.deepEqual(pathsOf("glob", { pattern: "/etc/*.conf" }), ["/etc"]);
  assert.deepEqual(pathsOf("glob", { pattern: "/*" }), ["/"]);
  assert.deepEqual(pathsOf("glob", { pattern: "/etc/hosts", path: "src" }), ["src", "/etc/hosts"]);
});

test("a call inside the folder is allowed under every value", () => {
  for (const outside of ["refuse", "ask", "allow-reads"]) {
    assert.deepEqual(call("read", { file_path: "a.txt" }, outside), { kind: "allow" });
    assert.deepEqual(call("write", { file_path: "/work/env/b.txt" }, outside), { kind: "allow" });
    assert.deepEqual(call("grep", { pattern: "x" }, outside), { kind: "allow" });
  }
});

test("under refuse, a read and a write outside are refused with a sentence naming the folder", () => {
  assert.deepEqual(call("read", { file_path: "/etc/hosts" }), { kind: "deny", reason: refusalText("read", "/etc/hosts", FOLDER) });
  assert.deepEqual(call("write", { file_path: "../x.txt" }), { kind: "deny", reason: refusalText("write", "/work/x.txt", FOLDER) });
  assert.equal(refusalText("read", "/etc/hosts", FOLDER), "read was refused: /etc/hosts is outside this agent's folder, /work/env. Use a path inside /work/env.");
});

test("under allow-reads, a read outside passes and a write outside is refused", () => {
  assert.deepEqual(call("read", { file_path: "/etc/hosts" }, "allow-reads"), { kind: "allow" });
  assert.deepEqual(call("glob", { pattern: "*", path: "/etc" }, "allow-reads"), { kind: "allow" });
  assert.deepEqual(call("edit", { file_path: "/etc/hosts" }, "allow-reads"), { kind: "deny", reason: readOnlyText("edit", "/etc/hosts", FOLDER) });
  assert.equal(readOnlyText("edit", "/etc/hosts", FOLDER), "edit was refused: /etc/hosts is outside this agent's folder, /work/env, where it may read but not write. Write inside /work/env.");
});

test("under ask, a call outside asks, with a reason naming the path and the folder", () => {
  assert.deepEqual(call("read", { file_path: "/etc/hosts" }, "ask"), { kind: "ask", reason: askText("read", "/etc/hosts", FOLDER) });
  assert.equal(askText("read", "/etc/hosts", FOLDER), "read wants to reach /etc/hosts, outside the folder /work/env.");
});

test("a patch with one file outside is decided by that file", () => {
  const input = "*** Begin Patch\n*** Add File: ok.txt\n+a\n*** Add File: /tmp/away.txt\n+b\n*** End Patch";
  assert.equal(call("apply_patch", { input }).kind, "deny");
  assert.equal(call("apply_patch", { input: "*** Begin Patch\n*** Add File: ok.txt\n+a\n*** End Patch" }).kind, "allow");
});

test("a tool the rule does not know is allowed", () => {
  assert.deepEqual(call("bash", { command: "cat /etc/hosts" }), { kind: "allow" });
});
