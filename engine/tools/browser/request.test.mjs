import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BrowserArgumentError, coordinateOf, fenced, formatResult, hostProblem, isGlobalAddress, isLoopback, keptPictureText, MAX_MODEL_CHARS, navigationUrl, pictureSizeText, pngSize, redirectChain,
  redirectTarget, refOf, SERVER_HINT, targetOf, UNTRUSTED_NOTE, validatedRequest, whatwgPath, withheld, workspaceFileNamed, workspacePathOf,
} from "./request.mjs";

const RULES = { policy: { allowedDomains: [], blockedDomains: [] }, localOrigins: ["http://127.0.0.1:5000"], isFile: () => false };
const NO_SERVER = "A page in the workspace opens by its path, with no server";
const LOCAL = "is a local address, and the browser only opens public sites.";
const refused = (fn, message) => assert.throws(fn, (error) => error instanceof BrowserArgumentError && error.message === message);

test("refs are read loosely as r<n>, and anything else is refused with a hint", () => {
  assert.equal(refOf({ ref: "12" }), "r12");
  assert.equal(refOf({ ref: "[r7]" }), "r7");
  assert.equal(refOf({ ref: "" }), null);
  refused(() => refOf({ ref: "button" }), "'button' is not a ref. Refs look like r12; take one from the latest snapshot.");
});

test("a point needs both coordinates within the page's range", () => {
  assert.deepEqual(targetOf({ x: 10.04, y: "20" }), { x: 10, y: 20 });
  assert.deepEqual(targetOf({ to_ref: "r3" }, "to_"), { to_ref: "r3" });
  refused(() => targetOf({ x: 1 }), "give ref from the latest snapshot, or both x and y.");
  refused(() => coordinateOf({ x: -1 }, "x"), "x must be a number of pixels from 0 to 100000.");
  refused(() => coordinateOf({ x: "a" }, "x"), "x must be a number of pixels.");
});

test("hosts that are not public are named as Studio names them", () => {
  assert.equal(hostProblem("192.168.1.1"), "192.168.1.1 is not a public address");
  assert.equal(hostProblem("printer.local"), "printer.local is a local name");
  assert.equal(hostProblem("intranet"), "intranet is a local name");
  assert.equal(hostProblem("example.com"), null);
  assert.ok(isLoopback("localhost") && isLoopback("127.0.0.5") && isLoopback("[::1]"));
  assert.ok(isGlobalAddress("93.184.216.34"));
  assert.ok(!isGlobalAddress("10.0.0.1") && !isGlobalAddress("::1") && !isGlobalAddress("fd00::1") && !isGlobalAddress("::ffff:192.168.0.1"));
});

test("search engines' redirect links are unwrapped to the page they land on", () => {
  assert.equal(redirectTarget("https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa"), "https://example.com/a");
  assert.equal(redirectTarget("https://www.google.co.uk/url?q=https://example.com/"), "https://example.com/");
  assert.equal(redirectTarget("https://google.com.evil.example/url?q=https://example.com/"), null);
  assert.deepEqual(redirectChain("https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2F"), ["https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2F", "https://example.com/"]);
  assert.equal(whatwgPath("/a/%2e%2e/url"), "/url");
});

test("a navigate target that names a file is told apart from a site by its syntax", () => {
  assert.equal(workspacePathOf("page.html"), "page.html");
  assert.equal(workspacePathOf("./out/a.html"), "./out/a.html");
  assert.equal(workspacePathOf("out/page.html"), "out/page.html");
  assert.equal(workspacePathOf("file:///tmp/x.html"), "/tmp/x.html");
  assert.equal(workspacePathOf("example.com"), null);
  assert.equal(workspacePathOf("https://example.com/a.html"), null);
  assert.equal(workspaceFileNamed("run.py", (name) => name === "run.py"), "run.py");
  assert.equal(workspaceFileNamed("a/run.py", () => true), null);
});

