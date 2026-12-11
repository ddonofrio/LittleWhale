import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appAllowed, appNames, blockedChord, blockedWindow, computerOptions, computerRefusal, coordinateMode, distinct, isBlocked, isOwnWindow,
  isSecurityPrompt, newApps, risks, sensitiveKind, targets,
} from "./rules.mjs";

test("terminals, password managers, system tools, and the shut-down dialog are sensitive kinds", () => {
  assert.equal(sensitiveKind({ app: "iTerm2" }), "a terminal");
  assert.equal(sensitiveKind({ app: "cmd.exe" }), "a terminal");
  assert.equal(sensitiveKind({ app: "1Password 8" }), "a password manager");
  assert.equal(sensitiveKind({ app: "System Settings" }), "a system tool");
  assert.equal(sensitiveKind({ app: "", appId: "mmc" }), "a system tool");
  assert.equal(sensitiveKind({ app: "Cinnamon-session-quit.py" }), "the shut-down and log-out dialog");
  assert.equal(sensitiveKind({ app: "Notes" }), null);
});

test("the engine's own client is its app, a title naming it, or a browser whose title can't be read", () => {
  assert.equal(isOwnWindow({ app: "LittleWhale" }), true);
  assert.equal(isOwnWindow({ app: "Google Chrome", title: "Review — My Little Whale" }), true);
  assert.equal(isOwnWindow({ app: "Safari", title: "" }), true);
  assert.equal(isOwnWindow({ app: "Safari", title: "Whales of the world" }), false);
  assert.equal(isOwnWindow({ app: "Notes", title: "" }), false);
});

test("security prompts are known by their app or bundle id", () => {
  assert.equal(isSecurityPrompt({ app: "", appId: "com.apple.SecurityAgent" }), true);
  assert.equal(isSecurityPrompt({ app: "pinentry-mac" }), true);
  assert.equal(isSecurityPrompt({ app: "Notes" }), false);
});

test("a blocked name covers apps holding it as whole words", () => {
  assert.equal(isBlocked("Google Chrome", ["chrome"]), true);
  assert.equal(isBlocked("Chromebook Helper", ["chrome"]), false);
  assert.equal(blockedWindow({ app: "Mail", appId: "com.apple.mail" }, ["Mail"]), "Mail");
  assert.equal(blockedWindow({ app: "Notes" }, ["Mail"]), null);
});

test("app lists are spaced once, kept once without case, at most 80 characters", () => {
  assert.deepEqual(appNames(["  Notes ", "notes", "x".repeat(81), 3, "Text  Edit"]), ["Notes", "Text Edit"]);
});

test("an app is allowed by the session or by the always-allowed list", () => {
  assert.equal(appAllowed("Notes", new Set(["notes"]), []), true);
  assert.equal(appAllowed("Notes", new Set(), ["NOTES"]), true);
  assert.equal(appAllowed("Notes", new Set(), []), false);
});

test("chords that take the screen away are blocked per platform, and xkb's fire with Super too", () => {
  assert.equal(blockedChord([["shift", "cmd"], "q"], "darwin"), true);
  assert.equal(blockedChord([["cmd"], "q"], "darwin"), false);
  assert.equal(blockedChord([["ctrl", "alt"], "delete"], "win32"), true);
  assert.equal(blockedChord([["ctrl", "alt", "cmd"], "f2"], "linux"), true);
  assert.equal(blockedChord([["ctrl", "alt", "cmd"], "f2"], "darwin"), false);
});

test("risks name sensitive apps used or in front, risky chords, and sensitive apps opened; looking has none", () => {
  const key = { op: "key", chords: [[["cmd"], "q"]], repeat: 1 };
  assert.deepEqual(risks([key], { app: "Notes" }, [], "darwin"), ["cmd+q can close or delete things"]);
  assert.deepEqual(risks([{ op: "type", text: "ls", submit: true }], { app: "Terminal" }, [{ app: "Terminal" }], "darwin"), ["Terminal is a terminal"]);
  assert.deepEqual(risks([{ op: "open_app", name: "Keychain Access" }], { app: "Notes" }, [], "darwin"), ["Keychain Access is a password manager"]);
  assert.deepEqual(risks([{ op: "screenshot" }], { app: "Terminal" }, [], "darwin"), []);
});

test("new apps leave out sensitive, own, blocked, and allowed apps", () => {
  const windows = [{ app: "Notes" }, { app: "Terminal" }, { app: "LittleWhale" }, { app: "Mail" }, { app: "Maps" }];
  assert.deepEqual(newApps(windows, { sessionApps: new Set(["maps"]), allowed: [], blocked: ["Mail"] }), ["Notes"]);
});

test("the windows a call uses follow clicks, drops, opened apps, and the keys after them", async () => {
  const windows = { 1: { app: "Notes" }, 2: { app: "Maps" } };
  const look = {
    front: { app: "Finder" },
    windowAt: async (action, prefix = "") => windows[action[`${prefix}x`]] ?? null,
    underPointer: async () => null,
    resolveApp: async (name) => `${name} App`,
  };
  const used = await targets([
    { op: "click", x: 1, y: 0 },
    { op: "type", text: "a" },
    { op: "drag", x: 1, y: 0, to_x: 2, to_y: 0 },
    { op: "key", chords: [] },
    { op: "open_app", name: "Mail" },
    { op: "scroll", dx: 0, dy: 1 },
  ], look);
  assert.deepEqual(used.map((window) => window.app), ["Notes", "Notes", "Notes", "Maps", "Maps", "Mail App", "Mail App"]);
  assert.deepEqual(distinct(used).map((window) => window.app), ["Notes", "Maps", "Mail App"]);
});

test("coordinates follow the option, else the model's name, else pixels", () => {
  assert.equal(coordinateMode("grid", "gpt"), "grid");
  assert.equal(coordinateMode("auto", "qwen/qwen3-vl-8b-instruct"), "grid");
  assert.equal(coordinateMode("auto", "bytedance/ui-tars-1.5-7b"), "pixels");
  assert.equal(coordinateMode("auto", "google/gemini-2.5-flash"), "grid");
  assert.equal(coordinateMode("auto", "openai/gpt-4o"), "pixels");
});

test("an agent's options take the agent's own over the harness's, and the allowed list drops what may not be in it", () => {
  const definition = { agentOptions: { a: { "computer-use-policy": { computerUse: true } } } };
  const options = { "computer-use-policy": { computerAllowedApps: ["Notes", "Terminal", "LittleWhale", "Mail"], computerBlockedApps: ["Mail"] } };
  const own = computerOptions(definition, { id: "a" }, options);
  assert.equal(own.use, true);
  assert.deepEqual(own.allowedApps, ["Notes"]);
  assert.deepEqual(own.blockedApps, ["Mail"]);
  assert.equal(computerOptions(definition, { id: "b" }, options).use, false);
  assert.equal(computerOptions({}, null, {}).grantIdleMinutes, 30);
});

test("the tool is refused when the harness turns it off or no model sees images", () => {
  assert.match(computerRefusal({ use: false }, {}), /computerUse is off/);
  assert.match(computerRefusal({ use: true }, { models: [{ input: ["text"] }] }), /sees images/);
  assert.equal(computerRefusal({ use: true }, { models: [{ input: ["text"] }, { input: ["text", "image"] }] }), null);
});
