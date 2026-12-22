// The acceptance test of Mini Coder (issue 31): from User View with no provider to a falling-block game that a small
// model's team made, played in the chat (mini-coder-acceptance.mjs), with a report of how the model went about it
// (mini-coder-report.mjs). The live test runs it on OpenRouter's model with the key of the user's own LittleWhale
// profile (web/DEVELOPMENT.md says how to run it). The scripted ones run the same scenario on the scripted model, one
// that goes well and one that does not: they show that the checks and the report hold, not that a model can do it.
import assert from "node:assert/strict";
import { readFile, readdir, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { liveTest, test } from "../../../engine/testing/index.mjs";
import { LIVE_MODELS } from "../../../engine/testing/live.mjs";
import { call, hang, say, serverError, startScriptedModel, toolNames, toolResults } from "../../../engine/testing/scripted-model/index.mjs";
import { noBrowser, playScenario } from "./mini-coder-acceptance.mjs";

/** The model the issue is judged on: one that runs on an ordinary computer. */
const MODEL = LIVE_MODELS.second;
/** How long the live model may take to deliver the game. */
const MINUTES = Number(process.env.LITTLEWHALE_MINI_CODER_MINUTES || 60);

const failed = (checks) => checks.filter((check) => !check.ok).map((check) => `${check.name}: ${check.detail}`);

// One try: a run is long, and each has a report of its own to read.
liveTest(
  `Mini Coder makes a playable falling-block game on ${MODEL}, from User View to the preview`,
  async (t, { key }) => {
    if (noBrowser) return t.skip(noBrowser);
    assert.ok(MINUTES > 0, "LITTLEWHALE_MINI_CODER_MINUTES must be a number of minutes.");
    const { checks, report, file } = await playScenario({ key, modelId: MODEL, limitMs: MINUTES * 60_000, keep: true, say: console.log });
    console.log(`\n${report}\nThis report is in ${file}`);
    assert.deepEqual(failed(checks), []);
  },
  { tries: 1 },
);

// ---- The same scenario on the scripted model ----

const KEY = "sk-or-scripted-0123456789";

/** A small falling-block game, as a builder writes one. */
const GAME = `<!doctype html><html><head><meta charset="utf-8"><title>Blocks</title></head><body style="background:#112;color:#fff">
<button id="start">Start</button> Arrows move the piece. <span id="score">Score 0</span><br><canvas id="board" width="200" height="360"></canvas>
<script>
const g = document.getElementById("board").getContext("2d"), board = Array.from({ length: 18 }, () => Array(10).fill(0));
let x = 4, y = 0, on = false, score = 0;
const free = (a, b) => a >= 0 && a < 9 && b < 17 && ![0, 1].some((i) => board[b][a + i] || board[b + 1][a + i]);
function draw() {
  g.fillStyle = "#223"; g.fillRect(0, 0, 200, 360); g.fillStyle = "#f80";
  board.forEach((row, r) => row.forEach((full, c) => full && g.fillRect(c * 20, r * 20, 19, 19)));
  if (on) { g.fillStyle = "#0c8"; g.fillRect(x * 20, y * 20, 39, 39); }
}
function fall() {
  if (free(x, y + 1)) y++;
  else {
    for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) board[y + b][x + a] = 1;
    for (let r = 0; r < 18; r++) if (board[r].every(Boolean)) { board.splice(r, 1); board.unshift(Array(10).fill(0)); document.getElementById("score").textContent = "Score " + ++score; }
    x = 4; y = 0;
  }
  draw();
}
document.getElementById("start").onclick = () => { if (!on) setInterval(fall, 500); on = true; draw(); };
document.addEventListener("keydown", (event) => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (on && step && free(x + step, y)) x += step;
  draw();
});
draw();
</script></body></html>`;

const launch = (agent, prompt) => call("subagent", { description: "one step", agent, prompt });

/** A scripted OpenRouter for one test: it lists the model beside another of a like name, and refuses any other key. */
async function openRouter(t, { lead, builder, checker }) {
  const step = (steps) => (request) => {
    const next = steps[toolResults(request).length] ?? say("There is nothing left to do.");
    return typeof next === "function" ? next(request) : next;
  };
  const isLead = (request) => toolNames(request).includes("subagent");
  const isBuilder = (request) => toolNames(request).includes("write");
  const isChecker = (request) => toolNames(request).some((name) => name.startsWith("browser_"));
  const model = await startScriptedModel({
    apiKey: KEY,
    models: { [`${MODEL}-instruct`]: { contextWindow: 64_000 }, [MODEL]: { contextWindow: 64_000 } },
    routes: [
      { match: isLead, respond: step(lead) },
      { match: isBuilder, respond: step(builder) },
      { match: isChecker, respond: step(checker) },
      { match: () => true, respond: say("A game") },
    ],
  });
  // The form's address goes to the scripted model; the check of the key has a fixed one, answered here in its place.
  const real = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    if (String(url) !== "https://openrouter.ai/api/v1/key") return real(url, options);
    const known = new Headers(options?.headers).get("authorization") === `Bearer ${KEY}`;
    return Promise.resolve(Response.json({}, { status: known ? 200 : 401 }));
  };
  t.after(async () => {
    globalThis.fetch = real;
    await model.close();
  });
  return model;
}

