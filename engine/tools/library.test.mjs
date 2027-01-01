import assert from "node:assert/strict";
import { test } from "node:test";
import { differences, flattenSchema, sameDescription, sameText, schemaOfType, toolsetDifferences, typeOf } from "./library.mjs";

const entry = (parameters, description = "Read a file.") => ({ path: "vendor/x/files/read.json", tool: { id: "read", parameters }, description });
const schema = { type: "object", properties: { path: { type: "string", description: "The file." }, limit: { type: "integer", description: "Lines." } }, required: ["path"] };
const PARAMETERS = [
  { name: "path", type: "string", required: true, description: "The file." },
  { name: "limit", type: "integer", required: false, description: "Lines." },
];

test("a JSON Schema's types are written as the library writes them, and back", () => {
  assert.equal(typeOf({ type: "string", enum: ["a", "b"] }), '"a" | "b"');
  assert.equal(typeOf({ type: "array", items: { type: "string" } }), "array<string>");
  assert.equal(typeOf({ type: "array", items: { type: "string", enum: ["x"] } }), 'array<"x">');
  assert.deepEqual(schemaOfType('"a" | "b"'), { type: "string", enum: ["a", "b"] });
  assert.deepEqual(schemaOfType("array<string>"), { type: "array", items: { type: "string" } });
  assert.deepEqual(schemaOfType("number"), { type: "number" });
});

test("nested fields are named by their path, an array of objects' with []", () => {
  const nested = {
    type: "object",
    properties: {
      edits: { type: "array", description: "E", items: { type: "object", properties: { old: { type: "string", description: "O" } }, required: ["old"] } },
      options: { type: "object", description: "P", properties: { timeout: { type: "number" } } },
    },
  };
  assert.deepEqual(flattenSchema(nested), [
    { name: "edits", type: "array<object>", required: false, description: "E" },
    { name: "edits[].old", type: "string", required: true, description: "O" },
    { name: "options", type: "object", required: false, description: "P" },
    { name: "options.timeout", type: "number", required: false, description: "" },
  ]);
});

test("a description matches its library text, interpolations and conditions included", () => {
  assert.ok(sameDescription("Read a file.", "Read a file."));
  assert.ok(!sameDescription("Read a file now.", "Read a file."));
  assert.ok(sameDescription("Returns up to 100 paths.", "Returns up to {{caps.max}} paths."));
  assert.ok(sameDescription("Pick one.\n\nYour models:\nm: M", "Pick one.\n\nThe harness appends your models here."));
  const conditions = "## Legacy mode\n\nAsk the user.\n\n## Timed mode\n\nAsk the user in time.";
  assert.ok(sameDescription("Ask the user in time.", conditions));
  assert.ok(!sameDescription("Ask nobody.", conditions));
  const appended = "Send text.\n\n## When background mode is on\n\nAppended to the description:\n\n Background mode returns a job id.";
  assert.ok(sameDescription("Send text.", appended));
  assert.ok(sameDescription("Send text. Background mode returns a job id.", appended));
  assert.ok(!sameDescription("Send text. Something else.", appended));
  assert.ok(sameText('Such as "cmd+a".', 'Such as "{{mod}}+a".'));
});

test("a tool the model received as the library shows it has no difference", () => {
  assert.deepEqual(differences("read", [{ name: "read", description: "Read a file.", parameters: schema }], entry(PARAMETERS)), []);
});

test("each way a tool can differ from its library entry is named", () => {
  const library = [{ ...PARAMETERS[0], type: "integer", required: false, description: "Old." }, { name: "gone", type: "string", required: false, description: "" }];
  const found = differences("read", [{ name: "read", description: "Read it.", parameters: schema }], entry(library));
  assert.deepEqual(found, [
    "read (vendor/x/files/read.json): the description differs",
    "read (vendor/x/files/read.json): path is string for the model, integer in the library",
    "read (vendor/x/files/read.json): path is required for the model, not in the library",
    "read (vendor/x/files/read.json): path's description differs",
    "read (vendor/x/files/read.json): the model's parameter limit is not in the library",
    "read (vendor/x/files/read.json): the library's parameter gone is never the model's",
  ]);
  assert.deepEqual(differences("read", [{ name: "read", description: "Read a file.", parameters: { path: { type: "string" } } }], entry([]), { parameters: true }), [
    "read (vendor/x/files/read.json): the parameters the model receives are not an object schema",
  ]);
  assert.deepEqual(differences("x", [], undefined), ["x: no library file has this id"]);
  assert.match(differences("read", [{ name: "read", description: "Hi.", parameters: schema }], entry(PARAMETERS, null))[0], /the library gives no description; the model reads "Hi\."/);
});

test("a parameter an option withholds is fine when another request had it", () => {
  const without = { type: "object", properties: { path: schema.properties.path }, required: ["path"] };
  const requests = [{ name: "read", description: "Read a file.", parameters: without }, { name: "read", description: "Read a file.", parameters: schema }];
  assert.deepEqual(differences("read", requests, entry(PARAMETERS)), []);
  assert.deepEqual(differences("read", requests.slice(0, 1), entry(PARAMETERS)), ["read (vendor/x/files/read.json): the library's parameter limit is never the model's"]);
});

test("a parameter each run closes to its own values is the library's string, and any other closed one is a difference", () => {
  const closed = { ...schema, properties: { ...schema.properties, path: { ...schema.properties.path, enum: ["a", "b"] } } };
  const received = [{ name: "read", description: "Read a file.", parameters: closed }];
  assert.deepEqual(differences("read", received, entry(PARAMETERS), { closed: ["path"] }), []);
  assert.deepEqual(differences("read", received, entry(PARAMETERS)), ['read (vendor/x/files/read.json): path is "a" | "b" for the model, string in the library']);
});

test("an Unreal toolset's entry is compared with its Python signatures and docstrings", () => {
  const python = [
    "class SaveTools(unreal.ToolsetDefinition):",
    '    """Saves things."""',
    "",
    "    @toolset_registry.tool_call",
    "    @staticmethod",
    "    def save_as(path: str, force: bool = False) -> str:",
    '        """Saves the level.',
    "",
    "        Args:",
    "            path: Where to save,",
    "                under /Game.",
    "            force: Overwrite.",
    "",
    "        Returns:",
    "            The path.",
    '        """',
  ].join("\n");
  const toolset = (parameters, description) => ({ path: "vendor/u/other/save.json", tool: { id: "level.SaveTools", parameters }, description });
  const text = "Saves things.\n\n## save_as\n\nSaves the level.\n\nReturns:\n    The path.\n\n- path (required): Where to save,\n    under /Game.\n- force: Overwrite.\n\n## Notes\n\nAbout it.";
  const own = [
    { name: "save_as.path", type: "string", required: true, description: "Where to save, under /Game." },
    { name: "save_as.force", type: "boolean", required: false, description: "Overwrite." },
  ];
  assert.deepEqual(toolsetDifferences(toolset(own, text), python), []);
  assert.deepEqual(toolsetDifferences(toolset([own[0]], text.replace("Saves things.", "Saves.")), python), [
    "level.SaveTools (vendor/u/other/save.json): the description differs from the toolset's docstring",
    "level.SaveTools (vendor/u/other/save.json): the toolset's parameter save_as.force is not in the library",
  ]);
});
