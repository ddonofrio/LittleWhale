import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { chosenFolders, commandTools, dataPlaces, installationOf, launcherPaths, mergeGrants, programKind } from "./tool-folders.mjs";

const skip = process.platform === "win32" && "the OS sandbox has no backend on Windows";

/** A temporary home, and what builds tools in it. */
function makeHome(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lw-tools-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const environment = join(root, "environment");
  mkdirSync(home);
  mkdirSync(environment);
  const write = (path, text, mode = 0o644) => {
    const file = join(home, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    chmodSync(file, mode);
    return file;
  };
  const link = (path, target) => {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    symlinkSync(target, join(home, path));
  };
  const engineHome = join(home, ".littlewhale");
  const tools = (folders, more = {}) => {
    const { complete, ...grant } = commandTools({
      path: folders.map((folder) => (folder.startsWith("/") ? folder : join(home, folder))).join(":"),
      closed: (path) => path.startsWith(`${root}/`), writable: [environment], places: dataPlaces({ home, engineHome }), engineHome, ...more,
    });
    return { complete, folders: grant.folders.map((path) => path.replace(`${home}/`, "")), files: grant.files.map((path) => path.replace(`${home}/`, "")), links: grant.links };
  };
  return { root, home, environment, write, link, tools, native: (path) => write(path, Buffer.from("cffaedfe00", "hex"), 0o755), script: (path, text) => write(path, text, 0o755) };
}

test("a program linked from a PATH folder opens the release it belongs to, and nothing beside it", { skip }, (t) => {
  const { home, native, script, link, write, tools } = makeHome(t);
  native(".local/share/node-v24.1.0/bin/node");
  script(".local/share/node-v24.1.0/lib/node_modules/npm/bin/npm-cli.js", "#!/usr/bin/env node\n");
  link(".local/share/node-v24.1.0/bin/npm", "../lib/node_modules/npm/bin/npm-cli.js");
  link(".local/bin/node", join(home, ".local/share/node-v24.1.0/bin/node"));
  link(".local/bin/npm", "../share/node-v24.1.0/bin/npm");
  write(".local/share/keyrings/login.keyring", "secret");
  const found = tools([".local/bin"]);
  assert.deepEqual(found.folders, [".local/share/node-v24.1.0"]);
  assert.deepEqual(found.files, []);
  assert.deepEqual(found.links, [
    { path: join(home, ".local/bin/node"), target: join(home, ".local/share/node-v24.1.0/bin/node") },
    { path: join(home, ".local/bin/npm"), target: "../share/node-v24.1.0/bin/npm" },
  ]);
});

test("a PATH folder that is itself a release's bin, reached through a link, opens the release", { skip }, (t) => {
  const { home, native, link, tools } = makeHome(t);
  native(".sdk/candidates/java/21.0.2-tem/bin/java");
  link(".sdk/candidates/java/current", "21.0.2-tem");
  const found = tools([".sdk/candidates/java/current/bin"]);
  assert.deepEqual(found.folders, [".sdk/candidates/java/21.0.2-tem"]);
  assert.deepEqual(found.links, [{ path: join(home, ".sdk/candidates/java/current"), target: "21.0.2-tem" }]);
});

test("an installation without a version opens only the parts that hold programs, not what a tool keeps beside them", { skip }, (t) => {
  const { native, write, tools } = makeHome(t);
  native(".cargo/bin/cargo");
  write(".cargo/credentials.toml", "secret");
  native(".local/bin/uv");
  write(".local/lib/python3.12/site-packages/black.py", "");
  write(".local/share/keyrings/login.keyring", "secret");
  assert.deepEqual(tools([".cargo/bin", ".local/bin"]).folders, [".cargo/bin", ".local/bin", ".local/lib"]);
});

test("a virtual environment's script opens the environment and the interpreter it leads to", { skip }, (t) => {
  const { home, native, script, link, write, tools } = makeHome(t);
  native(".local/share/uv/python/cpython-3.13.1/bin/python3.13");
  link(".local/share/uv/tools/ruff/bin/python", join(home, ".local/share/uv/python/cpython-3.13.1/bin/python3.13"));
  write(".local/share/uv/tools/ruff/pyvenv.cfg", "");
  write(".local/share/uv/tools/ruff/lib/ruff.py", "");
  script(".local/share/uv/tools/ruff/bin/ruff", `#!${home}/.local/share/uv/tools/ruff/bin/python\n`);
  link(".local/bin/ruff", join(home, ".local/share/uv/tools/ruff/bin/ruff"));
  const tool = ".local/share/uv/tools/ruff";
  assert.deepEqual(tools([".local/bin"]).folders, [".local/share/uv/python/cpython-3.13.1", `${tool}/bin`, `${tool}/lib`, `${tool}/pyvenv.cfg`]);
});

test("a package manager's shim opens the packages it runs", { skip }, (t) => {
  const { script, write, tools } = makeHome(t);
  script("Library/pnpm/tsc", '#!/bin/sh\nbasedir=$(dirname "$0")\nexec node "$basedir/global/5/node_modules/typescript/bin/tsc" "$@"\n');
  write("Library/pnpm/global/5/node_modules/typescript/bin/tsc", "#!/usr/bin/env node\n");
  write("Library/pnpm/store/index.json", "");
  const found = tools(["Library/pnpm"]);
  assert.deepEqual(found.folders, ["Library/pnpm/global/5/node_modules"]);
  assert.deepEqual(found.files, ["Library/pnpm/tsc"]);
});

test("a program that stands alone in a project opens itself, not the project", { skip }, (t) => {
  const { native, link, write, tools } = makeHome(t);
  native("code/app/target/release/app");
  write("code/app/.env", "secret");
  link(".local/bin/app", "../../code/app/target/release/app");
  const found = tools([".local/bin"]);
  assert.deepEqual([found.folders, found.files], [[], ["code/app/target/release/app"]]);
});

test("a folder of the user's own on the PATH by mistake opens no more than the programs in it", { skip }, (t) => {
  const { write, script, native, tools } = makeHome(t);
  write(".ssh/id_ed25519", "-----BEGIN OPENSSH PRIVATE KEY-----", 0o755);
  write(".ssh/config", "Host x");
  write("notes.txt", "secret", 0o755);
  script("run.sh", "#!/bin/sh\necho hello\n");
  native("bin/tool");
  write("lib/diary.txt", "secret");
  const found = tools([".ssh", "", ".", "bin"]);
  assert.deepEqual([found.folders, found.files], [[], ["bin/tool", "run.sh"]]);
});

test("nothing in the engine's own home is opened", { skip }, (t) => {
  const { native, write, tools } = makeHome(t);
  native(".littlewhale/release-1.2/bin/tool");
  write(".littlewhale/providers.json", "secret");
  const found = tools([".littlewhale/release-1.2/bin", ".littlewhale"]);
  assert.deepEqual([found.folders, found.files], [[], []]);
});

test("a project under version control is not opened whole for a version in its name", { skip }, (t) => {
  const { native, write, tools } = makeHome(t);
  native("code/app-2.0/bin/app");
  write("code/app-2.0/.git/HEAD", "");
  write("code/app-2.0/.env", "secret");
  assert.deepEqual(tools(["code/app-2.0/bin"]).folders, ["code/app-2.0/bin"]);
});

test("nothing is opened through a folder commands can write", { skip }, (t) => {
  const { home, environment, native, link, tools } = makeHome(t);
  native("private-1.0/bin/tool");
  symlinkSync(join(home, "private-1.0/bin/tool"), join(environment, "planted"));
  link(".local/bin/planted", join(environment, "planted"));
  const found = tools([environment, ".local/bin"]);
  assert.deepEqual([found.folders, found.files, found.links], [[], [], []]);
});

test("an installation's part that links out of it is not followed", { skip }, (t) => {
  const { native, link, write, tools } = makeHome(t);
  native(".venv/bin/python");
  write("Documents/diary.txt", "secret");
  link(".venv/lib", "../Documents");
  assert.deepEqual(tools([".venv/bin"]).folders, [".venv/bin"]);
});

test("the programs past the bound are left out, and the grant says it is not complete", { skip }, (t) => {
  const { native, tools } = makeHome(t);
  native("a/one");
  native("a/two");
  assert.equal(tools(["a"]).complete, true);
  const cut = tools(["a"], { maxPrograms: 1 });
  assert.deepEqual([cut.complete, cut.files], [false, ["a/one"]]);
});

test("a file is a program by its first bytes", () => {
  assert.equal(programKind(Buffer.from("#!/bin/sh")), "script");
  assert.equal(programKind(Buffer.from("7f454c46", "hex")), "native");
  assert.equal(programKind(Buffer.from("cafebabe", "hex")), "native");
  assert.equal(programKind(Buffer.from("-----BEGIN")), null);
  assert.equal(programKind(Buffer.alloc(0)), null);
});

test("a launcher's paths are its interpreter and, in a shell script, what its text names", () => {
  assert.deepEqual(launcherPaths("#!/u/venv/bin/python -s\nopen('/u/secret')\n", ["/b"]), ["/u/venv/bin/python"]);
  assert.deepEqual(launcherPaths('#!/usr/bin/env bash\nexport ROOT="/u/.pyenv"\nexec "/u/.pyenv/libexec/pyenv" exec "$@"\n', ["/b"]), ["/usr/bin/env", "/u/.pyenv", "/u/.pyenv/libexec/pyenv"]);
  assert.deepEqual(launcherPaths('#!/bin/sh\nexec node "$basedir/../x/cli.js"\n', ["/b/bin", "/c/bin"]), ["/bin/sh", "/b/x/cli.js", "/c/x/cli.js"]);
});

test("a home whose name looks like a version is not a release", () => {
  const places = ["/Users/ana.2.0", "/Users/ana.2.0/.local/share"];
  const isPlace = (folder) => places.includes(folder) || folder === "/Users" || folder === "/";
  const keeps = (folder) => places.some((place) => place === folder || place.startsWith(`${folder}/`));
  const exists = (path) => ["/Users/ana.2.0/.tool/bin", "/Users/ana.2.0/.tool/lib"].includes(path);
  assert.deepEqual(installationOf("/Users/ana.2.0/.tool/bin/x", { isPlace, keeps, exists }).parts, ["/Users/ana.2.0/.tool/bin", "/Users/ana.2.0/.tool/lib"]);
});

test("the user's list opens each folder whole, from ~ too, and names the entries that lead nowhere", { skip }, (t) => {
  const { home, write, link, environment } = makeHome(t);
  write(".rustup/toolchains/stable/bin/rustc", "");
  link("toolchains", ".rustup/toolchains");
  const chosen = chosenFolders(["~/.rustup", "~/toolchains", "~/gone", "relative"], { home, writable: [environment] });
  assert.deepEqual(chosen.folders, [join(home, ".rustup")]);
  assert.deepEqual(chosen.links, [{ path: join(home, "toolchains"), target: ".rustup/toolchains" }]);
  assert.deepEqual(chosen.missing, ["~/gone", "relative"]);
  const merged = mergeGrants({ folders: ["/a"], files: ["/a/x", "/b"], links: [] }, { folders: ["/a/c"], files: [], links: [] });
  assert.deepEqual(merged, { folders: ["/a"], files: ["/b"], links: [] });
  assert.equal(existsSync(join(home, "gone")), false);
});
