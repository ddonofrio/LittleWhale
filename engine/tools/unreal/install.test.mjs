import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { EMPTY_PATH_TEXT, hookBlock, NO_PROJECT_TEXT, projectFolderOf, TOOLSETS, withHooks } from "./hooks.mjs";
import { installUnrealTools, PYTHON_DIR, projectRoot } from "./install.mjs";

const VENDOR = fileURLToPath(new URL("../../../vendor/unsloth/studio/backend/integrations/unreal/", import.meta.url));

/** A temporary folder, removed when the test ends. */
function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), "lw-unreal-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A temporary Unreal project folder. */
function project(t) {
  const dir = folder(t);
  writeFileSync(join(dir, "MyGame.uproject"), "{}");
  return dir;
}

const LEVEL_HOOK = `# Unsloth level tools (installed by Unsloth Studio)
try:
    import unsloth_level_tools
except ImportError as _unsloth_exc:
    import unreal

    unreal.log_warning(f"Unsloth level tools not loaded (enable the Unreal MCP plugin): {_unsloth_exc}")
else:
    unsloth_level_tools.register_when_ready()
`;

test("the Python files are Unsloth Studio's, byte for byte", () => {
  for (const name of ["unsloth_game_tools.py", "unsloth_level_tools.py"]) {
    assert.ok(readFileSync(join(PYTHON_DIR, name)).equals(readFileSync(join(VENDOR, name))), name);
  }
});

test("a hook block is Studio's guarded import of its toolset", () => {
  assert.equal(hookBlock(TOOLSETS[0]), LEVEL_HOOK);
});

test("withHooks writes both blocks into an empty file, level tools first", () => {
  assert.equal(withHooks(""), `${LEVEL_HOOK}\n${hookBlock(TOOLSETS[1])}`);
});

test("withHooks keeps a file's own lines and adds only the blocks it lacks", () => {
  assert.equal(withHooks("import foo\n\n\n"), `import foo\n\n${LEVEL_HOOK}\n${hookBlock(TOOLSETS[1])}`);
  const once = withHooks("import foo\n");
  assert.equal(withHooks(once), once);
  assert.equal(withHooks(LEVEL_HOOK), `${LEVEL_HOOK}\n${hookBlock(TOOLSETS[1])}`);
});

test("projectFolderOf reads a quoted path, a home path, and a .uproject file", () => {
  assert.equal(projectFolderOf('  "/games/My Game"  ', "/home/u"), "/games/My Game");
  assert.equal(projectFolderOf("~/games/x", "/home/u"), "/home/u/games/x");
  assert.equal(projectFolderOf("/games/x/X.uproject", "/home/u"), "/games/x");
  assert.equal(projectFolderOf("C:\\Games\\X\\X.UPROJECT", "/home/u"), "C:\\Games\\X");
  assert.throws(() => projectFolderOf(' "" ', "/home/u"), { message: EMPTY_PATH_TEXT });
});

test("projectRoot refuses a folder without a .uproject file", (t) => {
  const dir = folder(t);
  assert.throws(() => projectRoot(dir), { message: NO_PROJECT_TEXT(dir) });
  assert.throws(() => projectRoot(join(dir, "missing")), { message: NO_PROJECT_TEXT(join(dir, "missing")) });
});

test("install copies both toolsets into Content/Python and hooks them into init_unreal.py", (t) => {
  const dir = project(t);
  const { files, restartRequired } = installUnrealTools(join(dir, "MyGame.uproject"));
  const python = join(dir, "Content", "Python");
  assert.deepEqual(files, [join(python, "unsloth_level_tools.py"), join(python, "unsloth_game_tools.py"), join(python, "init_unreal.py")]);
  assert.equal(restartRequired, true);
  assert.ok(readFileSync(files[0]).equals(readFileSync(join(PYTHON_DIR, "unsloth_level_tools.py"))));
  assert.equal(readFileSync(files[2], "utf8"), withHooks(""));
});

test("install is safe to repeat and keeps the project's own init_unreal.py", (t) => {
  const dir = project(t);
  const python = join(dir, "Content", "Python");
  mkdirSync(python, { recursive: true });
  writeFileSync(join(python, "init_unreal.py"), "print('mine')\n");
  installUnrealTools(dir, { home: dir });
  installUnrealTools(dir, { home: dir });
  const text = readFileSync(join(python, "init_unreal.py"), "utf8");
  assert.ok(text.startsWith("print('mine')\n\n"));
  for (const { marker } of TOOLSETS) assert.equal(text.split(marker).length, 2, marker);
});

/** Stand-ins for the modules Unreal Editor provides, so the hook runs in a plain Python. */
const STUB_UNREAL = `
log_lines = []
def log(text): print("LOG", text)
def log_warning(text): print("WARN", text)
def uclass():
    return lambda cls: cls
class ToolsetDefinition: pass
def register_slate_post_tick_callback(fn): return 1
def unregister_slate_post_tick_callback(handle): pass
`;
const STUB_REGISTRY = `
def tool_call(fn): return fn
`;
const STUB_REGISTRATION = `
class Registration:
    def __init__(self, classes): self.classes = classes
    def register(self): return True
`;

/** Run the project's init_unreal.py in Python with the stand-ins, with or without the toolset registry. */
function runHook(t, python, registry) {
  const stubs = folder(t);
  writeFileSync(join(stubs, "unreal.py"), STUB_UNREAL);
  if (registry) {
    mkdirSync(join(stubs, "toolset_registry"));
    writeFileSync(join(stubs, "toolset_registry", "__init__.py"), STUB_REGISTRY);
    writeFileSync(join(stubs, "toolset_registry", "registration.py"), STUB_REGISTRATION);
  }
  const code = "import sys; sys.path[:0] = sys.argv[1:3]; exec(open(sys.argv[3]).read())";
  return execFileSync("python3", ["-I", "-c", code, stubs, python, join(python, "init_unreal.py")], { encoding: "utf8" });
}

const hasPython = spawnSync("python3", ["--version"]).status === 0;

test("the installed hook registers both toolsets when Epic's toolset registry is there", { skip: !hasPython && "no python3 on the PATH" }, (t) => {
  const dir = project(t);
  installUnrealTools(dir);
  const out = runHook(t, join(dir, "Content", "Python"), true);
  assert.equal(out, "LOG Unsloth: registered unsloth_level_tools.LevelSaveTools\nLOG Unsloth: registered unsloth_game_tools.GameTemplateTools\n");
});

test("without Epic's toolset registry the hook warns and the editor's start-up goes on", { skip: !hasPython && "no python3 on the PATH" }, (t) => {
  const dir = project(t);
  installUnrealTools(dir);
  const out = runHook(t, join(dir, "Content", "Python"), false);
  assert.equal(out, "WARN Unsloth level tools not loaded (enable the Unreal MCP plugin): No module named 'toolset_registry'\nWARN Unsloth game tools not loaded (enable the Unreal MCP plugin): No module named 'toolset_registry'\n");
});
