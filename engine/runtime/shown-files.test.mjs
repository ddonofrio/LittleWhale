import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileShow, mediaTypeOfPath } from "./shown-files.mjs";

test("a shown file has an absolute path, a media type, a description or null, and its size in bytes", async (t) => {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "shown-")));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(join(folder, "out"));
  await writeFile(join(folder, "out", "plot.png"), "png");
  await writeFile(join(folder, "report.md"), "# Report");
  const show = await fileShow({ session: "s", base: folder, files: [{ path: "out/plot.png" }, { path: join(folder, "report.md"), description: "The report." }] });
  assert.deepEqual(show, {
    what: "file",
    session: "s",
    files: [
      { path: join(folder, "out", "plot.png"), mediaType: "image/png", description: null, size: 3 },
      { path: join(folder, "report.md"), mediaType: "text/markdown", description: "The report.", size: 8 },
    ],
  });
});

test("a media type the tool knows is kept, and a file that cannot be read has no size", async () => {
  const show = await fileShow({ session: null, base: "/nowhere", files: [{ path: "song", mediaType: "audio/mpeg", description: "" }] });
  assert.deepEqual(show.files, [{ path: "/nowhere/song", mediaType: "audio/mpeg", description: "", size: null }]);
});

test("nothing to show is null, and an unknown extension is a byte stream", async () => {
  assert.equal(await fileShow({ session: "s", base: "/", files: [] }), null);
  assert.equal(await fileShow({ session: "s", base: "/", files: [{ path: "" }] }), null);
  assert.equal(mediaTypeOfPath("a/b.CSV"), "text/csv");
  assert.equal(mediaTypeOfPath("data.bin"), "application/octet-stream");
});
