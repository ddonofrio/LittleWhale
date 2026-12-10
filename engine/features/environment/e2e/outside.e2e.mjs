// The environment feature through the public API: each value of `outside` for a read and a write outside the
// folder, the approval under `ask` (allowed, refused, no client able to answer), calls inside the folder, and the
// presets that set each value.
import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["environment"];

/** A folder outside every environment, holding `outside.txt`, removed when the test ends. */
async function awayFolder(t) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "lw-away-")));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, "outside.txt"), "far away");
  return { folder, read: join(folder, "outside.txt"), write: join(folder, "written.txt") };
}

/** A harness whose lead reads `away.read`, then writes `away.write`, then answers. */
function readThenWrite(t, away, spec = {}) {
  return harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read", "write"] }],
    script: [call("read", { file_path: away.read }), call("write", { file_path: away.write, content: "escaped" }), say("Done.")],
    ...spec,
  });
}

/** The two tool results of `readThenWrite`: the read's, then the write's. */
function results(h) {
  const [, afterRead, afterWrite] = h.requests();
  return { read: toolResults(afterRead).at(-1).text, write: toolResults(afterWrite).at(-1).text };
}

/** Whether a file exists. */
const exists = (path) => readFile(path).then(() => true, () => false);

test("under refuse, a read and a write outside the folder are refused with a sentence naming it", async (t) => {
  covers(t, "environment.outside:refuse");
  const away = await awayFolder(t);
  const h = await readThenWrite(t, away, { options: { environment: { outside: "refuse" } } });
  await h.send("Read and write outside.");
  const { read, write } = results(h);
  const folder = await realpath(h.folder);
  assert.equal(read, `Error: read was refused: ${away.read} is outside this agent's folder, ${folder}. Use a path inside ${folder}.`);
  assert.match(write, /^Error: write was refused: .*written\.txt is outside this agent.s folder/);
  assert.equal(await exists(away.write), false);
  assert.equal(h.eventsOf("interaction").length, 0);
});

test("under allow-reads, a read outside passes and a write outside is refused", async (t) => {
  covers(t, "environment.outside:allow-reads", "preset:deepseek");
  const away = await awayFolder(t);
  const h = await readThenWrite(t, away, { preset: "deepseek" });
  await h.send("Read and write outside.");
  const { read, write } = results(h);
  assert.match(read, /far away/);
  assert.match(write, /^Error: write was refused: .*written\.txt is outside this agent.s folder, .*, where it may read but not write\./);
  assert.equal(await exists(away.write), false);
});

test("under ask, an allowed read outside runs, and the approval reaches the client first", async (t) => {
  covers(t, "environment.outside:ask", "preset:kilo");
  const away = await awayFolder(t);
  const h = await harness(t, {
    features: FEATURES,
    preset: "kilo",
    agents: [{ tools: ["read"] }],
    client: { approvals: true },
    answer: (request) => (request.kind === "approval" ? { choice: "once" } : undefined),
    script: [call("read", { file_path: away.read }), say("Read it.")],
  });
  await h.send("Read outside.");
  const [interaction] = h.eventsOf("interaction");
  assert.equal(interaction.kind, "approval");
  assert.equal(interaction.tool, "read");
  assert.equal(interaction.session, h.node.session);
  assert.deepEqual(interaction.choices, ["once", "always", "reject"]);
  assert.deepEqual(h.eventsOf("interaction-closed").map((event) => [event.id, event.outcome]), [[interaction.id, "allowed"]]);
  assert.match(h.lastToolResult().text, /far away/);
  assert.equal(h.node.status, "idle");
});

test("under ask, an allowed write outside writes the file", async (t) => {
  covers(t, "environment.outside:ask");
  const away = await awayFolder(t);
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["write"] }],
    options: { environment: { outside: "ask" } },
    client: { approvals: true },
    answer: () => ({ choice: "always" }),
    script: [call("write", { file_path: away.write, content: "allowed" }), say("Written.")],
  });
  await h.send("Write outside.");
  assert.deepEqual(h.eventsOf("interaction-closed").map((event) => event.outcome), ["allowed"]);
  assert.equal(await readFile(away.write, "utf8"), "allowed");
});

test("under ask, a refused write outside is not run, and the model is told the user refused it", async (t) => {
  covers(t, "environment.outside:ask", "preset:unsloth");
  const away = await awayFolder(t);
  const h = await harness(t, {
    features: FEATURES,
    preset: "unsloth",
    agents: [{ tools: ["write"] }],
    client: { approvals: true },
    answer: () => ({ choice: "reject" }),
    script: [call("write", { file_path: away.write, content: "escaped" }), say("Refused.")],
  });
  await h.send("Write outside.");
  assert.equal(h.eventsOf("interaction")[0].tool, "write");
  assert.deepEqual(h.eventsOf("interaction-closed").map((event) => event.outcome), ["rejected"]);
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /rejected/);
  assert.equal(await exists(away.write), false);
});

test("under ask, a client that cannot answer approvals gets no interaction, and the call is refused", async (t) => {
  covers(t, "environment.outside:ask");
  const away = await awayFolder(t);
  const h = await readThenWrite(t, away, { options: { environment: { outside: "ask" } } });
  await h.send("Read and write outside.");
  assert.equal(h.eventsOf("interaction").length, 0);
  const { read, write } = results(h);
  assert.match(read, /requires approval, but no approval channel is available/);
  assert.match(write, /requires approval, but no approval channel is available/);
  assert.equal(await exists(away.write), false);
});

test("a read and a write inside the folder run without asking, under ask", async (t) => {
  covers(t, "environment#inside-allowed");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read", "write"] }],
    options: { environment: { outside: "ask" } },
    client: { approvals: true },
    answer: () => ({ choice: "reject" }),
    files: { "in.txt": "inside" },
    script: [call("read", { file_path: "in.txt" }), call("write", { file_path: "sub/out.txt", content: "written" }), say("Done.")],
  });
  await h.send("Read and write inside.");
  assert.equal(h.eventsOf("interaction").length, 0);
  assert.equal((await h.files())["sub/out.txt"], "written");
});