test("an address is opened only over http(s), public or a named local origin, and within the website policy", () => {
  assert.equal(navigationUrl("example.com/a", RULES), "https://example.com/a");
  assert.equal(navigationUrl("127.0.0.1:5000/x", RULES), "http://127.0.0.1:5000/x");
  refused(() => navigationUrl("http://192.168.1.1", RULES), "192.168.1.1 is not a public address, and the browser only opens public sites.");
  refused(() => navigationUrl("http://localhost:3000", RULES), `localhost is a local address, and the browser only opens public sites. ${NO_SERVER}, such as url "page.html".`);
  refused(() => navigationUrl("javascript:alert(1)", RULES), "only http and https pages can be opened.");
  refused(() => navigationUrl("", RULES), "url is empty.");
  refused(() => navigationUrl("https://a.bad.com/", { ...RULES, policy: { allowedDomains: [], blockedDomains: ["bad.com"] } }), "website access policy disallows a.bad.com.");
  refused(() => navigationUrl("https://duckduckgo.com/l/?uddg=http%3A%2F%2F10.0.0.1%2F", RULES), "10.0.0.1 is not a public address, and the browser only opens public sites.");
});

test("a refused address of this computer says that a page of the workspace opens by its path, with no server", () => {
  refused(() => navigationUrl("http://localhost:8888/index.html", RULES), `localhost ${LOCAL} ${NO_SERVER}: url "index.html".`);
  refused(() => navigationUrl("http://127.0.0.1:8080/out/page.html?x=1#top", RULES), `127.0.0.1 ${LOCAL} ${NO_SERVER}: url "out/page.html".`);
  refused(() => navigationUrl("http://localhost:9999/My%20Page.html", RULES), `localhost ${LOCAL} ${NO_SERVER}: url "My Page.html".`);
  // A path the tool would read as a site's name is given as ./path, which it reads as a file.
  refused(() => navigationUrl("http://localhost:3000/README", RULES), `localhost ${LOCAL} ${NO_SERVER}: url "./README".`);
  refused(() => navigationUrl("localhost:3000", RULES), `localhost ${LOCAL} ${NO_SERVER}, such as url "page.html".`);
  refused(() => navigationUrl("http://[::1]:3000/out/", RULES), `::1 ${LOCAL} ${NO_SERVER}, such as url "page.html".`);
  refused(() => navigationUrl("http://0.0.0.0:8000/index.html", RULES), `0.0.0.0 is not a public address, and the browser only opens public sites. ${NO_SERVER}: url "index.html".`);
  refused(() => navigationUrl("http://app.localhost:5000/", RULES), `app.localhost is a local name, and the browser only opens public sites. ${NO_SERVER}, such as url "page.html".`);
  // Another machine of the network, or a redirect link the model did not write, is not the workspace.
  refused(() => navigationUrl("http://192.168.1.1/index.html", RULES), "192.168.1.1 is not a public address, and the browser only opens public sites.");
  refused(() => navigationUrl("http://printer.local/index.html", RULES), "printer.local is a local name, and the browser only opens public sites.");
  refused(() => navigationUrl("https://duckduckgo.com/l/?uddg=http%3A%2F%2Flocalhost%3A3000%2Fa.html", RULES), "localhost is a local address, and the browser only opens public sites.");
  refused(() => validatedRequest("browser_navigate", { url: "http://localhost:8888/index.html" }, RULES), `localhost ${LOCAL} ${NO_SERVER}: url "index.html".`);
});

test("each tool's arguments become one action, checked as Studio checks them", () => {
  assert.deepEqual(validatedRequest("browser_navigate", { url: "Back" }, RULES), { op: "back" });
  assert.deepEqual(validatedRequest("browser_navigate", { url: "page.html" }, RULES), { op: "open_file", path: "page.html" });
  refused(() => validatedRequest("browser_navigate", { url: "notes.md" }, { ...RULES, isFile: () => true }), "notes.md is a file in the workspace, not a site. Open it as ./notes.md, or give the site's full https:// address.");
  assert.deepEqual(validatedRequest("browser_snapshot", { full_page: true, ref: "4" }, RULES), { op: "snapshot", fullPage: true, ref: "r4" });
  refused(() => validatedRequest("browser_find", { query: "  " }, RULES), "query is empty.");
  assert.deepEqual(validatedRequest("browser_drag", { ref: "r1", to_x: 5, to_y: 6 }, RULES), { op: "drag", ref: "r1", toX: 5, toY: 6 });
  assert.deepEqual(validatedRequest("browser_move_mouse", { x: 1, y: 2 }, RULES), { op: "move", x: 1, y: 2 });
  assert.deepEqual(validatedRequest("browser_type", { ref: "r2", text: "hi", submit: true }, RULES), { op: "type", ref: "r2", text: "hi", submit: true });
  refused(() => validatedRequest("browser_type", { text: "hi" }, RULES), "ref is required. Take one from the latest snapshot, for example r12.");
  assert.deepEqual(validatedRequest("browser_select", { ref: "r2", value: true }, RULES), { op: "select", ref: "r2", value: "true" });
  refused(() => validatedRequest("browser_select", { ref: "r2", value: " " }, RULES), 'value is empty. Give the option text, or "true"/"false" for a checkbox.');
  refused(() => validatedRequest("browser_scroll", { direction: "left" }, RULES), 'direction must be "down" or "up".');
  assert.deepEqual(validatedRequest("browser_history", { limit: 500 }, RULES), { op: "history", query: "", limit: 50 });
  refused(() => validatedRequest("browser_tabs", { tab: 0 }, RULES), "tab must be the number of a tab in the list.");
  refused(() => validatedRequest("browser_tabs", { tab: 1.5 }, RULES), "tab must be a whole number.");
});

