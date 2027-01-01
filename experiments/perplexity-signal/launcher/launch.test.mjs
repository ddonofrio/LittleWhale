import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { sse, startFakeUpstream, streamPayloads } from "../recorder/fake-upstream.mjs";
import { taskOf } from "../tasks/tasks.mjs";
import { startDryModel } from "./dry-model.mjs";
import { checkLittleWhale, launch, settingsOf } from "./launch.mjs";

const PLACE = mkdtempSync(join(tmpdir(), "launcher-"));
after(() => rmSync(PLACE, { recursive: true, force: true, maxRetries: 5 }));
const HERE = fileURLToPath(new URL(".", import.meta.url));
const json = (path) => JSON.parse(readFileSync(path, "utf8"));
const until = async (condition, what) => {
  for (let i = 0; i < 600; i += 1) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`never came: ${what}`);
};

let places = 0;
/** A folder for a batch, and a LittleWhale whose runs do what `plan` says. */
function place(plan = []) {
  const own = join(PLACE, String((places += 1)));
  mkdirSync(join(own, "web"), { recursive: true });
  copyFileSync(join(HERE, "stand-in.mjs"), join(own, "web", "server.mjs"));
  writeFileSync(join(own, "web", "plan.json"), JSON.stringify(plan));
  return { own, batch: join(own, "batch"), run: (n, name = "run.json") => join(own, "batch", `run-${n}`, name) };
}
async function go({ own, batch }, args, signal = new AbortController().signal) {
  const said = [];
  const code = await launch(settingsOf(["--batch", batch, "--littlewhale", own, ...args]), { signal, say: (line) => said.push(line) });
  return { code, said: said.join("\n") };
}
async function model(t, options = {}) {
  const server = await startDryModel({ context: 32_768, ...options });
  t.after(() => server.close());
  return server;
}

test("a run that fails loses no other, and a repeated command does only what is missing", async (t) => {
  const { url } = await model(t);
  const at = place(["answer", "crash", "answer"]);
  const first = await go(at, ["--lwie", url]);
  assert.equal(first.code, 1);
  assert.deepEqual([1, 2, 3].map((n) => json(at.run(n)).outcome), ["answered", "littlewhale-gone", "answered"]);
  assert.deepEqual([1, 2, 3].map((n) => json(at.run(n)).requests), [1, 0, 1]);
  assert.equal(readFileSync(at.run(1, "environment/pong.html"), "utf8"), "Pong");
  assert.ok(existsSync(at.run(1, "littlewhale")) && !existsSync(join(at.batch, "home")));
  assert.ok(existsSync(at.run(3, "requests/0001/prompt.jsonl")), "the replay is done");
  assert.equal(json(at.run(3, "requests/0001/request.json")).seed, 300_001);

  const manifest = json(join(at.batch, "manifest.json"));
  assert.deepEqual([manifest.seeds, manifest.model.id, manifest.context.given, manifest.settings.maxTokens], [[1, 2, 3], "omnicoder-9b", 32_768, 16_384]);
  assert.match(manifest.settings.task, /^Write the game Pong/);
  assert.equal(manifest.runs.length, 3);

  renameSync(join(at.batch, "run-2"), join(at.own, "run-2-failed"));
  writeFileSync(join(at.own, "web", "plan.json"), '["answer"]');
  const second = await go(at, ["--lwie", url]);
  assert.equal(second.code, 0, second.said);
  assert.doesNotMatch(second.said, /run [13]: starting/);
  assert.equal(json(at.run(2)).outcome, "answered");
  assert.match((await go(at, ["--lwie", url, "--max-tokens", "9"])).said, /begun with other settings/);
});

/** A model that never ends its answer to a run's request, and answers any other. */
async function endless(t) {
  const server = await startFakeUpstream((request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    const bytes = sse(streamPayloads(request.json, { marked: false }));
    if (request.json.tools || request.json.max_tokens === 1) response.end(bytes);
    else response.write(bytes.subarray(0, 400));
  });
  t.after(() => server.close());
  return server;
}

test("a batch can begin at a later run, which keeps its number as its seed", async (t) => {
  const { url } = await model(t);
  const at = place(["answer", "answer"]);
  const { code, said } = await go(at, ["--lwie", url, "--first-run", "31", "--runs", "2", "--no-replay"]);
  assert.equal(code, 0, said);
  assert.ok(!existsSync(at.run(1)) && existsSync(at.run(31)) && existsSync(at.run(32)) && !existsSync(at.run(33)));
  assert.equal(json(at.run(31, "requests/0001/request.json")).seed, 3_100_001);
  assert.deepEqual([json(at.run(32)).seed, json(join(at.batch, "manifest.json")).seeds], [32, [31, 32]]);
  assert.throws(() => settingsOf(["--batch", "b", "--first-run", "0"]), /--first-run/);
});

