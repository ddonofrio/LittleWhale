// The pictures the runtime keeps, read back by the id a session event gives.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readImage } from "./images.mjs";

test("a picture is read from the runtime's store by its id; an unknown or malformed id gives null", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-images-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const bytes = Buffer.from("a picture");
  const digest = createHash("sha256").update(bytes).digest("hex");
  const folder = join(home, "attachments", "v1", "objects", digest.slice(0, 2));
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, digest), bytes);
  assert.deepEqual(await readImage(home, `sha256:${digest}`), bytes);
  assert.equal(await readImage(home, `sha256:${"0".repeat(64)}`), null);
  for (const id of [digest, "sha256:../../../sessions", null, undefined]) assert.equal(await readImage(home, id), null);
});