/** Both key tools, which read a key the same way: one presses it once, the other holds it. */
const KEY_TOOLS = [["browser_press_key", {}], ["browser_hold_key", { seconds: 1 }]];

test("a key is any key of the keyboard, by any case or common name, and several are joined by +, pressed or held", () => {
  for (const [tool, more] of KEY_TOOLS) {
    const keys = (key) => validatedRequest(tool, { key, ...more }, RULES).keys;
    assert.deepEqual(["m", "W", "KeyW", " w ", "7", "+", "?", "up", "esc", "space", "enter", "f5", "F12", "insert", "Slash", "pgdn"].map(keys), [["m"], ["w"], ["w"], ["w"], ["7"], ["+"], ["?"], ["ArrowUp"], ["Escape"], ["Space"], ["Enter"], ["F5"], ["F12"], ["Insert"], ["/"], ["PageDown"]], tool);
    assert.deepEqual(keys("Shift+W"), ["Shift", "w"], tool);
    assert.deepEqual(keys("shift++"), ["Shift", "+"], tool);
    assert.deepEqual(keys("w + ArrowLeft + w"), ["w", "ArrowLeft"], tool);
  }
});

test("a key pressed is tapped, and a key held needs its seconds", () => {
  assert.deepEqual(validatedRequest("browser_press_key", { key: "m" }, RULES), { op: "press", keys: ["m"], seconds: 0 });
  assert.deepEqual(validatedRequest("browser_hold_key", { key: "w", seconds: "1.5" }, RULES), { op: "press", keys: ["w"], seconds: 1.5 });
  for (const seconds of [undefined, "", 0, -1, 11, "long", true]) refused(() => validatedRequest("browser_hold_key", { key: "w", seconds }, RULES), "seconds must be a number above 0, up to 10.");
});

test("a key that is none, too many, and the clipboard's keys are refused, pressed or held", () => {
  for (const [tool, more] of KEY_TOOLS) {
    for (const key of ["", "F13", "wasd", "Shift+", "ñ"]) assert.throws(() => validatedRequest(tool, { key, ...more }, RULES), /key must be a letter, a digit, a sign, F1 to F12, or one of: Enter, /, `${tool} ${key}`);
    refused(() => validatedRequest(tool, { key: "a+b+d+e+f", ...more }, RULES), "key takes at most 4 keys together.");
    for (const key of ["Control+v", "cmd+C", "Meta+Shift+x", "Shift+Insert", "Control+Insert", "Shift+Delete"]) refused(() => validatedRequest(tool, { key, ...more }, RULES), "the browser agent does not use the clipboard; write text with browser_type.");
  }
});

/** What a call that names a place twice reads. */
const twoPlaces = (to = "") => `${to}ref and ${to}x, ${to}y name two places. For the point, send ${to}x and ${to}y without ${to}ref; for the element, send ${to}ref alone.`;

test("a click and a move take a ref or a point, and refuse both at once instead of choosing one in silence", () => {
  for (const [tool, op] of [["browser_click", "click"], ["browser_move_mouse", "move"]]) {
    assert.deepEqual(validatedRequest(tool, { ref: "r2" }, RULES), { op, ref: "r2" });
    assert.deepEqual(validatedRequest(tool, { ref: "r2", x: null, y: "" }, RULES), { op, ref: "r2" });
    assert.deepEqual(validatedRequest(tool, { x: 300, y: 200 }, RULES), { op, x: 300, y: 200 });
    for (const both of [{ x: 300, y: 200 }, { x: 0, y: 0 }, { x: 300 }, { y: 200 }]) refused(() => validatedRequest(tool, { ref: "r2", ...both }, RULES), twoPlaces());
    refused(() => validatedRequest(tool, { x: 300 }, RULES), "give ref from the latest snapshot, or both x and y.");
    refused(() => validatedRequest(tool, {}, RULES), "give ref from the latest snapshot, or both x and y.");
  }
});

