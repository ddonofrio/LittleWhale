// The browser family's tools through the public API, on the scripted model and a headless Chrome or Chromium, against
// a small site on the loopback interface (site.mjs). Every test names browser-agent-policy, whose
// `browserLocalOrigins` lets the browser open the site: any other loopback address is refused.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, say, test, toolResults } from "../../../testing/index.mjs";
import { pngSize, UNTRUSTED_NOTE } from "../request.mjs";
import { browserHarness, closedPort, everySite, LONG_CHARS, refIn, results, SECRET, startSite } from "./site.mjs";

const once = () => ({ choice: "once" });

test("browser_navigate opens a page and returns its title, text, and refs inside the untrusted-content fence", async (t) => {
  covers(t, "tool.browser_navigate:valid", "browser-agent-policy.browserAgent:headless", "browser-agent-policy.browserLocalOrigins:one");
  const site = await startSite(t);
  const h = await browserHarness(t, site, { tools: ["browser_navigate"], script: [call("browser_navigate", { url: `${site.main}/` }), say("Done.")] });
  await h.send(`Open ${site.main}/`);
  const [page] = results(h);
  assert.match(page, /^<untrusted_web_content>\nPage: Whale facts <http:\/\/127\.0\.0\.1:\d+\/>\n# Whale facts\nWhales are mammals\.\n\[r\d+\] link "Read the facts" -> \/facts\n/);
  assert.match(page, /\[r\d+\] button "Buy now"\n<\/untrusted_web_content>\n/);
  assert.ok(page.endsWith(UNTRUSTED_NOTE));
});

test("browser_navigate opens a file of the environment, and its links to files beside it", async (t) => {
  covers(t, "tool.browser_navigate:workspace");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_click"],
    files: {
      "out/page.html": '<html><head><title>Made</title></head><body><h1>Made here</h1><a href="other.html">Next</a></body></html>',
      "out/other.html": "<html><body><p>The other file.</p></body></html>",
    },
    script: [call("browser_navigate", { url: "./out/page.html" }), (request) => call("browser_click", { ref: refIn(request, /link "Next"/) }), say("Done.")],
  });
  await h.send("Open the page I made.");
  const [opened, next] = results(h);
  assert.match(opened, /^<untrusted_web_content>\nFile: out\/page\.html\nOpened out\/page\.html from the workspace\.\n# Made here\n\[r\d+\] link "Next" -> \/out\/other\.html\n/);
  assert.match(next, /File: out\/other\.html\nThe other file\./);
});

test("browser_navigate refuses a server of the agent's own on this computer and names the file's path, which then opens", async (t) => {
  covers(t, "tool.browser_navigate:workspace", "tool.browser_navigate:boundary");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate"],
    files: { "out/page.html": "<html><body><h1>Made here</h1></body></html>" },
    // Nothing listens on this port: the address is refused before the browser loads anything.
    script: [call("browser_navigate", { url: "http://localhost:8080/out/page.html" }), call("browser_navigate", { url: "out/page.html" }), say("Done.")],
  });
  await h.send("Open the page I made.");
  const [refused, opened] = results(h);
  assert.equal(refused, 'Error: localhost is a local address, and the browser only opens public sites. A page in the workspace opens by its path, with no server: url "out/page.html".');
  assert.match(opened, /^<untrusted_web_content>\nFile: out\/page\.html\nOpened out\/page\.html from the workspace\.\n# Made here\n/);
});

test("browser_navigate back, forward, and reload move through the tab's history", async (t) => {
  covers(t, "tool.browser_navigate:history-moves");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate"],
    script: [
      call("browser_navigate", { url: `${site.main}/` }),
      call("browser_navigate", { url: `${site.main}/facts` }),
      call("browser_navigate", { url: "back" }),
      call("browser_navigate", { url: "forward" }),
      call("browser_navigate", { url: "reload" }),
      call("browser_navigate", { url: "forward" }),
      say("Done."),
    ],
  });
  await h.send(`Browse ${site.main}/`);
  const [, , back, forward, reload, none] = results(h);
  assert.match(back, /Page: Whale facts </);
  assert.match(forward, /Page: Facts </);
  assert.match(reload, /Page: Facts </);
  assert.match(none, /There is no next page in this tab's history; this is still the same page\./);
});

test("browser_navigate with arguments it cannot use answers with an error the model can correct", async (t) => {
  covers(t, "tool.browser_navigate:invalid-arguments");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate"],
    script: [call("browser_navigate", { url: "" }), call("browser_navigate", { url: "javascript:alert(1)" }), say("Done.")],
  });
  await h.send("Open nothing.");
  assert.deepEqual(results(h), ["Error: url is empty.", "Error: only http and https pages can be opened."]);
  assert.equal(h.lastToolResult().error, true);
});

