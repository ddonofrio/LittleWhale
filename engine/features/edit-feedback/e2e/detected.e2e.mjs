// The `detected` choice of formatAfterEdit: the test formatter (fake-format.mjs) is put on the PATH as `shfmt`, one
// of the formatters Kilo Code detects by its program alone, for this file, before the engine starts.
import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";

const FORMAT = fileURLToPath(new URL("./fake-format.mjs", import.meta.url));

let bin;
let path;
before(async () => {
  bin = await mkdtemp(join(tmpdir(), "lw-edit-feedback-bin-"));
  // shfmt is run as `shfmt -w <file>`.
  await writeFile(join(bin, "shfmt"), `#!/bin/sh\nexec "${process.execPath}" "${FORMAT}" shfmt "$2"\n`);
  await chmod(join(bin, "shfmt"), 0o755);
  path = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${path}`;
});
after(async () => {
  process.env.PATH = path;
  await rm(bin, { recursive: true, force: true });
});

test("under detected, a built-in formatter found on the PATH formats the files it knows, and only those", async (t) => {
  covers(t, "edit-feedback.formatAfterEdit:detected");
  const h = await harness(t, {
    features: ["edit-feedback"],
    agents: [{ tools: ["write"] }],
    options: { "edit-feedback": { formatAfterEdit: "detected", diagnosticsAfterEdit: false } },
    script: [call("write", { file_path: "run.sh", content: "echo hi   \n" }), call("write", { file_path: "notes.wl", content: "x   \n" }), say("Done.")],
  });
  await h.send("Write both.");
  const files = await h.files();
  assert.equal(files["run.sh"], "echo hi\n# formatted by shfmt\n");
  assert.equal(files["notes.wl"], "x   \n");
});