test("a run over its time is stopped, and its open request is kept as aborted", async (t) => {
  const { url } = await endless(t);
  const at = place(["ask"]);
  const { code } = await go(at, ["--lwie", url, "--runs", "1", "--minutes", "0.03", "--no-replay"]);
  assert.equal(code, 1);
  const { outcome, stopped_by_launcher, aborted_requests, refused_requests, problems } = json(at.run(1));
  assert.deepEqual([outcome, stopped_by_launcher, aborted_requests, refused_requests, problems], ["time-cap", true, [1], [], []]);
  assert.ok(json(at.run(1, "recorder.json")).closed_at);
});

test("a run whose LWIE goes away is ended before its time", async (t) => {
  const server = await endless(t);
  const at = place(["ask"]);
  const going = go(at, ["--lwie", server.url, "--runs", "1", "--lwie-silence", "1", "--no-replay"]);
  await until(() => existsSync(at.run(1, "requests/0001/response.sse")), "the run's request");
  server.models = { data: [] };
  assert.equal((await going).code, 1);
  assert.equal(json(at.run(1)).outcome, "lwie-gone");
});

test("interrupted, the command keeps the run, stops LWIE as it was told to, and leaves no program behind", async (t) => {
  const at = place(["ask"]);
  const lwie = join(at.own, "lwie.mjs");
  // A daemon that outlives the command that started it, as LWIE's does.
  writeFileSync(lwie, `import { spawn } from "node:child_process";
import { writeFileSync, readFileSync } from "node:fs";
if (process.argv[2] === "stop") process.kill(Number(readFileSync("pid", "utf8")));
else if (process.argv[2] === "serve") {
  const { startFakeUpstream, sse, streamPayloads } = await import(${JSON.stringify(join(HERE, "../recorder/fake-upstream.mjs"))});
  const { url } = await startFakeUpstream((q, s) => { s.writeHead(200, { "content-type": "text/event-stream" }); const b = sse(streamPayloads(q.json, { marked: false })); q.json.tools || q.json.max_tokens === 1 ? s.end(b) : s.write(b.subarray(0, 400)); }, Number(process.env.LWIE_PORT));
} else { writeFileSync("pid", String(spawn(process.execPath, ["lwie.mjs", "serve"], { detached: true, stdio: "ignore" }).pid)); setInterval(() => {}, 1000); }
`);
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const child = spawn(process.execPath, [join(HERE, "launch.mjs"), "--batch", at.batch, "--littlewhale", at.own, "--lwie", `http://127.0.0.1:${port}`, "--lwie-repo", at.own, "--lwie-start", `LWIE_PORT=${port} ${process.execPath} lwie.mjs`, "--lwie-stop", `${process.execPath} lwie.mjs stop`], { stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => child.kill("SIGKILL"));
  let said = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => (said += text));
  await until(() => existsSync(at.run(1, "requests/0001/response.sse")) || child.exitCode !== null, "the run's request");
  assert.equal(child.exitCode, null, said);
  const [, watch] = /watch it at (\S+),/.exec(said);
  child.kill("SIGINT");
  assert.deepEqual(await once(child, "exit"), [130, null], said);
  assert.deepEqual([json(at.run(1)).outcome, json(at.run(1)).aborted_requests, existsSync(at.run(2))], ["interrupted", [1], false]);
  for (const url of [watch, `http://127.0.0.1:${port}/v1/models`]) await assert.rejects(fetch(url), undefined, `${url} still answers`);
});

test("what would spoil a run is found before it starts", async (t) => {
  const { url } = await model(t);
  const marked = await startFakeUpstream();
  const plain = await startFakeUpstream((request, response) => response.writeHead(200, { "content-type": "text/event-stream" }).end(sse(streamPayloads({ ...request.json, logprobs: false }))));
  t.after(() => Promise.all([marked.close(), plain.close()]));
  for (const [args, reason] of [
    [["--lwie", "http://127.0.0.1:9"], /no command to start LWIE was given/],
    [["--lwie", "http://127.0.0.1:9", "--lwie-start", "echo no model; exit 4"], /command that starts LWIE failed/],
    [["--lwie", url, "--context", "8192"], /loaded with a context of 32768 tokens, not 8192/],
    [["--lwie", url, "--model", "other"], /serves omnicoder-9b, not other/],
    [["--lwie", url, "--thought", "apart"], /Use --thought template/],
    [["--lwie", marked.url], /Use --thought apart/],
    [["--lwie", plain.url, "--thought", "apart"], /token_count/],
  ]) {
    const at = place();
    const { code, said } = await go(at, args);
    assert.equal(code, 1);
    assert.match(said, reason);
    assert.ok(!existsSync(join(at.batch, "run-1")));
  }
});

test("a rehearsal sends one request, replays it, and starts no run", async (t) => {
  const { url, requests } = await model(t);
  const at = place();
  assert.equal((await go(at, ["--lwie", url, "--probe-only"])).code, 0);
  assert.deepEqual(requests.filter((request) => request.json).map((request) => request.json.max_tokens), [1024, 1]);
  assert.ok(existsSync(join(at.batch, "probe", "requests", "0001", "prompt.jsonl")) && !existsSync(join(at.batch, "run-1")));
});