test("browser_navigate to a local origin nobody listens on says the page could not be loaded", async (t) => {
  covers(t, "tool.browser_navigate:failure");
  const site = await startSite(t);
  const closed = `http://127.0.0.1:${await closedPort()}`;
  const h = await browserHarness(t, site, { local: [closed], tools: ["browser_navigate"], script: [call("browser_navigate", { url: `${closed}/` }), say("Done.")] });
  await h.send(`Open ${closed}/`);
  assert.deepEqual(results(h), ["Error: 127.0.0.1 could not be loaded (the site refused, needs a check the panel can't pass, or is unreachable)."]);
});

test("browser_navigate to a private address is refused before the browser loads anything", async (t) => {
  covers(t, "tool.browser_navigate:boundary", "browser-agent-policy#private-refused");
  const site = await startSite(t);
  const h = await browserHarness(t, site, { tools: ["browser_navigate"], script: [call("browser_navigate", { url: "http://192.168.1.1" }), say("Done.")] });
  await h.send("Open http://192.168.1.1");
  assert.deepEqual(results(h), ["Error: 192.168.1.1 is not a public address, and the browser only opens public sites."]);
});

test("browser_navigate to a long page reads only the part on screen, with where it is and how to see more", async (t) => {
  covers(t, "tool.browser_navigate:limits");
  const site = await startSite(t);
  const h = await browserHarness(t, site, { tools: ["browser_navigate"], script: [call("browser_navigate", { url: `${site.main}/long` }), say("Done.")] });
  await h.send(`Open ${site.main}/long`);
  const [page] = results(h);
  assert.match(page, /\nShowing 0-768px of \d+px; scroll for more\.\n/);
  assert.match(page, /\n… \(more below: use browser_scroll, browser_find, or a snapshot ref\)\n<\/untrusted_web_content>/);
  assert.ok(page.length < 8000 + 400, `${page.length} characters`);
});

test("browser_snapshot reads the current page again", async (t) => {
  covers(t, "tool.browser_snapshot:valid");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_snapshot"],
    script: [call("browser_navigate", { url: `${site.main}/facts` }), call("browser_snapshot", {}), say("Done.")],
  });
  await h.send(`Open ${site.main}/facts`);
  assert.match(results(h)[1], new RegExp(`Page: Facts <[^>]+>\\n# Facts\\n${SECRET.replace(/\./g, "\\.")}`));
});

test("browser_snapshot with full_page reads a long page up to 24 000 characters and says how to see more", async (t) => {
  covers(t, "tool.browser_snapshot:full-page", "tool.browser_snapshot:limits", "browser-agent-policy#long-page-cut");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_snapshot"],
    script: [call("browser_navigate", { url: `${site.main}/long` }), call("browser_snapshot", { full_page: true }), say("Done.")],
  });
  await h.send(`Open ${site.main}/long`);
  const full = results(h)[1];
  const cut = "\n... (cut here: use browser_find, browser_scroll or a snapshot ref to see more)";
  const text = full.split("\n").slice(2).join("\n").split("\n</untrusted_web_content>")[0];
  assert.ok(text.endsWith(cut), text.slice(-200));
  assert.equal(text.length - cut.length, 24_000);
  assert.ok(LONG_CHARS > 24_000);
  assert.doesNotMatch(full, /Showing /);
});

test("browser_snapshot with a ref reads only that element", async (t) => {
  covers(t, "tool.browser_snapshot:ref");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_snapshot"],
    script: [call("browser_navigate", { url: `${site.main}/` }), (request) => call("browser_snapshot", { ref: refIn(request, /button "Buy now"/) }), say("Done.")],
  });
  await h.send(`Open ${site.main}/`);
  const part = results(h)[1];
  assert.match(part, /Page: Whale facts <[^>]+>\n\[r\d+\] button "Buy now"\n<\/untrusted_web_content>/);
  assert.doesNotMatch(part, /mammals/);
});

test("a snapshot and a search show the words on a control that its label leaves out, and no word twice", async (t) => {
  covers(t, "tool.browser_snapshot:shown-text");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_snapshot", "browser_find"],
    script: [call("browser_navigate", { url: `${site.main}/labels` }), call("browser_snapshot", {}), call("browser_find", { query: "23 m" }), say("Done.")],
  });
  await h.send(`Open ${site.main}/labels`);
  const [, page, found] = results(h);
  const lines = page.split("\n").filter((line) => /^\[r\d+\]/.test(line)).map((line) => line.replace(/^\[r\d+\] /, ""));
  assert.deepEqual(lines, ['button "Camera height" text="23 m"', 'button "Open the map"', 'button "Close"', 'button "Plain"', 'link "Whale facts, all of them" -> /facts', 'password "Password" filled']);
  assert.match(found, /button "Camera height" text="23 m"/);
});

