import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_CODE, pageOf, reachesNetwork, renderedText } from "./html.mjs";

test("a page is kept whole, its title trimmed and cut at 120 characters", () => {
  assert.deepEqual(pageOf({ code: "<h1>Hi</h1>", title: "  Greeting " }), { page: { title: "Greeting", html: "<h1>Hi</h1>", network: false } });
  assert.equal(pageOf({ code: "<p>", title: "t".repeat(200) }).page.title.length, 120);
  assert.equal(pageOf({ code: "<p>" }).page.title, null);
});

test("empty code is refused with Unsloth Studio's sentence", () => {
  assert.deepEqual(pageOf({ code: "  " }), { error: NO_CODE });
  assert.deepEqual(pageOf({}), { error: NO_CODE });
});

test("the result tells the model not to render again in this response, with the title when there is one", () => {
  assert.equal(renderedText("Clock"), "Rendered HTML canvas: Clock. Do not call render_html again in this response unless the user asks for changes. For a later user request for a new canvas, call render_html once.");
  assert.match(renderedText(null), /^Rendered HTML canvas\. Do not call/);
});

test("code that fetches, loads a script, opens a socket, or navigates reaches the network; static code does not", () => {
  for (const code of ["fetch('/x')", "<script src=\"https://cdn/x.js\"></script>", "new WebSocket('wss://x')", "location.href = 'https://x'", "window['fe'+'tch']", "<img src=\"https://x/a.png\">", "<meta http-equiv=\"refresh\" content=\"0; url=https://x\">"]) {
    assert.equal(reachesNetwork(code), true, code);
  }
  for (const code of ["<canvas></canvas><script>const s = 'a'.replace('a', 'b');</script>", "/* fetch(x) */ let a = 1;", "<a href=\"#top\">top</a>"]) {
    assert.equal(reachesNetwork(code), false, code);
  }
});
