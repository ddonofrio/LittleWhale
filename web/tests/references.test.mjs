// LittleWhale's own reference entries (references/littlewhale/, references/README.md): each reads, holds nothing of
// the machine it was made on, and is the one a training of its workflow takes, as the repository has the workflow
// and the problem now. An entry that a change to its workflow's texts or to its problem left behind fails here: refresh
// it (references/DEVELOPMENT.md) or remove it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, test } from "node:test";
import { placesOf } from "../public/training-display.js";
import { NOT_KEPT, builtinReferencesDir, listReferences, outsideTools } from "../training-references.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LIBRARY = builtinReferencesDir(ROOT);

/** What no entry may hold, each with what it is: paths, hosts, keys, and anything that names a provider of one home. */
const LOCAL = [
  [/\/Users\/|\/home\/[a-z]|\/private\/|\/var\/folders\/|\/tmp\/|[A-Za-z]:\\\\(Users|Documents)/, "an absolute path of a machine"],
  [/\blocalhost\b|\b127\.0\.0\.1\b|\b0\.0\.0\.0\b|\[::1\]|\b192\.168\.\d|\b10\.\d+\.\d+\.\d+:\d/, "the address of a local server"],
  [/\.littlewhale\/|\/trainings\/[a-f0-9-]{36}|\/nodes\/|swarm-memory/, "a LittleWhale or engine home's path"],
  [/"provider(Id|Name)"\s*:/, "a provider of one home"],
  [/\bsk-[A-Za-z0-9_-]{16,}|\bBearer [A-Za-z0-9._-]{16,}|"(api[-_]?key|apiKey|authorization|x-api-key)"\s*:/i, "a key or a credential"],
  [/"cost(From)?"\s*:\s*(?!null)[^\s]/, "what a call cost"],
];

/** Every file under a folder, relative path → bytes. */
async function filesUnder(folder) {
  const files = new Map();
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (entry.isFile()) files.set(join(entry.parentPath, entry.name).slice(folder.length + 1), await readFile(join(entry.parentPath, entry.name)));
  }
  return files;
}

test("every reference LittleWhale carries reads", async () => {
  const entries = (await listReferences(join(tmpdir(), "littlewhale-references-no-home"), ROOT)).filter((entry) => entry.library === "littlewhale");
  assert.ok(entries.length, "LittleWhale carries at least one reference");
  for (const entry of entries) assert.equal(entry.problem, undefined, `${entry.dir}: ${entry.problem}`);
});

test("no reference LittleWhale carries holds anything of the machine it was made on", async () => {
  const files = await filesUnder(LIBRARY);
  assert.ok(files.size);
  const own = [homedir(), userInfo().username.length >= 3 ? `/${userInfo().username}/` : null].filter(Boolean);
  for (const [path, bytes] of files) {
    const text = bytes.toString("utf8");
    for (const [pattern, what] of LOCAL) assert.doesNotMatch(text, pattern, `${path} holds ${what}`);
    for (const local of own) assert.ok(!text.includes(local), `${path} holds this machine's home folder`);
    assert.ok(!/(^|\/)(work|home|logs)\/|definition\.json$|judgements\.json$/.test(path), `${path} is a run's scratch, a definition or a judgement, which an entry does not keep`);
  }
});

test("no reference LittleWhale carries keeps what a web tool brought from outside: each such result is its note alone", async () => {
  const outside = await outsideTools();
  const files = await filesUnder(LIBRARY);
  let checked = 0;
  for (const [path, bytes] of files) {
    if (!path.endsWith("trace.jsonl")) continue;
    const events = bytes.toString("utf8").split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
    const calls = new Map(events.filter((event) => event.type === "tool/call" && outside.has(event.data?.name)).map((event) => [event.data.callId, event.data.name]));
    for (const event of events) {
      const message = event.type === "tool/result" ? event.data?.message : null;
      if (!message || !calls.has(message.toolCallId) || message.isError === true) continue;
      checked += 1;
      assert.equal(message.content.length, 1, `${path}: a ${calls.get(message.toolCallId)} result holds more than its note`);
      assert.ok(message.content[0].text.startsWith(`${NOT_KEPT} this ${calls.get(message.toolCallId)} call`), `${path}: a ${calls.get(message.toolCallId)} result is kept: ${message.content[0].text.slice(0, 80)}`);
      assert.ok(message.content[0].text.length < 600, `${path}: a ${calls.get(message.toolCallId)} result holds more than its note`);
    }
  }
});