test("browser_snapshot with no page open says to navigate first", async (t) => {
  covers(t, "tool.browser_snapshot:failure");
  const site = await startSite(t);
  const h = await browserHarness(t, site, { tools: ["browser_snapshot"], script: [call("browser_snapshot", {}), say("Done.")] });
  await h.send("Read the page.");
  assert.deepEqual(results(h), ["Error: No page is open yet. Call browser_navigate first, or browser_tabs to work in a tab already open."]);
});

test("browser_find lists the elements and text that match every word, each with a ref", async (t) => {
  covers(t, "tool.browser_find:valid", "tool.browser_find:invalid-arguments");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_find"],
    script: [call("browser_navigate", { url: `${site.main}/facts` }), call("browser_find", { query: "secret number" }), call("browser_find", { query: "  " }), say("Done.")],
  });
  await h.send(`Open ${site.main}/facts`);
  const [, found, empty] = results(h);
  assert.match(found, new RegExp(`\\[r\\d+\\] text "${SECRET.replace(/\./g, "\\.")}"`));
  assert.equal(empty, "Error: query is empty.");
});

test("browser_click on a link opens the page it links to", async (t) => {
  covers(t, "tool.browser_click:valid");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_click"],
    script: [call("browser_navigate", { url: `${site.main}/` }), (request) => call("browser_click", { ref: refIn(request, /link "Read the facts"/) }), say("Done.")],
  });
  await h.send(`Open ${site.main}/ and read the facts.`);
  assert.match(results(h)[1], new RegExp(`Page: Facts <${site.main}/facts>\\n# Facts\\n${SECRET.replace(/\./g, "\\.")}`));
});

test("browser_click at a point clicks what is there, such as a canvas", async (t) => {
  covers(t, "tool.browser_click:point");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    policy: { browserPermissions: [everySite("ask", { unlabelled: "allow" })] },
    tools: ["browser_navigate", "browser_click"],
    script: [call("browser_navigate", { url: `${site.main}/canvas` }), call("browser_click", { x: 50, y: 40 }), say("Done.")],
  });
  await h.send(`Open ${site.main}/canvas`);
  assert.match(results(h)[1], /Clicked the canvas at 50,40/);
});

test("browser_click with a ref that is not one, or one no longer on the page, says what to do", async (t) => {
  covers(t, "tool.browser_click:invalid-arguments", "tool.browser_click:failure");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_click"],
    script: [call("browser_navigate", { url: `${site.main}/` }), call("browser_click", { ref: "the button" }), call("browser_click", { ref: "r99999" }), say("Done.")],
  });
  await h.send(`Open ${site.main}/`);
  const [, notRef, gone] = results(h);
  assert.equal(notRef, "Error: 'the button' is not a ref. Refs look like r12; take one from the latest snapshot.");
  assert.equal(gone, "Error: r99999 is no longer on the page; call browser_snapshot for fresh refs.");
});

test("browser_click on a button that buys asks first, naming it; declined, it is not clicked", async (t) => {
  covers(t, "tool.browser_click:boundary", "browser-agent-policy#click-asks");
  const site = await startSite(t);
  const asked = [];
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_click", "browser_snapshot"],
    client: { approvals: true },
    answer: (request) => {
      asked.push(request);
      return { choice: "reject" };
    },
    script: [call("browser_navigate", { url: `${site.main}/` }), (request) => call("browser_click", { ref: refIn(request, /button "Buy now"/) }), call("browser_snapshot", {}), say("Done.")],
  });
  await h.send(`Open ${site.main}/`);
  const host = new URL(site.main).host;
  assert.equal(asked.length, 1);
  assert.equal(asked[0].tool, "browser_click");
  assert.equal(asked[0].reason, `Click “Buy now” on ${host}?\nbutton “Buy now”`);
  const [, declined, after] = results(h);
  assert.equal(declined, `Error: The user declined that click on ${host}. Do something else, or ask them.`);
  assert.doesNotMatch(after, /Bought/);
});

test("browser_move_mouse over an element fires its hover handlers; without a target it says what to give", async (t) => {
  covers(t, "tool.browser_move_mouse:valid", "tool.browser_move_mouse:invalid-arguments");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_move_mouse"],
    script: [call("browser_navigate", { url: `${site.main}/hover` }), call("browser_move_mouse", { x: 50, y: 25 }), call("browser_move_mouse", {}), say("Done.")],
  });
  await h.send(`Open ${site.main}/hover`);
  const [before, hovered, missing] = results(h);
  assert.match(before, /Menu closed/);
  assert.match(hovered, /Menu open/);
  assert.equal(missing, "Error: give ref from the latest snapshot, or both x and y.");
});