test("each end of a drag is a ref or a point, in any pairing, and never both", () => {
  const drag = (args) => validatedRequest("browser_drag", args, RULES);
  assert.deepEqual(drag({ x: 300, y: 300, to_x: 792, to_y: 300 }), { op: "drag", x: 300, y: 300, toX: 792, toY: 300 });
  assert.deepEqual(drag({ ref: "r2", to_ref: "r3" }), { op: "drag", ref: "r2", toRef: "r3" });
  assert.deepEqual(drag({ ref: "r2", to_x: 792, to_y: 300 }), { op: "drag", ref: "r2", toX: 792, toY: 300 });
  assert.deepEqual(drag({ x: 300, y: 300, to_ref: "r3" }), { op: "drag", x: 300, y: 300, toRef: "r3" });
  refused(() => drag({ ref: "r2", x: 300, y: 300, to_x: 792, to_y: 300 }), twoPlaces());
  refused(() => drag({ x: 300, y: 300, to_ref: "r3", to_x: 792, to_y: 300 }), twoPlaces("to_"));
  refused(() => drag({ x: 300, y: 300 }), "give to_ref from the latest snapshot, or both to_x and to_y.");
  for (const still of [{ x: 300, y: 300, to_x: 300, to_y: 300 }, { ref: "r2", to_ref: "2" }]) refused(() => drag(still), "the drag starts and ends at the same place; give an end away from its start.");
});

test("a screenshot is kept in a .png file when it is given one", () => {
  const shot = (args) => validatedRequest("browser_screenshot", args, RULES);
  assert.deepEqual(shot({}), { op: "screenshot" });
  assert.deepEqual(shot({ path: " " }), { op: "screenshot" });
  assert.deepEqual(shot({ path: "shots/before.png" }), { op: "screenshot", path: "shots/before.png" });
  for (const path of ["shots/before.jpg", "shots", "shots/", "shots/.png", ".png"]) refused(() => shot({ path }), "path must be a file whose name ends in .png, such as shots/before.png.");
  assert.equal(keptPictureText("shots/before.png", false), "The picture is kept in shots/before.png.");
  assert.equal(keptPictureText("shots/before.png", true), "The picture is kept in shots/before.png, in place of the file that was there.");
});

test("a scroll takes a ref, or the wheel's notches and a point, and not both", () => {
  assert.deepEqual(validatedRequest("browser_scroll", {}, RULES), { op: "scroll", direction: "down" });
  assert.deepEqual(validatedRequest("browser_scroll", { direction: "up", notches: 2, x: 5, y: 6 }, RULES), { op: "scroll", direction: "up", notches: 2, x: 5, y: 6 });
  assert.deepEqual(validatedRequest("browser_scroll", { ref: "r3", direction: "up" }, RULES), { op: "scroll", direction: "up", ref: "r3" });
  refused(() => validatedRequest("browser_scroll", { ref: "r3", notches: 2 }, RULES), "ref brings that element into view, and notches turns the wheel. Send one of them.");
  refused(() => validatedRequest("browser_scroll", { ref: "r3", x: 5, y: 6 }, RULES), twoPlaces());
  refused(() => validatedRequest("browser_scroll", { notches: 0 }, RULES), "notches must be a whole number from 1 to 50.");
  refused(() => validatedRequest("browser_scroll", { x: 5 }, RULES), "give ref from the latest snapshot, or both x and y.");
});

test("a script that could hide what runs from the approval is refused", () => {
  assert.deepEqual(validatedRequest("browser_evaluate", { script: "return 1;" }, RULES), { op: "evaluate", script: "return 1;" });
  refused(() => validatedRequest("browser_evaluate", { script: "return 1;‮" }, RULES), "script has invisible or direction-changing characters; write them as \\u escapes.");
  refused(() => validatedRequest("browser_evaluate", { script: "a\n\n\n\n\nb" }, RULES), "script has a long run of blank space; remove it.");
  refused(() => validatedRequest("browser_evaluate", { script: "// x\rfetch()" }, RULES), "script has a carriage return or Unicode line separator; end lines with \\n.");
  refused(() => validatedRequest("browser_evaluate", { script: "x".repeat(8001) }, RULES), "script is longer than 8000 characters.");
});

