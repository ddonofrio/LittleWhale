import assert from "node:assert/strict";
import { test } from "node:test";
import { aliasRuleProblems, aliasRuleText, askText, decide, deniedText, evaluate, hiddenTools, ignoreRules, pathMatches, permissionOf, riskText, subjectsOf, wildcardMatch } from "./rule.mjs";

const FOLDER = "/work/env";
const TOOLS = {
  read: { paths: ["file_path"], readOnly: true },
  edit: { paths: ["file_path"] },
  bash: { paths: ["workdir"], commands: ["command"] },
  web_fetch: { urls: ["url"], readOnly: true },
};
const rule = (permission, pattern, action) => ({ permission, pattern, action });
const call = (tool, args, rules, extra = {}) => decide({ tool, args, declaration: TOOLS[tool], folder: FOLDER, rules, platform: "linux", ...extra });

test("the wildcard is anchored, * crosses / and spaces, ? is one character, and a trailing ' *' is optional", () => {
  assert.ok(wildcardMatch("src/a/b.ts", "src/*"));
  assert.ok(wildcardMatch("git status", "git status *"));
  assert.ok(wildcardMatch("git status -s", "git status *"));
  assert.ok(!wildcardMatch("git statusx", "git status *"));
  assert.ok(wildcardMatch("a.ts", "?.ts"));
  assert.ok(!wildcardMatch("ab.ts", "?.ts"));
  assert.ok(wildcardMatch("a\\b", "a/b"));
  assert.ok(!wildcardMatch("SRC/a", "src/*"));
  assert.ok(wildcardMatch("SRC/a", "src/*", true));
});

test("the last matching rule decides, and no match asks", () => {
  const rules = [rule("bash", "*", "allow"), rule("bash", "rm *", "deny")];
  assert.equal(evaluate("bash", "rm a", rules).action, "deny");
  assert.equal(evaluate("bash", "ls", rules).action, "allow");
  assert.equal(evaluate("bash", "rm a", [...rules].reverse()).action, "allow");
  assert.deepEqual(evaluate("read", "a", []), { permission: "read", pattern: "*", action: "ask", source: "default" });
});

test("write and apply_patch are decided as edit, and MCP resources as read", () => {
  assert.equal(permissionOf("write"), "edit");
  assert.equal(permissionOf("apply_patch"), "edit");
  assert.equal(permissionOf("read_mcp_resource"), "read");
  assert.equal(permissionOf("bash"), "bash");
});

test("a call names its paths relative to the folder, else its addresses, else its command, else *", () => {
  assert.deepEqual(subjectsOf({ file_path: "src/a.ts" }, TOOLS.read, FOLDER), { kind: "path", values: ["src/a.ts"] });
  assert.deepEqual(subjectsOf({ file_path: "/work/env/b" }, TOOLS.read, FOLDER), { kind: "path", values: ["b"] });
  assert.deepEqual(subjectsOf({ file_path: "/etc/hosts" }, TOOLS.read, FOLDER), { kind: "path", values: ["/etc/hosts"] });
  assert.deepEqual(subjectsOf({ url: "https://x" }, TOOLS.web_fetch, FOLDER), { kind: "url", values: ["https://x"] });
  assert.deepEqual(subjectsOf({ command: " ls -la " }, TOOLS.bash, FOLDER), { kind: "command", values: ["ls -la"] });
  assert.deepEqual(subjectsOf({ command: "ls", workdir: "sub" }, TOOLS.bash, FOLDER), { kind: "path", values: ["sub"] });
  assert.deepEqual(subjectsOf({}, undefined, FOLDER), { kind: "none", values: ["*"] });
});

test("a denied call names the rules that denied it in Kilo Code's text", () => {
  const decision = call("bash", { command: "rm a" }, [rule("bash", "*", "allow"), rule("bash", "rm *", "deny")]);
  assert.equal(decision.action, "deny");
  assert.deepEqual(decision.rules, [rule("bash", "rm *", "deny")]);
  assert.equal(deniedText(decision.rules), 'The user has specified a rule which prevents you from using this specific tool call. Here are some of the relevant rules [{"permission":"bash","pattern":"rm *","action":"deny"}]');
});

test("git status * allows git status", () => {
  assert.equal(call("bash", { command: "git status" }, [rule("bash", "git status *", "allow")]).action, "allow");
});

test("the strictest decision over a call's subjects wins", () => {
  const multi = { paths: ["files[].path"] };
  const decision = decide({ tool: "present", args: { files: [{ path: "a" }, { path: "b" }] }, declaration: multi, folder: FOLDER, rules: [rule("*", "*", "allow"), rule("present", "b", "ask")], platform: "linux" });
  assert.equal(decision.action, "ask");
});

test("a saved approval lets a call through unless a rule denies it", () => {
  const saved = (permission, subject) => permission === "bash" && subject === "npm test";
  assert.equal(call("bash", { command: "npm test" }, [], { saved }).action, "allow");
  assert.equal(call("bash", { command: "npm test" }, [rule("bash", "npm *", "deny")], { saved }).action, "deny");
});

test("a sensitive path asks under a broad allow, and its exception runs; an always answer saves nothing for it", () => {
  const sensitivePaths = [".env", ".env.*", "!.env.example"];
  const env = call("read", { file_path: ".env" }, [rule("read", "*", "allow")], { sensitivePaths });
  assert.equal(env.action, "ask");
  assert.equal(env.sensitive, true);
  assert.deepEqual(env.always, []);
  assert.equal(call("read", { file_path: ".env.example" }, [rule("read", "*", "allow")], { sensitivePaths }).action, "allow");
  assert.equal(call("read", { file_path: "config/.env.local" }, [rule("read", "*", "allow")], { sensitivePaths }).action, "ask");
});

