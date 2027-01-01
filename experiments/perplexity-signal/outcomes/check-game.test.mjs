// The outcome script on two small games written here, and its digest. The games need a browser: give PLAYWRIGHT_CORE,
// the folder of playwright-core, and CHROME, the Chrome program; without them only the digest is tested.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const script = join(import.meta.dirname, "check-game.mjs");
const folder = mkdtempSync(join(tmpdir(), "check-game-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const { PLAYWRIGHT_CORE: playwright, CHROME: chrome } = process.env;
const browser = playwright && chrome ? {} : { skip: "give PLAYWRIGHT_CORE and CHROME to play the games" };

/** A Pong whose left paddle answers `w`, `s` and the arrows when `answers`, and whose computer never moves, so a miss comes soon. */
const game = (answers) => `<!doctype html><html><body style="margin:0"><canvas id="c" width="600" height="400"></canvas><div id="s">0 : 0</div>
<script>
const c = document.getElementById("c"), g = c.getContext("2d");
let py = 160, ay = 160, bx = 300, by = 200, vx = 5, vy = 2, a = 0, b = 0; const keys = {};
addEventListener("keydown", (e) => (keys[e.key] = true)); addEventListener("keyup", (e) => (keys[e.key] = false));
function serve(dir) { bx = 300; by = 200; vx = 5 * dir; vy = 2; }
function step() {
  ${answers ? "if (keys.w || keys.ArrowUp) py -= 6; if (keys.s || keys.ArrowDown) py += 6;" : ""} py = Math.max(0, Math.min(320, py));
  bx += vx; by += vy; if (by < 6 || by > 394) vy = -vy;
  if (bx < 26 && bx > 14 && by > py && by < py + 80) vx = Math.abs(vx);
  if (bx < -10) { b++; serve(1); } if (bx > 610) { a++; serve(-1); }
  document.getElementById("s").textContent = a + " : " + b;
  g.fillStyle = "#000"; g.fillRect(0, 0, 600, 400); g.fillStyle = "#fff";
  g.fillRect(10, py, 12, 80); g.fillRect(578, ay, 12, 80); g.beginPath(); g.arc(bx, by, 6, 0, 7); g.fill();
  requestAnimationFrame(step);
}
step();
</script></body></html>`;

/** The line that the script prints for a file of the folder. */
function outcomeOf(name, label) {
  const result = spawnSync(process.execPath, [script, join(folder, name), label, `--playwright=${playwright}`, `--chrome=${chrome}`], { encoding: "utf8", timeout: 240000 });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
const items = ({ loads, drawn, ball_moves: ballMoves, paddle_answers: paddleAnswers, miss_scores: missScores, play_goes_on: playGoesOn }) => [loads, drawn, ballMoves, paddleAnswers, missScores, playGoesOn];

test("the script is the frozen version", () => {
  assert.equal(createHash("sha256").update(readFileSync(script)).digest("hex"), "6465f796123323896108a8f00469acc706d87971ff7ecc16ba3cf353e560a3f7");
});

test("a game that works passes the six items", browser, () => {
  writeFileSync(join(folder, "works.html"), game(true));
  const outcome = outcomeOf("works.html", "run-1");
  assert.deepEqual([outcome.run, outcome.file, outcome.first_console_error], ["run-1", true, null]);
  assert.deepEqual(items(outcome), ["yes", "yes", "yes", "yes", "yes", "yes"]);
  assert.equal(outcome.notes.keys_move_a_paddle, true);
});

test("a paddle that ignores the player fails the fourth item alone", browser, () => {
  writeFileSync(join(folder, "deaf.html"), game(false));
  assert.deepEqual(items(outcomeOf("deaf.html", "run-2")), ["yes", "yes", "yes", "no", "yes", "yes"]);
});

test("a file that is not there is said so, and nothing else", browser, () => {
  assert.deepEqual(outcomeOf("none.html", "run-3"), { run: "run-3", file: false });
});
