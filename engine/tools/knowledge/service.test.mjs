import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { apply, FILES_SCOPE, vectorsOf } from "./service.mjs";

/** A vector of three numbers from the words a text holds: whales, code, the rest. */
const vectorOf = (text) => [/whale/i.test(text) ? 1 : 0, /function/i.test(text) ? 1 : 0, 0.1];

/** The knowledge index over a temporary folder, with a fake embeddings service when `dense`. */
async function index(t, { dense = true, files = {}, failing = false } = {}) {
  const folder = await mkdtemp(join(tmpdir(), "lw-knowledge-"));
  const effects = [];
  t.after(async () => {
    for (const stop of effects) stop();
    await rm(folder, { recursive: true, force: true });
  });
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(folder, "env", path, ".."), { recursive: true });
    await writeFile(join(folder, "env", path), text);
  }
  const sent = [];
  const ctx = {
    littlewhaleServices: {
      get: (id) => (id === "embeddings" && dense ? { providerId: "p", modelId: "e", settings: {} } : null),
      async request(id, { body }) {
        sent.push(body);
        if (failing) return { ok: false, status: 400, json: { error: { message: "No." } } };
        return { ok: true, status: 200, json: { data: body.input.map((text, index) => ({ index, embedding: vectorOf(text) })) } };
      },
      errorText: (id, answer) => `The ${id} service answered with status ${answer.status}.`,
    },
    effect: (make) => effects.push(make()),
    provide: (key, value) => (ctx[key] = value),
  };
  apply(ctx, { folder: join(folder, "env"), database: join(folder, "node", "knowledge.sqlite"), dense });
  return { knowledge: ctx.littlewhaleKnowledge, sent, folder: join(folder, "env") };
}

test("an embeddings answer gives the vectors in the order of the texts, or says what is wrong", () => {
  assert.deepEqual(vectorsOf({ data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] }, 2), { vectors: [[1], [2]] });
  assert.deepEqual(vectorsOf({ data: [{ index: 0, embedding: [1] }] }, 2), { error: "The embeddings service returned 1 vectors for 2 texts." });
  assert.deepEqual(vectorsOf({ nothing: true }, 1), { error: "The embeddings service answered without vectors." });
});

test("the environment's files are indexed, searched by words and meaning, and read again when they change", async (t) => {
  const { knowledge, sent, folder } = await index(t, { files: { "notes/whales.md": "The blue whale sings at dawn.", "src/app.js": "function run() { return 1; }" } });
  assert.deepEqual(await knowledge.syncFiles(), { indexed: 2, removed: 0 });
  assert.deepEqual(await knowledge.syncFiles(), { indexed: 0, removed: 0 }, "unchanged files are not read again");
  const [best] = await knowledge.search(FILES_SCOPE, "whale songs");
  assert.equal(best.path, "notes/whales.md");
  assert.ok(best.dense > 0.9);
  const inSrc = await knowledge.search(FILES_SCOPE, "whale", { pathPrefix: "src" });
  assert.ok(inSrc.every((hit) => hit.path.startsWith("src/")));
  await writeFile(join(folder, "notes/whales.md"), "Nothing about sea mammals now.");
  await rm(join(folder, "src/app.js"));
  const changed = await knowledge.syncFiles();
  assert.equal(changed.removed, 1);
  assert.deepEqual((await knowledge.search(FILES_SCOPE, "blue")).map((hit) => hit.text), ["Nothing about sea mammals now."], "the old text is gone; by meaning, every passage ranks");
  assert.ok(sent.every((body) => body.input.length <= 32));
});

test("documents a feature gives are put in their own scope with their ordinal, and the floor keeps only close passages", async (t) => {
  const { knowledge } = await index(t);
  await knowledge.index("conversation:s1", [{ key: "a", name: "earlier turn (user)", text: "user: the whale is called Bob", ordinal: 3 }, { key: "b", name: "earlier turn (user)", text: "user: a function to sort", ordinal: 4 }]);
  const hits = await knowledge.search("conversation:s1", "whale name", { minDense: 0.7 });
  assert.deepEqual(hits.map((hit) => [hit.ordinal, hit.text]), [[3, "user: the whale is called Bob"]]);
  assert.equal((await knowledge.search(FILES_SCOPE, "whale")).length, 0, "scopes are apart");
});

test("without an embeddings service, or when it fails, searches go by words alone", async (t) => {
  const plain = await index(t, { dense: false, files: { "a.md": "whale facts" } });
  await plain.knowledge.syncFiles();
  const [hit] = await plain.knowledge.search(FILES_SCOPE, "whale");
  assert.equal(hit.dense, null);
  assert.equal(plain.knowledge.dense, false);
  await assert.rejects(plain.knowledge.embed(["x"]), /This harness has no embeddings service/);
  const broken = await index(t, { failing: true, files: { "a.md": "whale facts" } });
  await broken.knowledge.syncFiles();
  assert.equal((await broken.knowledge.search(FILES_SCOPE, "whale")).length, 1);
  await assert.rejects(broken.knowledge.embed(["x"]), /The embeddings service answered with status 400\./);
});