test("browser_drag moves an item onto a drop zone; without an end it says what to give", async (t) => {
  covers(t, "tool.browser_drag:valid", "tool.browser_drag:invalid-arguments");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_drag"],
    script: [call("browser_navigate", { url: `${site.main}/drag` }), call("browser_drag", { x: 40, y: 28, to_x: 100, to_y: 120 }), call("browser_drag", { x: 40, y: 28 }), say("Done.")],
  });
  await h.send(`Open ${site.main}/drag`);
  const [, dropped, missing] = results(h);
  assert.match(dropped, /\nDropped\n/);
  assert.equal(missing, "Error: give to_ref from the latest snapshot, or both to_x and to_y.");
});

test("browser_drag goes from a ref to a point or from a point to a ref, and a start given twice is refused before the mouse moves", async (t) => {
  covers(t, "tool.browser_drag:valid", "tool.browser_drag:invalid-arguments");
  const site = await startSite(t);
  const refs = {};
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_find", "browser_drag"],
    script: [
      call("browser_navigate", { url: `${site.main}/drag` }),
      call("browser_find", { query: "Item" }),
      (request) => {
        refs.item = refIn(request, /text "Item"/);
        return call("browser_drag", { ref: refs.item, x: 40, y: 28, to_x: 100, to_y: 120 });
      },
      () => call("browser_drag", { ref: refs.item, to_x: 100, to_y: 120 }),
      call("browser_navigate", { url: "reload" }),
      call("browser_find", { query: "Drop zone" }),
      (request) => call("browser_drag", { x: 40, y: 28, to_ref: refIn(request, /text "Drop zone"/) }),
      say("Done."),
    ],
  });
  await h.send(`Open ${site.main}/drag`);
  const [, , twice, fromRef, again, , toRef] = results(h);
  assert.equal(twice, "Error: ref and x, y name two places. For the point, send x and y without ref; for the element, send ref alone.");
  assert.match(fromRef, /\nDropped\n/);
  assert.match(again, /\nNot dropped\n/);
  assert.match(toRef, /\nDropped\n/);
});

test("browser_type replaces what a field holds", async (t) => {
  covers(t, "tool.browser_type:valid", "tool.browser_type:invalid-arguments");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_type"],
    script: [
      call("browser_navigate", { url: `${site.main}/form` }),
      (request) => call("browser_type", { ref: refIn(request, /textbox "Query"/), text: "krill" }),
      call("browser_type", { ref: "", text: "krill" }),
      say("Done."),
    ],
  });
  await h.send(`Open ${site.main}/form`);
  const [, typed, missing] = results(h);
  assert.match(typed, /textbox "Query" value="krill"/);
  assert.equal(missing, "Error: ref is required. Take one from the latest snapshot, for example r12.");
});

test("browser_type with submit sends the field's form", async (t) => {
  covers(t, "tool.browser_type:submit");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_type"],
    script: [call("browser_navigate", { url: `${site.main}/form` }), (request) => call("browser_type", { ref: refIn(request, /textbox "Query"/), text: "krill", submit: true }), say("Done.")],
  });
  await h.send(`Open ${site.main}/form`);
  assert.match(results(h)[1], /Page: Results <[^>]+\/results\?q=krill[^>]*>\nSubmitted the form\.\nResults for krill/);
});

test("browser_type into a password field is refused, and the field stays empty", async (t) => {
  covers(t, "tool.browser_type:boundary", "browser-agent-policy#secret-blocked");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    policy: { browserPermissions: [everySite("allow")] },
    tools: ["browser_navigate", "browser_type", "browser_snapshot"],
    script: [
      call("browser_navigate", { url: `${site.main}/form` }),
      (request) => call("browser_type", { ref: refIn(request, /password "New password"/), text: "hunter2" }),
      call("browser_snapshot", {}),
      say("Done."),
    ],
  });
  await h.send(`Open ${site.main}/form`);
  const [, refused, after] = results(h);
  assert.equal(refused, "Error: Not done: that is a password or payment field; ask the user to fill it in themselves in the browser.");
  assert.match(after, /password "New password" empty/);
});