test("no reference LittleWhale carries keeps what only the provider can use: replay state, signatures, encrypted reasoning, response or request ids", async () => {
  const files = await filesUnder(LIBRARY);
  for (const [path, bytes] of files) {
    if (!path.endsWith(".jsonl") && !path.endsWith(".json")) continue;
    const text = bytes.toString("utf8");
    assert.doesNotMatch(text, /"(replayState|responseId|requestId|prefixDigest)"\s*:/, `${path} holds a provider's replay state or id`);
    assert.doesNotMatch(text, /"[A-Za-z]*([Ss]ignature|[Ee]ncrypted|[Rr]edacted)[A-Za-z]*"\s*:/, `${path} holds a signature or an encrypted payload`);
    assert.doesNotMatch(text, /"(msg_|req_|resp_|toolu_|chatcmpl-|call_)[A-Za-z0-9]{6,}/, `${path} holds an id a provider gave`);
  }
});

describe("the references LittleWhale carries match their workflows as the repository has them", () => {
  let home;
  let server;
  let url;

  before(async () => {
    home = await mkdtemp(join(tmpdir(), "littlewhale-references-server-"));
    const port = await new Promise((resolve) => {
      const probe = createServer().listen(0, "127.0.0.1", () => {
        const { port: free } = probe.address();
        probe.close(() => resolve(free));
      });
    });
    url = `http://127.0.0.1:${port}`;
    server = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
      env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", LITTLEWHALE_HOME: home },
      stdio: ["ignore", "pipe", "inherit"],
    });
    await new Promise((resolve, reject) => {
      server.stdout.once("data", resolve);
      server.once("exit", () => reject(new Error("The server did not start.")));
    });
  });

  after(async () => {
    server.kill();
    await new Promise((resolve) => server.once("exit", resolve));
    await rm(home, { recursive: true, force: true });
  });

  const call = async (method, path, body) => {
    const response = await fetch(`${url}${path}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return response.json();
  };

  test("a training of each entry's workflow and problem takes it", async () => {
    const entries = (await listReferences(home, ROOT)).filter((entry) => entry.library === "littlewhale" && entry.record);
    const [workflows, harnesses, swarms, agents] = await Promise.all(["workflows", "harnesses", "swarms", "agents"].map(async (kind) => (await call("GET", `/api/${kind}`))[kind]));
    for (const { dir, record } of entries) {
      const workflow = workflows.find((each) => each.id === record.workflow.id);
      assert.ok(workflow, `${dir}: no workflow ${record.workflow.id} in the repository: remove the entry`);
      const place = placesOf(workflow, { harnesses, swarms, agents }).find((each) => each.agentId === record.agentId);
      assert.ok(place, `${dir}: the agent ${record.agentId} leads no node of ${workflow.name}: remove the entry`);
      const setup = {
        workflowId: workflow.id,
        nodeId: place.nodeId,
        agentId: record.agentId,
        models: { trained: null, reference: null, judge: null, adjuster: null },
        problemSet: record.problemSet,
        sides: { [record.problem.dir]: "train" },
        rounds: 1, runs: 1, certainty: 50, patience: 1, atOnce: 1, othersAtOnce: 1, answer: "", answered: 1,
      };
      const { taken } = await call("POST", "/api/trainings/taken", { setup });
      const part = taken?.[record.problem.dir];
      assert.equal(part?.reference?.library, "littlewhale", `${dir}: a training would measure it again (${part?.measure ?? "its set or place does not read"}): refresh the entry or remove it (references/DEVELOPMENT.md)`);
      assert.equal(join(LIBRARY, part.reference.entry), dir);
    }
  });
});
