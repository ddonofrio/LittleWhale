// The render family through the public API, on the scripted model: `present` records files as deliverables, and
// the client is asked to show them.
import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, harness, say, test, toolNames } from "../../../testing/index.mjs";

test("present records a file as a deliverable and asks the client to show it", async (t) => {
  covers(t, "tool.present:valid");
  const h = await harness(t, {
    agents: [{ tools: ["present"] }],
    files: { "report.md": "# Report" },
    script: [call("present", { files: [{ path: "report.md", description: "The report." }] }), say("Here it is.")],
  });
  await h.send("Give me the report.");
  const path = join(await realpath(h.folder), "report.md");
  const result = h.lastToolResult();
  assert.equal(result.error, false, result.text);
  assert.equal(result.text, `Presented ${path}`);
  assert.deepEqual(toolNames(h.requests()[0]), ["present"]);
  const [show] = h.eventsOf("show");
  assert.equal(show.what, "file");
  assert.equal(show.session, h.node.session);
  assert.deepEqual(show.files, [{ path, mediaType: "text/markdown", description: "The report.", size: 8 }]);
  const record = h.sessionEvents().find((event) => event.type === "deliverables/presented");
  assert.deepEqual(record.data.files, [{ path, description: "The report." }]);
});

test("present without files comes back as an error the model can correct", async (t) => {
  covers(t, "tool.present:invalid-arguments");
  const h = await harness(t, { agents: [{ tools: ["present"] }], script: [call("present", { files: [] }), say("Nothing to present.")] });
  await h.send("Present something.");
  assert.equal(h.lastToolResult().error, true);
  assert.equal(h.lastToolResult().text, "Error: invalid arguments: present accepts 1 to 8 files");
  assert.deepEqual(h.eventsOf("show"), []);
});

test("presenting a file that does not exist says so and shows nothing", async (t) => {
  covers(t, "tool.present:failure");
  const h = await harness(t, { agents: [{ tools: ["present"] }], script: [call("present", { files: [{ path: "missing.pdf" }] }), say("It is missing.")] });
  await h.send("Present missing.pdf.");
  assert.equal(h.lastToolResult().error, true);
  assert.match(h.lastToolResult().text, /Cannot present missing\.pdf: file not found\. Check the path, create the file if needed, and retry\./);
  assert.deepEqual(h.eventsOf("show"), []);
});

test("more files than one call may present are refused", async (t) => {
  covers(t, "tool.present:limits");
  const files = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`f${index}.txt`, `${index}`]));
  const h = await harness(t, { agents: [{ tools: ["present"] }], files, script: [call("present", { files: Object.keys(files).map((path) => ({ path })) }), say("Too many.")] });
  await h.send("Present them all.");
  assert.equal(h.lastToolResult().text, "Error: invalid arguments: present accepts 1 to 8 files");
});