test("browser_select chooses a dropdown's option by its text and sets a checkbox", async (t) => {
  covers(t, "tool.browser_select:valid", "tool.browser_select:checkbox");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_select"],
    script: [
      call("browser_navigate", { url: `${site.main}/form` }),
      (request) => call("browser_select", { ref: refIn(request, /combobox "color"/), value: "blue" }),
      (request) => call("browser_select", { ref: refIn(request, /checkbox "Newsletter"/), value: "true" }),
      say("Done."),
    ],
  });
  await h.send(`Open ${site.main}/form`);
  const [, color, news] = results(h);
  assert.match(color, /\nSelected "Blue"\.\n/);
  assert.match(color, /Color: Blue/);
  assert.match(news, /checkbox "Newsletter" checked/);
  assert.match(news, /Newsletter: true/);
});

test("browser_select of an option the dropdown lacks, or of nothing, says what to do", async (t) => {
  covers(t, "tool.browser_select:failure", "tool.browser_select:invalid-arguments");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_select"],
    script: [
      call("browser_navigate", { url: `${site.main}/form` }),
      (request) => call("browser_select", { ref: refIn(request, /combobox "color"/), value: "Green" }),
      call("browser_select", { ref: "r1", value: " " }),
      say("Done."),
    ],
  });
  await h.send(`Open ${site.main}/form`);
  const [, missing, empty] = results(h);
  assert.match(missing, /^Error: r\d+ has no such option; snapshot it to see its options\.$/);
  assert.equal(empty, 'Error: value is empty. Give the option text, or "true"/"false" for a checkbox.');
});

test("browser_scroll moves down the page about a screen, and to an element by ref", async (t) => {
  covers(t, "tool.browser_scroll:valid", "tool.browser_scroll:ref");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_scroll", "browser_find"],
    script: [
      call("browser_navigate", { url: `${site.main}/long` }),
      call("browser_scroll", {}),
      call("browser_find", { query: "end of the long page" }),
      (request) => call("browser_scroll", { ref: refIn(request, /text "The end of the long page\."/) }),
      say("Done."),
    ],
  });
  await h.send(`Open ${site.main}/long`);
  const [, down, , end] = results(h);
  assert.match(down, /\nShowing [1-9]\d*-\d+px of \d+px; scroll for more\.\n/);
  assert.match(end, /The end of the long page\./);
});

test("browser_scroll in a direction it does not know is refused", async (t) => {
  covers(t, "tool.browser_scroll:invalid-arguments");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_scroll"],
    script: [call("browser_navigate", { url: `${site.main}/long` }), call("browser_scroll", { direction: "left" }), say("Done.")],
  });
  await h.send(`Open ${site.main}/long`);
  assert.equal(h.lastToolResult().error, true);
  assert.match(results(h)[1], /direction/);
});

test("browser_press_key Enter in a field sends its form; a key it does not know is refused", async (t) => {
  covers(t, "tool.browser_press_key:valid", "tool.browser_press_key:invalid-arguments");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_type", "browser_press_key"],
    script: [
      call("browser_navigate", { url: `${site.main}/form` }),
      (request) => call("browser_type", { ref: refIn(request, /textbox "Query"/), text: "orca" }),
      call("browser_press_key", { key: "Submit" }),
      call("browser_press_key", { key: "Enter" }),
      say("Done."),
    ],
  });
  await h.send(`Open ${site.main}/form`);
  const [, , unknown, entered] = results(h);
  assert.match(unknown, /key/);
  assert.match(entered, /Page: Results <[^>]+>\nResults for orca/);
});

/** What the drive page says after the last call: the marker's place, the wheel's turns, the picture's place, and events. */
const driven = (text) => JSON.parse(/State: (\{.*\})/.exec(text)[1]);

test("a page that acts while a key is down, on the wheel, and on a drag is driven as a person drives it", async (t) => {
  covers(t, "tool.browser_hold_key:valid", "tool.browser_hold_key:together", "tool.browser_scroll:wheel");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    policy: { browserPermissions: [everySite("allow")] },
    tools: ["browser_navigate", "browser_hold_key", "browser_press_key", "browser_scroll", "browser_drag", "browser_move_mouse", "browser_click"],
    script: [
      call("browser_navigate", { url: `${site.main}/drive` }),
      call("browser_hold_key", { key: "d", seconds: 1 }),
      call("browser_hold_key", { key: "Shift+d", seconds: 1 }),
      call("browser_press_key", { key: "h" }),
      call("browser_scroll", { direction: "up", notches: 3, x: 300, y: 200 }),
      call("browser_drag", { x: 300, y: 200, to_x: 360, to_y: 170 }),
      call("browser_move_mouse", { x: 100, y: 100 }),
      call("browser_click", { x: 200, y: 200 }),
      say("Done."),
    ],
  });
  await h.send(`Open ${site.main}/drive`);
  const [start, held, fast, tapped, turned, dragged, moved, clicked] = results(h).map(driven);
  assert.deepEqual([start.x, start.wheel, start.pan], [0, 0, [0, 0]]);
  // The page moves its marker 100 pixels a second while D is down, four times that with Shift.
  assert.ok(held.x > 80 && held.x < 200, `one second moved it ${held.x}`);
  assert.ok(fast.x - held.x > 320 && fast.x - held.x < 800, `one second with Shift moved it ${fast.x - held.x}`);
  assert.equal(tapped.hidden, true, "a tapped letter is the page's shortcut");
  assert.equal(tapped.x, fast.x, "and nothing stays down");
  assert.equal(turned.wheel, -300);
  assert.deepEqual(dragged.pan, [60, -30]);
  assert.deepEqual(moved.pan, [60, -30], "the button was let go");
  assert.equal(clicked.clicks - dragged.clicks, 1);
  assert.equal(clicked.untrusted, 0, "all of it is real input");
});