test("the replay runs alone, last requests only when asked", async (t) => {
  const { url } = await model(t);
  const at = place(["answer"]);
  await go(at, ["--lwie", url, "--runs", "1", "--no-replay"]);
  assert.ok(!existsSync(at.run(1, "requests/0001/replay")));
  const { code, said } = await go(at, ["replay", "--lwie", url, "--last-only"]);
  assert.equal(code, 0, said);
  assert.ok(existsSync(at.run(1, "requests/0001/prompt.jsonl")));
  assert.doesNotMatch(said, /all requests/);
});

test("a task is chosen by its code, which decides the prompt sent and is written into the manifest and the run", async (t) => {
  const { url } = await model(t);
  const sentFor = async (args, { code, file, language, check, prompt }) => {
    const at = place(["answer"]);
    const { code: status, said } = await go(at, ["--lwie", url, "--runs", "1", "--no-replay", ...args]);
    assert.equal(status, 0, said);
    const { task, settings } = json(join(at.batch, "manifest.json"));
    assert.deepEqual([task, settings.task], [{ code, file, language, check }, prompt]);
    assert.deepEqual([json(at.run(1)).task, json(at.run(1)).expected_file], [code, file]);
    assert.deepEqual(json(at.run(1, "requests/0001/request.json")).messages, [{ role: "user", content: prompt }]);
    return at;
  };
  await sentFor([], taskOf("pong"));
  const at = await sentFor(["--task", "zib"], taskOf("zib"));
  assert.match((await go(at, ["--lwie", url, "--runs", "1", "--task", "bqueue"])).said, /begun with other settings/);
  assert.throws(() => settingsOf(["--batch", "b", "--task", "Write a game"]), /no task Write a game/);
});

test("LittleWhale's strict tools are chosen for a batch, which keeps the choice, and without one nothing is set", async (t) => {
  const { url } = await startFakeUpstream().then((server) => (t.after(() => server.close()), server));
  const args = ["--lwie", url, "--thought", "apart", "--runs", "1", "--no-replay"];
  const manifest = ({ batch }) => json(join(batch, "manifest.json"));
  const plain = place(["answer"]);
  await go(plain, args);
  assert.ok(!("strictTools" in manifest(plain).settings), "a batch begun before the option was there goes on");
  assert.equal(manifest(plain).littlewhale.harness_id, "h", "the predefined harness is used");
  assert.match((await go(plain, [...args, "--strict-tools", "off"])).said, /begun with other settings/);
  const off = place(["answer"]);
  await go(off, [...args, "--strict-tools", "off"]);
  assert.deepEqual([manifest(off).settings.strictTools, manifest(off).settings.strict, manifest(off).littlewhale.harness_id], ["off", false, "h2"]);
  assert.match((await go(off, args)).said, /begun with other settings/);

  const file = join(PLACE, "strict.json");
  writeFileSync(file, '{"strict-tools":"on"}');
  assert.equal(settingsOf(["--config", file, "--batch", "b"]).strictTools, "on");
  assert.equal(settingsOf(["--config", file, "--batch", "b", "--strict-tools", "adaptive"]).strictTools, "adaptive");
  for (const wrong of ["no", ""]) assert.throws(() => settingsOf(["--batch", "b", "--strict-tools", wrong]), /--strict-tools is adaptive, on or off/);
});

test("the command line wins over the file, and a setting that does not exist is refused", () => {
  const file = join(PLACE, "settings.json");
  writeFileSync(file, JSON.stringify({ runs: 5, minutes: 10, "lwie-repo": "." }));
  const settings = settingsOf(["--config", file, "--batch", "b", "--runs", "2"]);
  assert.deepEqual([settings.runs, settings.minutes, settings.lwieRepo, settings.maxTokens], [2, 10, PLACE, 16_384]);
  writeFileSync(file, '{"run":5}');
  assert.throws(() => settingsOf(["--config", file, "--batch", "b"]), /do not exist: run/);
  assert.throws(() => settingsOf([]), /--batch/);
  assert.throws(() => settingsOf(["--batch", "b", "--minutes", "long"]), /takes a number/);
});

test("a Node that LittleWhale does not take is refused, and so is a LittleWhale that is not set up", () => {
  const root = join(PLACE, "root");
  mkdirSync(join(root, "vendor", "deepseek", "node_modules"), { recursive: true });
  writeFileSync(join(root, "package.json"), '{"engines":{"node":"^24.22.3 || >=26.13.1"}}');
  for (const version of ["22.24.0", "24.22.2", "25.9.9", "26.13.0"]) assert.throws(() => checkLittleWhale(root, version), /needs Node/, version);
  for (const version of ["24.22.3", "24.24.0", "26.13.1", "27.0.0"]) checkLittleWhale(root, version);
  rmSync(join(root, "vendor"), { recursive: true });
  assert.throws(() => checkLittleWhale(root, "24.24.0"), /npm run setup/);
});