const play = (model, limitMs, keep = false) => playScenario({ key: KEY, baseURL: model.baseURL, modelId: MODEL, limitMs, keep });
const present = call("present", { files: [{ path: "game.html", description: "The game" }] });
const build = launch("mini-builder", "Goal: a falling-block game.\nFiles: game.html");

test("the acceptance scenario passes when a scripted team plays its roles, and its report tells the run", { skip: noBrowser }, async (t) => {
  let stumbled = false;
  const model = await openRouter(t, {
    lead: [build, launch("mini-checker", "Open: game.html\nMust: the arrows move the piece."), present, say("Your game is ready!")],
    builder: [call("read", { file_path: "notes.txt" }), call("write", { file_path: "game.html", content: GAME }), say("Changed: game.html, new", { reasoning: "The page is whole." })],
    checker: [
      call("browser_navigate", { url: "game.html" }),
      () => {
        if (stumbled) return call("browser_press_key", { key: "ArrowRight" });
        stumbled = true;
        return serverError();
      },
      say("Result: PASS"),
    ],
  });
  const { checks, report, held, file, home } = await play(model, 180_000, true);
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 5 }));
  assert.deepEqual(failed(checks), []);
  assert.equal(checks.length, 11);
  assert.deepEqual(held, ["providers.json"], "the key was in the provider's file alone, and that is gone");
  assert.ok(!report.includes(KEY));
  assert.equal(await readFile(file, "utf8"), report);
  assert.ok((await readdir(dirname(file))).includes("coder.trace.jsonl"), "the report is saved beside the run's logs");
  assert.match(report, /all 11 checks passed/);
  for (const line of [
    /^Mini Coder, the lead .* 1 +4 +3 +0 /m,
    /^Mini Builder 1 .* 1 +3 +2 +1 /m,
    /1\. subagent \(mini-builder: Goal: a falling-block game\. \/ Files: game\.html\): /,
    /got back: Changed: game\.html, new/,
    /2\. write \(file_path: game\.html, content of \d+ characters\): /,
    /thought: The page is whole\.; said: Changed/,
    /^- \+\d+:\d\d Mini Builder 1: read failed: .*notes\.txt/m,
    /^- \+\d+:\d\d Mini Checker 1: model request, retry 1 of 4: 500/m,
  ]) assert.match(report, line);
});

test("a game that heeds no key, loads a script, and nobody checked fails those checks alone", { skip: noBrowser }, async (t) => {
  const poor = GAME.replace("ArrowLeft: -1, ArrowRight: 1", "").replace("<script>", `<script src="http://127.0.0.1:9/library.js"></script><script>`);
  const model = await openRouter(t, { lead: [build, present, say("Your game is ready!")], builder: [call("write", { file_path: "game.html", content: poor }), say("Changed: game.html, new")], checker: [] });
  const { checks, report } = await play(model, 180_000);
  const [team, page, played, ...more] = failed(checks);
  assert.match(team, /no Mini Checker was launched/);
  assert.match(page, /it loads something else/);
  assert.match(played, /the arrow keys change nothing in it/);
  assert.deepEqual(more, []);
  assert.match(report, /3 of 11 checks FAILED/);
});

test("a model that stalls past the time limit still ends in a report", { skip: noBrowser }, async (t) => {
  const model = await openRouter(t, { lead: [build], builder: [hang()], checker: [] });
  const { checks, report } = await play(model, 6000);
  const [late, , page, presented, ...more] = failed(checks);
  assert.match(late, /still at work after/);
  assert.match(page, /0 HTML files: none/);
  assert.match(presented, /no HTML file was presented/);
  assert.deepEqual(more, []);
  assert.match(report, /1\. subagent .*: NO RESULT/);
  assert.match(report, /the lead: subagent never gave a result/);
});
