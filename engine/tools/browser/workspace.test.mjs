import assert from "node:assert/strict";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { downloadNote, isWorkspaceUrl, scriptChangedText, scriptExpression, WORKSPACE_ORIGIN, workspacePathOfUrl } from "./executor.mjs";
import { approvalSubject, lastUserText } from "./plugin.mjs";
import { directKeys } from "./proxy.mjs";
import { BrowserArgumentError } from "./request.mjs";
import { contentTypeOf, FILE_HEADERS, keepPicture, MAX_WORKSPACE_FILE_BYTES, readWorkspaceFile, workspaceFile } from "./workspace.mjs";

function folder(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lw-browser-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const environment = join(root, "env");
  mkdirSync(join(environment, "out"), { recursive: true });
  writeFileSync(join(environment, "out", "page.html"), "<p>hi</p>");
  writeFileSync(join(root, "secret.txt"), "no");
  symlinkSync(join(root, "secret.txt"), join(environment, "link.txt"));
  return { root, environment };
}

test("a file of the environment opens under the path the browser shows; one outside it, missing, or too large is refused", (t) => {
  const { environment } = folder(t);
  assert.deepEqual(workspaceFile(environment, "./out/page.html"), { shown: "out/page.html", full: join(environment, "out", "page.html") });
  assert.throws(() => workspaceFile(environment, "link.txt"), (error) => error instanceof BrowserArgumentError && /is outside the workspace/.test(error.message));
  assert.throws(() => workspaceFile(environment, "missing.html"), /there is no file missing.html in the workspace/);
  writeFileSync(join(environment, "big.html"), Buffer.alloc(MAX_WORKSPACE_FILE_BYTES + 1));
  assert.throws(() => workspaceFile(environment, "big.html"), /big.html is over 2 MB/);
});

test("the browser reads a file inside the environment with its type, and nothing through a link out of it", (t) => {
  const { environment } = folder(t);
  const file = readWorkspaceFile(environment, "/out/page.html");
  assert.equal(file.data.toString(), "<p>hi</p>");
  assert.equal(file.type, "text/html");
  assert.equal(readWorkspaceFile(environment, "/link.txt"), null);
  assert.equal(readWorkspaceFile(environment, "/../secret.txt"), null);
  assert.equal(contentTypeOf("a.unknown"), "text/plain");
});

test("workspace addresses, the download note, and the script expression", () => {
  assert.ok(isWorkspaceUrl(`${WORKSPACE_ORIGIN}/a%20b.html`));
  assert.equal(workspacePathOfUrl(`${WORKSPACE_ORIGIN}/out/a%20b.html`), "out/a b.html");
  assert.ok(!isWorkspaceUrl("https://example.com/"));
  assert.equal(downloadNote("a.bin"), "That address downloads a file (a.bin); the browser keeps no downloads, so nothing was saved.");
  assert.match(scriptExpression("s1", "r9", "return 1;"), /agent\.evaluate\("s1", "r9", async \(\) => \{\nreturn 1;\n\}\)/);
});

test("a picture is kept in its file, the folders made and nothing left beside it; a link is replaced, not followed", async (t) => {
  const { root, environment } = folder(t);
  const full = join(environment, "shots", "street", "before.png");
  assert.deepEqual(await keepPicture(full, Buffer.from("one")), { replaced: false });
  assert.deepEqual(await keepPicture(full, Buffer.from("two")), { replaced: true });
  assert.equal(readFileSync(full, "utf8"), "two");
  assert.deepEqual(readdirSync(join(environment, "shots", "street")), ["before.png"]);
  const link = join(environment, "away.png");
  symlinkSync(join(root, "away.png"), link);
  await keepPicture(link, Buffer.from("three"));
  assert.ok(lstatSync(link).isFile());
  assert.deepEqual(readdirSync(root).sort(), ["env", "secret.txt"]);
  await assert.rejects(keepPicture(join(root, "secret.txt", "a.png"), Buffer.from("x")));
});

test("the user's last own message is what names sites, and an approval is kept per kind and site", () => {
  const messages = [
    { role: "user", source: { kind: "user" }, content: [{ type: "text", text: "open a.org" }] },
    { role: "user", source: { kind: "skill" }, content: [{ type: "text", text: "b.org" }] },
  ];
  assert.equal(lastUserText(messages), "open a.org");
  assert.equal(lastUserText([]), "");
  assert.deepEqual(approvalSubject({ ask: "open", host: "a.org", name: "" }), { permission: "browser_open", subject: "a.org" });
  assert.deepEqual(approvalSubject({ ask: "click", host: "a.org", name: "Buy *now?" }), { permission: "browser_click", subject: "a.org “Buy now”" });
});

test("the browser's proxy knows the named origins by host and port", () => {
  assert.deepEqual([...directKeys(["http://localhost:3000", "https://127.0.0.1", "http://[::1]:8080"])], ["localhost:3000", "127.0.0.1:443", "::1:8080"]);
});

test("a file of the workspace is served with a policy that lets its page fetch over http and https but open no WebSocket", () => {
  const policy = FILE_HEADERS["content-security-policy"];
  const sources = /^connect-src (.*)$/.exec(policy)?.[1].split(" ") ?? [];
  assert.ok(sources.includes("http:") && sources.includes("https:"));
  assert.ok(!sources.some((source) => /^(ws|wss):|^\*$|^'self'$/.test(source)));
});

test("a script that did not run because its page changed is told about the user only when the user was asked", () => {
  assert.equal(scriptChangedText(true), "the page changed while the user was asked, so the script did not run; take a snapshot.");
  assert.equal(scriptChangedText(false), "the page changed before the script ran, so it did not run; take a snapshot.");
  assert.equal(scriptChangedText(true, true), "the script did not run: the page changed while the user was asked, or it has a syntax error.");
  assert.equal(scriptChangedText(false, true), "the script did not run: the page changed before it ran, or it has a syntax error.");
});
