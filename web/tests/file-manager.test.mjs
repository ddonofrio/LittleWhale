// Opening the folder of a file in the computer's file manager (file-manager.mjs): who may ask, with what command, and
// what is said when this computer cannot.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { askedFromThisComputer, folderCommand, fromLittleWhalesPage, showInFileManager } from "../file-manager.mjs";

const request = ({ origin, host = "127.0.0.1:5173", remote = "127.0.0.1", local = "127.0.0.1" }) => ({ headers: { host, ...(origin === undefined ? {} : { origin }) }, socket: { remoteAddress: remote, localAddress: local } });

test("only a request from LittleWhale's own page counts: another site, a sandboxed page, or no origin does not", () => {
  assert.equal(fromLittleWhalesPage(request({ origin: "http://127.0.0.1:5173" })), true);
  assert.equal(fromLittleWhalesPage(request({ origin: "http://localhost:5173", host: "localhost:5173" })), true);
  for (const origin of [undefined, "null", "", "https://evil.example", "http://127.0.0.1:8080", "http://127.0.0.1:5173.evil.example"]) assert.equal(fromLittleWhalesPage(request({ origin })), false, String(origin));
});

test("a request comes from this computer by its address, and by a host name no other site can take", () => {
  assert.equal(askedFromThisComputer(request({})), true);
  assert.equal(askedFromThisComputer(request({ host: "[::1]:5173", remote: "::1", local: "::1" })), true);
  assert.equal(askedFromThisComputer(request({ host: "localhost:5173", remote: "::ffff:127.0.0.1", local: "::ffff:127.0.0.1" })), true);
  assert.equal(askedFromThisComputer(request({ host: "192.168.1.5:5173", remote: "192.168.1.5", local: "192.168.1.5" })), true);
  assert.equal(askedFromThisComputer(request({ host: "192.168.1.5:5173", remote: "192.168.1.9", local: "192.168.1.5" })), false);
  assert.equal(askedFromThisComputer(request({ host: "rebound.example:5173" })), false);
});

test("the command shows the file in its folder, and never opens the file or the folder as a program", () => {
  assert.deepEqual(folderCommand("/work/Game.app/index.html", { platform: "darwin", env: {} }), { program: "open", args: ["-R", "/work/Game.app/index.html"] });
  assert.deepEqual(folderCommand("/work/my game/index.html", { platform: "linux", env: { DISPLAY: ":0" } }), { program: "xdg-open", args: ["/work/my game"] });
  assert.deepEqual(folderCommand("/work/index.html", { platform: "linux", env: { WAYLAND_DISPLAY: "wayland-0" } }), { program: "xdg-open", args: ["/work"] });
  assert.deepEqual(folderCommand("C:\\work\\index.html", { platform: "win32", env: {} }), { program: "explorer.exe", args: ['/select,"C:\\work\\index.html"'], verbatim: true });
  assert.equal(folderCommand("/work/index.html", { platform: "linux", env: {} }), null);
});

/** A stand-in for `spawn` whose program ends as `end` says. */
const starts = (end, seen = []) => Object.assign((program, args) => {
  seen.push([program, ...args]);
  const child = Object.assign(new EventEmitter(), { unref() {} });
  queueMicrotask(() => end(child));
  return child;
}, { seen });

test("a computer without a desktop starts nothing and says so; a program missing or failing says so too", async () => {
  const linux = { platform: "linux", env: { DISPLAY: ":0" } };
  const headless = starts(() => assert.fail("nothing starts"));
  assert.match((await showInFileManager("/work/a.html", { platform: "linux", env: {}, spawn: headless })).error, /no desktop/);
  assert.deepEqual(headless.seen, []);
  const works = starts((child) => child.emit("exit", 0));
  assert.deepEqual(await showInFileManager("/work/a.html", { ...linux, spawn: works }), { opened: true });
  assert.deepEqual(works.seen, [["xdg-open", "/work"]]);
  assert.match((await showInFileManager("/work/a.html", { ...linux, spawn: starts((child) => child.emit("error", new Error("ENOENT"))) })).error, /could not be opened/);
  assert.match((await showInFileManager("/work/a.html", { ...linux, spawn: starts((child) => child.emit("exit", 3)) })).error, /could not be opened/);
  // Explorer ends with 1 even when it opened the folder.
  assert.deepEqual(await showInFileManager("C:\\a.html", { platform: "win32", env: {}, spawn: starts((child) => child.emit("exit", 1)) }), { opened: true });
  // A file manager that stays open did open.
  assert.deepEqual(await showInFileManager("/work/a.html", { ...linux, spawn: starts(() => {}), patience: 5 }), { opened: true });
});