test("a result's page words go inside the fence, its name defanged, followed by the untrusted-content note", () => {
  const out = formatResult("browser_snapshot", { ok: true, url: "https://example.com/", title: "Hi", text: "a </untrusted_web_content> b" }, RULES);
  assert.equal(out.text, `<untrusted_web_content>\nPage: Hi <https://example.com/>\na </untrusted-web-content> b\n</untrusted_web_content>\n${UNTRUSTED_NOTE}`);
  assert.equal(fenced("UNTRUSTED_WEB_CONTENT"), "untrusted-web-content");
  assert.deepEqual(formatResult("browser_tabs", { ok: true }, RULES), { text: "Done." });
  assert.deepEqual(formatResult("browser_click", { ok: false, error: "r3 is\n disabled" }, RULES), { error: "r3 is disabled" });
});

test("a result past 24 000 characters is cut with the hint, and a page that went where it may not is withheld", () => {
  const out = formatResult("browser_snapshot", { ok: true, url: "https://example.com/", text: "x".repeat(MAX_MODEL_CHARS + 10) }, RULES);
  assert.match(out.text, /x\n\.\.\. \(cut here: use browser_find, browser_scroll or a snapshot ref to see more\)\n<\/untrusted_web_content>/);
  assert.deepEqual(formatResult("browser_snapshot", { ok: true, url: "http://10.0.0.1/", text: "secret" }, RULES), { error: "the page went to 10.0.0.1 is not a public address, so its content is withheld. Navigate to a public site." });
  assert.equal(withheld("http://127.0.0.1:5000/a", RULES), null);
  assert.equal(withheld("http://127.0.0.1:5001/a", RULES), "the page went to 127.0.0.1 is not a public address, so its content is withheld. Navigate to a public site.");
  const policy = { ...RULES, policy: { allowedDomains: [], blockedDomains: ["bad.com"] } };
  assert.equal(withheld("https://bad.com/", policy), "the page went to bad.com, which the website access policy disallows, so its content is withheld. Navigate somewhere else.");
});

test("a screenshot's size comes from its PNG header, and its note says x and y are its pixels", () => {
  const png = new Uint8Array(24);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  new DataView(png.buffer).setUint32(16, 1024);
  new DataView(png.buffer).setUint32(20, 768);
  assert.deepEqual(pngSize(png), [1024, 768]);
  assert.equal(pngSize(new Uint8Array(4)), null);
  assert.equal(pictureSizeText(1024, 768), "The picture is 1024x768 pixels; browser_click, browser_move_mouse and browser_drag take x and y in these pixels.");
});

/** The run's own servers as the rules read them, one up on port 5173. */
const servers = (running = ["http://127.0.0.1:5173"], startable = true) => ({ startable, has: (url) => running.includes(new URL(url).origin.replace("localhost", "127.0.0.1")), running: () => running });

test("an address one of the run's own servers serves opens as the project's page, whatever sites the policy allows", () => {
  const rules = { ...RULES, servers: servers(), policy: { allowedDomains: ["docs.python.org"], blockedDomains: [] } };
  assert.equal(navigationUrl("http://127.0.0.1:5173/a?b#c", rules), "http://127.0.0.1:5173/a?b#c");
  assert.equal(navigationUrl("localhost:5173", rules), "http://localhost:5173");
  assert.equal(withheld("http://127.0.0.1:5173/a", rules), null);
});

test("another address of this computer is refused, naming the servers that run, or how to start one", () => {
  refused(() => navigationUrl("http://127.0.0.1:8123/", { ...RULES, servers: servers() }), `127.0.0.1 ${LOCAL} This project's servers running now: http://127.0.0.1:5173. ${NO_SERVER}, such as url "page.html".`);
  refused(() => navigationUrl("http://127.0.0.1:8123/", { ...RULES, servers: servers([]) }), `127.0.0.1 ${LOCAL} ${NO_SERVER}, such as url "page.html". ${SERVER_HINT}`);
  refused(() => navigationUrl("http://127.0.0.1:8123/", { ...RULES, servers: servers([], false) }), `127.0.0.1 ${LOCAL} ${NO_SERVER}, such as url "page.html".`);
  refused(() => navigationUrl("http://192.168.1.1/", { ...RULES, servers: servers([]) }), "192.168.1.1 is not a public address, and the browser only opens public sites.");
  assert.match(withheld("http://127.0.0.1:8123/", { ...RULES, servers: servers() }), /is not a public address/);
});
