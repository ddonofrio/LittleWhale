import assert from "node:assert/strict";
import { homedir } from "node:os";
import { test } from "node:test";
import { askText, decide, folderPattern, isInside, pathsOf, readOnlyText, refusalText, resolvePath } from "./rule.mjs";

const FOLDER = "/work/env";
/** The files family's and a few other families' declarations, as their family.mjs give them. */
const TOOLS = {
  read: { paths: ["file_path"], readOnly: true },
  write: { paths: ["file_path"] },
  edit: { paths: ["file_path"] },
  apply_patch: { paths: [{ arg: "input", as: "patch" }] },
  glob: { paths: ["path", { arg: "pattern", as: "glob" }], readOnly: true },
  grep: { paths: ["path"], readOnly: true },
  bash: { paths: ["workdir"], commands: ["command"] },
  present: { paths: ["files[].path"], readOnly: true },
  web_fetch: { urls: ["url"], readOnly: true },
};
const call = (tool, args, outside = "refuse", real) => decide({ tool, args, declaration: TOOLS[tool], folder: FOLDER, outside, real });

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

test("the paths of a call are its declared path arguments, and addresses are not read", () => {
  assert.deepEqual(pathsOf(TOOLS.glob, { pattern: "**/*.js" }), []);
  assert.deepEqual(pathsOf(TOOLS.glob, { pattern: "/etc/*.conf" }), ["/etc"]);
  assert.deepEqual(pathsOf(TOOLS.present, { files: [{ path: "a.png" }, { path: "/tmp/b.png" }] }), ["a.png", "/tmp/b.png"]);
  assert.deepEqual(pathsOf(TOOLS.web_fetch, { url: "file:///etc/hosts" }), []);
  assert.deepEqual(pathsOf(TOOLS.bash, { command: "cat /etc/hosts" }), []);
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

test("a relative path that climbs out through a subfolder is outside", () => {
  assert.equal(call("read", { file_path: "sub/../../x" }).kind, "deny");
});

test("a path is compared after its links are resolved", () => {
  const real = (path) => path.replace("/work/env/link", "/Users/x");
  assert.deepEqual(call("read", { file_path: "link/file" }, "refuse", real), { kind: "deny", reason: refusalText("read", "/work/env/link/file", FOLDER) });
});

test("under allow-reads, a tool declared read-only passes outside and any other tool is refused", () => {
  assert.deepEqual(call("read", { file_path: "/etc/hosts" }, "allow-reads"), { kind: "allow" });
  assert.deepEqual(call("glob", { pattern: "*", path: "/etc" }, "allow-reads"), { kind: "allow" });
  assert.deepEqual(call("edit", { file_path: "/etc/hosts" }, "allow-reads"), { kind: "deny", reason: readOnlyText("edit", "/etc/hosts", FOLDER) });
  assert.equal(call("bash", { command: "ls", workdir: "/tmp" }, "allow-reads").kind, "deny");
  assert.equal(readOnlyText("edit", "/etc/hosts", FOLDER), "edit was refused: /etc/hosts is outside this agent's folder, /work/env, where it may read but not write. Write inside /work/env.");
});

test("under ask, a call outside asks, with a reason naming the path and the folder", () => {
  assert.deepEqual(call("read", { file_path: "/etc/hosts" }, "ask"), { kind: "ask", reason: askText("read", "/etc/hosts", FOLDER), path: "/etc/hosts" });
  assert.equal(askText("read", "/etc/hosts", FOLDER), "read wants to reach /etc/hosts, outside the folder /work/env.");
});

test("a patch with one file outside is decided by that file", () => {
  const input = "*** Begin Patch\n*** Add File: ok.txt\n+a\n*** Add File: /tmp/away.txt\n+b\n*** End Patch";
  assert.equal(call("apply_patch", { input }).kind, "deny");
  assert.equal(call("apply_patch", { input: "*** Begin Patch\n*** Add File: ok.txt\n+a\n*** End Patch" }).kind, "allow");
});

test("a shell's working folder is checked, and its command's text is not", () => {
  assert.equal(call("bash", { command: "ls", workdir: "/tmp" }).kind, "deny");
  assert.deepEqual(call("bash", { command: "cat /etc/hosts" }), { kind: "allow" });
});

test("a tool that declares no path or address is allowed", () => {
  assert.deepEqual(decide({ tool: "todo_write", args: { path: "/etc" }, declaration: undefined, folder: FOLDER, outside: "refuse" }), { kind: "allow" });
});

test("an approval to reach a path outside is asked for its folder, as Kilo Code writes it", () => {
  assert.equal(folderPattern("/etc/hosts"), "/etc/*");
  assert.equal(folderPattern("/etc", true), "/etc/*");
});