test("any key reaches the page's own handlers: a letter pressed, a letter held, a function key, a sign, and keys together", async (t) => {
  covers(t, "tool.browser_press_key:any-key", "tool.browser_hold_key:valid");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    policy: { browserPermissions: [everySite("allow")] },
    tools: ["browser_navigate", "browser_press_key", "browser_hold_key"],
    script: [
      call("browser_navigate", { url: `${site.main}/keys` }),
      call("browser_press_key", { key: "m" }),
      call("browser_hold_key", { key: "w", seconds: 0.8 }),
      call("browser_press_key", { key: "F2" }),
      call("browser_press_key", { key: "?" }),
      call("browser_press_key", { key: "Shift+a" }),
      call("browser_press_key", { key: "Shift+1" }),
      say("Done."),
    ],
  });
  await h.send(`Open ${site.main}/keys`);
  const told = results(h).slice(1).map((text) => JSON.parse(/Keys: (\{.*\})/.exec(text)[1]));
  assert.deepEqual(told[0].seen, ["down m", "up m"]);
  assert.ok(told[0].held < 500, `a press lasted ${told[0].held} ms`);
  assert.deepEqual(told[1].seen.slice(2), ["down w", "up w"]);
  assert.ok(told[1].held >= 780, `a hold of 800 ms lasted ${told[1].held} ms`);
  assert.deepEqual(told.at(-1).seen.slice(4), ["down F2", "up F2", "down ?", "up ?", "down Shift", "down A", "up A", "up Shift", "down Shift", "down !", "up !", "up Shift"]);
});

test("a letter outside a field asks once on a site, as an unlabelled click does; in a password field it is refused", async (t) => {
  covers(t, "tool.browser_hold_key:boundary", "tool.browser_hold_key:invalid-arguments", "tool.browser_press_key:boundary");
  const site = await startSite(t);
  const asked = [];
  let color;
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_hold_key", "browser_press_key", "browser_click"],
    client: { approvals: true },
    answer: (request) => {
      asked.push(request.reason);
      return { choice: "once" };
    },
    script: [
      call("browser_navigate", { url: `${site.main}/drive` }),
      call("browser_press_key", { key: "h" }),
      call("browser_hold_key", { key: "h", seconds: 0.1 }),
      call("browser_hold_key", { key: "wasd", seconds: 1 }),
      call("browser_navigate", { url: `${site.main}/form` }),
      (request) => {
        color = refIn(request, /combobox "color"/);
        return call("browser_click", { ref: refIn(request, /password "New password"/) });
      },
      call("browser_hold_key", { key: "a", seconds: 0.1 }),
      () => call("browser_click", { ref: color }),
      call("browser_press_key", { key: "ArrowDown" }),
      say("Done."),
    ],
  });
  await h.send(`Open ${site.main}/drive`);
  const texts = results(h);
  assert.deepEqual(asked, [`Click unlabelled parts of ${new URL(site.main).host}?\nkey h`]);
  assert.equal(driven(texts[2]).hidden, false, "pressed twice");
  assert.match(texts[3], /^Error: key must be a letter/);
  assert.equal(texts[6], "Error: Not done: that is a password or payment field; ask the user to fill it in themselves in the browser.");
  assert.equal(texts[8], "Error: that key does nothing in this field; use browser_select to choose an option.");
});

test("browser_scroll up at the top says so", async (t) => {
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_scroll"],
    script: [call("browser_navigate", { url: `${site.main}/long` }), call("browser_scroll", { direction: "up" }), say("Done.")],
  });
  await h.send(`Open ${site.main}/long`);
  assert.match(results(h)[1], /Already at the top\./);
});

