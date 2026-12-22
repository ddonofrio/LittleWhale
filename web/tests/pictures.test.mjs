// The pictures a run's agents are shown: which a tool's result holds, how they are kept in the run's logs, and how
// the journal of the whole run groups them.
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pictureStrips, picturesIn } from "../public/pictures.js";
import { keepPictures, readPictures } from "../picture-log.mjs";

const image = (digit, mediaType = "image/png") => ({ type: "image", attachment: { attachmentId: `sha256:${digit.repeat(64)}`, mediaType, width: 40, height: 30 } });

test("the pictures of a tool's result are its image blocks, each by the name of its file", () => {
  assert.deepEqual(picturesIn([{ type: "text", text: "Page" }, image("a"), image("b", "image/jpeg")]), [
    { id: `sha256:${"a".repeat(64)}`, file: `${"a".repeat(64)}.png`, width: 40, height: 30 },
    { id: `sha256:${"b".repeat(64)}`, file: `${"b".repeat(64)}.jpg`, width: 40, height: 30 },
  ]);
  assert.deepEqual(picturesIn([image("a", "image/svg+xml"), { type: "image", attachment: { attachmentId: "../x", mediaType: "image/png" } }, { type: "image" }]), []);
  assert.deepEqual(picturesIn(undefined), []);
});

test("a run keeps each picture once in its logs, and one line for each time an agent was shown it", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "littlewhale-pictures-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const seen = (time, images) => ({ time, node: "h", session: "s", agent: "Checker", tool: "browser_screenshot", images: picturesIn(images) });
  const read = async (id) => (id.includes("c") ? null : Buffer.from(id));
  await keepPictures(folder, seen(1000, [image("a")]), read);
  await keepPictures(folder, seen(2000, [image("a"), image("c")]), read);
  assert.deepEqual((await readdir(join(folder, "pictures"))).sort(), [`${"a".repeat(64)}.png`, "index.jsonl"]);
  assert.equal(await readFile(join(folder, "pictures", `${"a".repeat(64)}.png`), "utf8"), `sha256:${"a".repeat(64)}`);
  const line = { node: "h", session: "s", agent: "Checker", tool: "browser_screenshot", file: `${"a".repeat(64)}.png`, width: 40, height: 30 };
  assert.deepEqual(await readPictures(folder), [{ at: "1970-01-01T00:00:01.000Z", ...line }, { at: "1970-01-01T00:00:02.000Z", ...line }]);
  assert.deepEqual(await readPictures(join(folder, "none")), []);
});

const at = (second) => new Date(second * 1000).toISOString();
const strips = (entries, pictures) => pictureStrips(entries, pictures, (picture) => picture.agent).map((strip) => [strip.label, strip.pictures.map((picture) => picture.id), strip.at]);

test("the pictures between two messages make one strip for each agent, whichever of its sessions saw them", () => {
  const entries = [{ id: "m1", at: at(1) }, { id: "m2", at: at(10) }];
  const pictures = [2, 3, 4, 5, 12].map((second, id) => ({ id, at: at(second), session: `s${id}`, agent: second === 3 ? "Builder" : "Checker" }));
  assert.deepEqual(strips(entries, pictures), [
    ["Checker", [0, 2, 3], at(5)],
    ["Builder", [1], at(3)],
    ["Checker", [4], at(12)],
  ]);
});

test("a strip keeps its key while it grows, and hundreds of pictures are still one strip", () => {
  const entries = [{ id: "m1", at: at(1) }];
  const pictures = Array.from({ length: 700 }, (_, id) => ({ id, at: at(2 + id), agent: "Checker" }));
  const before = pictureStrips(entries, pictures.slice(0, 1), (picture) => picture.agent);
  const after = pictureStrips(entries, pictures, (picture) => picture.agent);
  assert.equal(after.length, 1);
  assert.equal(after[0].key, before[0].key);
  assert.equal(after[0].pictures.length, 700);
});