test("a protected path is asked about with nothing to save", () => {
  const decision = call("edit", { file_path: "AGENTS.md" }, [], { protectedPaths: ["AGENTS.md", ".littlewhale/*"] });
  assert.equal(decision.action, "ask");
  assert.deepEqual(decision.always, []);
  assert.deepEqual(call("edit", { file_path: "notes.md" }, [], { protectedPaths: ["AGENTS.md"] }).always, ["notes.md"]);
});

test("globs without / match a path's last part; globs with / match a tail of it", () => {
  assert.ok(pathMatches("/Users/x/.ssh/id_rsa", ["id_*"]));
  assert.ok(pathMatches("/Users/x/.ssh/id_rsa", [".ssh/*"]));
  assert.ok(!pathMatches("src/a.ts", ["*.pem"]));
  assert.ok(pathMatches(".littlewhale/approvals.json", [".littlewhale/*"]));
});

test("an ignore file's lines deny paths under them, and a ! line allows again", () => {
  const ignore = ignoreRules("# secrets\nsecrets/\n!secrets/ok.txt\n\n");
  assert.equal(call("read", { file_path: "secrets/a" }, [rule("*", "*", "allow")], { ignore }).action, "deny");
  assert.equal(call("read", { file_path: "secrets/ok.txt" }, [rule("*", "*", "allow")], { ignore }).action, "allow");
  assert.equal(call("read", { file_path: "deep/secrets/a" }, [rule("*", "*", "allow")], { ignore }).action, "deny");
  assert.equal(call("read", { file_path: "public/a" }, [rule("*", "*", "allow")], { ignore }).action, "allow");
});

test("a tool whose permission's last matching rule denies * is hidden", () => {
  assert.deepEqual(hiddenTools(["edit", "write", "apply_patch", "read"], [rule("*", "*", "allow"), rule("edit", "*", "deny")]), ["edit", "write", "apply_patch"]);
  assert.deepEqual(hiddenTools(["edit"], [rule("edit", "*", "deny"), rule("edit", "src/*", "allow")]), []);
  assert.deepEqual(hiddenTools(["edit"], [rule("edit", "secret/*", "deny")]), []);
});

test("a tool declared as another is hidden with it: its permission is the other tool's", () => {
  const declarations = { ...TOOLS, open_page: { as: { tool: "read", arguments: { file_path: "pages/{title}.md" } } } };
  assert.deepEqual(hiddenTools(["read", "open_page", "bash"], [rule("*", "*", "allow"), rule("read", "*", "deny")], declarations), ["read", "open_page"]);
  assert.deepEqual(hiddenTools(["open_page"], [rule("open_page", "*", "deny")], declarations), []);
});

test("a rule that names a tool declared as another by its own name, and not that tool's permission, is a problem", () => {
  const declarations = { ...TOOLS, write: { paths: ["file_path"] }, open_page: { as: { tool: "read", arguments: { file_path: "pages/{title}.md" } } }, save_page: { as: { tool: "write", arguments: { file_path: "pages/{title}.md" } } } };
  const rules = [rule("*", "*", "allow"), rule("open_page", "*", "deny"), rule("read", "pages/*", "ask"), rule("*_page", "*", "ask"), rule("edit", "*", "deny"), rule("?ead", "*", "allow")];
  assert.deepEqual(aliasRuleProblems(rules, declarations, "Lead"), [
    aliasRuleText(rule("open_page", "*", "deny"), "Lead", "open_page", "read", "read"),
    aliasRuleText(rule("*_page", "*", "ask"), "Lead", "open_page", "read", "read"),
    aliasRuleText(rule("*_page", "*", "ask"), "Lead", "save_page", "write", "edit"),
  ]);
  assert.deepEqual(aliasRuleProblems(rules, TOOLS, "Lead"), []);
  assert.equal(
    aliasRuleText(rule("save_page", "*", "deny"), "Lead", "save_page", "write", "edit"),
    'The permission rule save_page * deny of Lead names save_page, another name for write, and decides none of its calls: a call of save_page is decided as the call of write it makes. Write the rule for the permission edit instead, with a pattern of what that call names.',
  );
});

test("the texts shown to the person name the tool and what it names", () => {
  assert.equal(askText("bash", ["rm -rf build"]), "bash needs approval for rm -rf build.");
  assert.equal(askText("todo_write", ["*"]), "todo_write needs approval.");
  assert.equal(riskText("bash", ["sudo ls"]), "bash was judged high-risk: sudo ls.");
});

test("given a reader of shell lines, each command of a line is matched on its own and the strictest decides", () => {
  const declaration = { paths: [], urls: [], commands: ["command"], readOnly: false };
  const rules = [{ permission: "bash", pattern: "echo *", action: "allow" }];
  const split = (text) => text.split("&&").map((part) => part.trim());
  const whole = decide({ tool: "bash", args: { command: "echo a && rm b" }, declaration, folder: "/w", rules });
  assert.equal(whole.action, "allow");
  const parts = decide({ tool: "bash", args: { command: "echo a && rm b" }, declaration, folder: "/w", rules, split });
  assert.equal(parts.action, "ask");
  assert.deepEqual(parts.patterns, ["echo a", "rm b"]);
});