test("browser_evaluate runs a script a site's rule allows and returns its value", async (t) => {
  covers(t, "tool.browser_evaluate:valid", "tool.browser_evaluate:invalid-arguments");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    policy: { browserPermissions: [everySite("ask", { script: "allow" })] },
    tools: ["browser_navigate", "browser_evaluate"],
    script: [
      call("browser_navigate", { url: `${site.main}/script` }),
      call("browser_evaluate", { script: "return document.title;" }),
      call("browser_evaluate", { script: "return 1;\u202e" }),
      say("Done."),
    ],
  });
  await h.send(`Open ${site.main}/script`);
  const [, value, hidden] = results(h);
  assert.match(value, /Page: Script <[^>]+>\nReturned: "Script"\n<\/untrusted_web_content>/);
  assert.equal(hidden, "Error: script has invisible or direction-changing characters; write them as \\u escapes.");
});

test("browser_evaluate asks every time, showing the script verbatim", async (t) => {
  covers(t, "tool.browser_evaluate:boundary", "browser-agent-policy#script-asks");
  const site = await startSite(t);
  const asked = [];
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_evaluate"],
    client: { approvals: true },
    answer: (request) => {
      asked.push(request.reason);
      return { choice: "once" };
    },
    script: [call("browser_navigate", { url: `${site.main}/script` }), call("browser_evaluate", { script: "return 1 + 1;" }), call("browser_evaluate", { script: "return 2 + 2;" }), say("Done.")],
  });
  await h.send(`Open ${site.main}/script`);
  const host = new URL(site.main).host;
  assert.deepEqual(asked, [`Run this script on ${host}?\nreturn 1 + 1;`, `Run this script on ${host}?\nreturn 2 + 2;`]);
  assert.match(results(h)[2], /Returned: 4/);
});

test("browser_evaluate cuts a long return value", async (t) => {
  covers(t, "tool.browser_evaluate:limits");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    policy: { browserPermissions: [everySite("ask", { script: "allow" })] },
    tools: ["browser_navigate", "browser_evaluate"],
    script: [call("browser_navigate", { url: `${site.main}/script` }), call("browser_evaluate", { script: "return window.big;" }), say("Done.")],
  });
  await h.send(`Open ${site.main}/script`);
  const value = results(h)[1];
  assert.match(value, /Returned: "w+… \(cut\)\n<\/untrusted_web_content>/);
  assert.ok(value.length < 20_500);
});

test("browser_screenshot returns the visible page as an image, with its size for x and y", async (t) => {
  covers(t, "tool.browser_screenshot:valid");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    agents: [{ tools: ["browser_navigate", "browser_screenshot"], input: ["text", "image"] }],
    script: [call("browser_navigate", { url: `${site.main}/` }), call("browser_screenshot", {}), say("Done.")],
  });
  await h.send(`Open ${site.main}/`);
  const shot = h.lastToolResult();
  assert.equal(shot.error, false);
  assert.match(shot.text, /Page: Whale facts <[^>]+>\n<\/untrusted_web_content>\n.+\nThe picture is 1024x768 pixels; browser_click, browser_move_mouse and browser_drag take x and y in these pixels\.$/s);
  assert.ok(shot.data.message.content.some((block) => block.type === "image"));
});

test("browser_screenshot with a path shows the picture and keeps it as a PNG, which read_image opens", async (t) => {
  covers(t, "tool.browser_screenshot:kept");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    agents: [{ tools: ["browser_navigate", "browser_screenshot", "read_image"], input: ["text", "image"] }],
    script: [
      call("browser_navigate", { url: `${site.main}/` }),
      call("browser_screenshot", { path: "shots/street/before.png" }),
      call("read_image", { file_path: "shots/street/before.png" }),
      call("browser_screenshot", { path: "shots/street/before.png" }),
      say("Done."),
    ],
  });
  await h.send(`Open ${site.main}/`);
  const [, kept, opened, again] = toolResults(h.requests().at(-1)).map((result) => result.text);
  assert.match(kept, /\nThe picture is kept in shots\/street\/before\.png\.\nThe picture is 1024x768 pixels;/);
  assert.doesNotMatch(opened, /^Error/);
  assert.match(again, /kept in shots\/street\/before\.png, in place of the file that was there\./);
  assert.deepEqual(pngSize(await readFile(join(h.folder, "shots/street/before.png"))), [1024, 768]);
  const images = h.requests().at(-1).body.messages.flatMap((message) => (Array.isArray(message.content) ? message.content.filter((part) => part?.type === "image_url") : []));
  assert.equal(images.length, 3, "each of the three was shown");
});

