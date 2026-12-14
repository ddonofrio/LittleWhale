// The tool-texts transform inside a real gateway, between a test client and an upstream server on 127.0.0.1 that
// records what it receives: the request a provider gets carries the agent's texts in the OpenAI and the Anthropic
// shapes, and a request of another agent, or with no field, carries the library's.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { startGateway } from "../../gateway/index.mjs";
import { requestFieldsTransform } from "../../gateway/request-fields.mjs";
import { FIELD, toolTextsTransform } from "./transforms.mjs";

const TABLE = { "lw-lead": [{ tool: "read", parameter: "", text: "Trained read text." }, { tool: "read", parameter: "file_path", text: "Trained path text." }] };
const SCHEMA = { type: "object", properties: { file_path: { type: "string", description: "Library path text." } } };

/** An upstream that records each JSON body and answers `{}`. */
async function upstream(t) {
  const bodies = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    bodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    response.writeHead(200, { "content-type": "application/json" });
    response.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  return { url: `http://127.0.0.1:${server.address().port}`, bodies };
}

/** Sends one body through a gateway route of `api` at `path`, with the field naming `preset` when given. */
async function through(t, api, path, body, preset) {
  const up = await upstream(t);
  const gateway = await startGateway({ log: () => {} });
  t.after(() => gateway.close());
  const access = gateway.register({ node: "n1", routes: [{ id: "p", api, baseURL: up.url }], transforms: [requestFieldsTransform, toolTextsTransform(TABLE)] });
  const headers = { "content-type": "application/json" };
  if (preset) headers["x-littlewhale-request"] = Buffer.from(JSON.stringify({ [FIELD]: preset })).toString("base64url");
  const response = await fetch(`${access.baseURL("p")}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  await response.text();
  return up.bodies[0];
}

const openaiBody = () => ({ model: "m", messages: [], tools: [{ type: "function", function: { name: "read", description: "Library read text.", parameters: structuredClone(SCHEMA) } }] });
const anthropicBody = () => ({ model: "m", messages: [], tools: [{ name: "read", description: "Library read text.", input_schema: structuredClone(SCHEMA) }] });

test("an OpenAI request of the agent reaches the provider with its texts", async (t) => {
  const sent = await through(t, "openai", "/chat/completions", openaiBody(), "lw-lead");
  assert.equal(sent.tools[0].function.description, "Trained read text.");
  assert.equal(sent.tools[0].function.parameters.properties.file_path.description, "Trained path text.");
});

test("an Anthropic request of the agent reaches the provider with its texts", async (t) => {
  const sent = await through(t, "anthropic", "/v1/messages", anthropicBody(), "lw-lead");
  assert.equal(sent.tools[0].description, "Trained read text.");
  assert.equal(sent.tools[0].input_schema.properties.file_path.description, "Trained path text.");
});

test("a request of another agent, or with no field, reaches the provider with the library's texts", async (t) => {
  assert.deepEqual(await through(t, "openai", "/chat/completions", openaiBody(), "lw-critic"), openaiBody());
  assert.deepEqual(await through(t, "anthropic", "/v1/messages", anthropicBody(), null), anthropicBody());
});
