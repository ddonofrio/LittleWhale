// The probe that tells whether a game answers the keyboard (play-probe.mjs), on pages it must tell apart: games drawn
// and started in different ways, and pages that only move by themselves. In a Chrome or Chromium of this machine.
import assert from "node:assert/strict";
import { after, before } from "node:test";
import { importDshDependencyOf } from "../../../engine/runtime/dsh.mjs";
import { test } from "../../../engine/testing/index.mjs";
import { chromePrograms, firstPresent, programFile } from "../../../engine/tools/browser/chrome.mjs";
import { playWithKeys } from "./play-probe.mjs";

const CHROME = firstPresent(chromePrograms(), (name) => programFile(name) !== null);
const playwright = await importDshDependencyOf("experimental/browser-use-playwright-mcp", "@playwright/mcp", "playwright-core").catch(() => null);
const skip = !CHROME ? "no Chrome or Chromium on this machine" : !playwright ? "DeepSeek Harness's Playwright is not installed" : false;

/** A piece on a canvas that falls every 300 ms once `going`, before a background that moves or not. */
const page = ({ start = "", keys = "", background = "" }) => `<!doctype html><button id="b" hidden>Start Game</button><canvas id="c" width="240" height="400"></canvas><script>
const g = c.getContext("2d"); let x = 4, y = 0, going = false, t = 0;
setInterval(() => { if (going) y = (y + 1) % 18; }, 300);
(function draw() { t++; g.fillStyle = "#112"; g.fillRect(0, 0, 240, 400); ${background} g.fillStyle = "#0c8"; g.fillRect(x * 20, y * 20, 40, 40); requestAnimationFrame(draw); })();
${start}
onkeydown = (event) => { if (!going) return; ${keys} };
</script>`;
const MOVES = `if (event.key === "ArrowLeft") x = Math.max(0, x - 1); if (event.key === "ArrowRight") x = Math.min(10, x + 1);`;
const STARS = `g.fillStyle = "#fff"; for (let i = 0; i < 12; i++) g.fillRect((i * 53 + t) % 240, (i * 97) % 400, 3, 3);`;

let browser;
before(async () => {
  if (!skip) browser = await (playwright.chromium ?? playwright.default.chromium).launch({ executablePath: programFile(CHROME) });
});
after(() => browser?.close());

/** What the probe says of a page in a sandboxed frame, as the chat shows one. */
async function probe(t, html) {
  const context = await browser.newContext();
  t.after(() => context.close());
  const host = await context.newPage();
  // The page needs an address of its own: Chrome stops on a sandboxed frame in a blank page.
  await context.route("http://chat.test/", (route) => route.fulfill({ contentType: "text/html", body: `<iframe sandbox="allow-scripts" style="width:500px;height:460px"></iframe>` }));
  await host.goto("http://chat.test/");
  const iframe = host.locator("iframe");
  await iframe.evaluate((element, text) => (element.srcdoc = text), html);
  await iframe.contentFrame().locator("canvas").waitFor();
  return playWithKeys(host, iframe);
}

const cases = [
  ["a game with a start button", page({ start: `b.hidden = false; b.onclick = () => { going = true; b.hidden = true; };`, keys: MOVES }), true],
  ["a game that starts by itself, before a moving background", page({ start: "going = true;", keys: MOVES, background: STARS }), true],
  ["a game started with Enter", page({ start: `addEventListener("keydown", (event) => { if (event.key === "Enter") going = true; });`, keys: MOVES }), true],
  ["a piece that falls and heeds no key", page({ start: "going = true;" }), false],
  ["a moving background, and a game that never starts", page({ background: STARS, keys: MOVES }), false],
];
for (const [name, html, answers] of cases) {
  test(`${name} ${answers ? "answers" : "does not answer"} the keyboard`, { skip }, async (t) => {
    const result = await probe(t, html);
    assert.equal(result.answers, answers, JSON.stringify(result));
  });
}