test("browser_screenshot keeps no picture outside the environment", async (t) => {
  covers(t, "tool.browser_screenshot:boundary");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    features: ["environment"],
    options: { environment: { outside: "refuse" } },
    agents: [{ tools: ["browser_navigate", "browser_screenshot"], input: ["text", "image"] }],
    script: [call("browser_navigate", { url: `${site.main}/` }), call("browser_screenshot", { path: "../lw-away.png" }), say("Done.")],
  });
  await h.send(`Open ${site.main}/`);
  assert.match(results(h)[1], /browser_screenshot was refused: \S+lw-away\.png is outside this agent's folder/);
  await assert.rejects(readFile(join(h.folder, "../lw-away.png")), { code: "ENOENT" });
});

test("a model that takes no images keeps a picture for one that does, and is told it does not see it", async (t) => {
  covers(t, "tool.browser_screenshot:kept");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    agents: [{ tools: ["browser_navigate", "browser_screenshot"], input: ["text"] }],
    script: [call("browser_navigate", { url: `${site.main}/` }), call("browser_screenshot", { path: "page.png" }), say("Done.")],
  });
  await h.send(`Open ${site.main}/`);
  assert.ok(results(h)[1].endsWith("\nThe picture is kept in page.png. This model takes no images, so you do not see it; use browser_snapshot to read the page."));
  assert.deepEqual(pngSize(await readFile(join(h.folder, "page.png"))), [1024, 768]);
});

test("browser_screenshot for a model that takes no images is refused with a pointer to browser_snapshot", async (t) => {
  covers(t, "tool.browser_screenshot:failure");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    agents: [{ tools: ["browser_navigate", "browser_screenshot"], input: ["text"] }],
    script: [call("browser_navigate", { url: `${site.main}/` }), call("browser_screenshot", {}), say("Done.")],
  });
  await h.send(`Open ${site.main}/`);
  assert.equal(results(h)[1], "Error: browser_screenshot needs a model that takes images, and this one does not; use browser_snapshot, or give path to keep the picture in a file for one that does.");
});

test("browser_history lists the pages the agent's browser opened, newest first", async (t) => {
  covers(t, "tool.browser_history:valid", "browser-agent-policy.browserHistory:allow");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    policy: { browserHistory: "allow" },
    tools: ["browser_navigate", "browser_history"],
    script: [call("browser_navigate", { url: `${site.main}/` }), call("browser_navigate", { url: `${site.main}/facts` }), call("browser_history", {}), call("browser_history", { query: "whale" }), say("Done.")],
  });
  await h.send(`Browse ${site.main}/`);
  const [, , all, whale] = results(h);
  assert.match(all, new RegExp(`\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d  Facts  ${site.main}/facts\\n\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d  Whale facts  ${site.main}/\\n`));
  assert.doesNotMatch(whale, /Facts  /);
  assert.match(whale, /Whale facts/);
});

test("browser_history is refused when the harness blocks reading it", async (t) => {
  covers(t, "tool.browser_history:boundary", "browser-agent-policy.browserHistory:block");
  const site = await startSite(t);
  const h = await browserHarness(t, site, { policy: { browserHistory: "block" }, tools: ["browser_history"], script: [call("browser_history", {}), say("Done.")] });
  await h.send("What did you visit?");
  assert.deepEqual(results(h), ["Error: The user doesn't let the agent read their browsing history."]);
});

test("browser_tabs lists the agent's tabs by site and switches to one", async (t) => {
  covers(t, "tool.browser_tabs:valid", "tool.browser_tabs:switch", "tool.browser_tabs:failure");
  const site = await startSite(t);
  const h = await browserHarness(t, site, {
    tools: ["browser_navigate", "browser_tabs", "browser_snapshot"],
    script: [
      call("browser_navigate", { url: `${site.main}/popup` }),
      call("browser_tabs", {}),
      call("browser_tabs", { tab: 2 }),
      call("browser_snapshot", {}),
      call("browser_tabs", { tab: 9 }),
      say("Done."),
    ],
  });
  await h.send(`Open ${site.main}/popup`);
  const [, list, switched, read, missing] = results(h);
  assert.match(list, /^<untrusted_web_content>\nbrowser_tabs with tab switches to one\.\n1\. Web page on 127\.0\.0\.1 \(the agent's tab\)\n2\. Web page on 127\.0\.0\.1\n<\/untrusted_web_content>/);
  assert.match(switched, /Switched to tab 2, a web page on 127\.0\.0\.1\. browser_snapshot reads it\./);
  assert.match(read, new RegExp(SECRET.replace(/\./g, "\\.")));
  assert.equal(missing, "Error: There is no tab 9; browser_tabs lists them.");
});
