import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { afterAnswer, afterFailure, afterGivenUp, declaredStrict, hasStrictTools, isBadRequest, sendsStrict, withStrictTools } from "./rule.mjs";
import { FIELD, strictToolsTransform } from "./transforms.mjs";

const tool = (name, extra = {}) => ({ type: "function", function: { name, description: "d", parameters: { type: "object", properties: {} }, ...extra } });
const CHAT = { api: "openai", path: "/v1/chat/completions" };

test("the feature is a sound declaration; compile mounts the plugin and the transform unless the option is off", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const adaptive = feature.compile({ options: { strictTools: "adaptive" } });
  assert.equal(adaptive.root[0].name, PLUGIN);
  assert.deepEqual(adaptive.root[0].config, { adaptive: true });
  assert.deepEqual(adaptive.gateway, [strictToolsTransform]);
  const always = feature.compile({ options: { strictTools: "on" } });
  assert.deepEqual(always.root[0].config, { adaptive: false });
  assert.deepEqual(always.gateway, [strictToolsTransform]);
  assert.deepEqual(feature.compile({ options: { strictTools: "off" } }), {});
});

test("a tool LittleWhale describes is declared strict, and a tool of an MCP server is not", () => {
  assert.equal(declaredStrict("read"), true);
  assert.equal(declaredStrict("mcp__store__find"), false);
  assert.equal(declaredStrict(""), false);
  assert.equal(declaredStrict(undefined), false);
});

test("a list of tools holds a strict one when one of them is not of an MCP server", () => {
  assert.equal(hasStrictTools([{ name: "mcp__store__find" }, { name: "read" }]), true);
  assert.equal(hasStrictTools([tool("read")]), true);
  assert.equal(hasStrictTools([{ name: "mcp__store__find" }]), false);
  assert.equal(hasStrictTools([]), false);
  assert.equal(hasStrictTools(undefined), false);
});

test("a body's own tools get strict true, an MCP server's tools and a body without tools are left as they are", () => {
  const body = withStrictTools({ tools: [tool("read"), tool("mcp__store__find")] });
  assert.equal(body.tools[0].function.strict, true);
  assert.equal("strict" in body.tools[1].function, false);
  assert.deepEqual(withStrictTools({ messages: [] }), { messages: [] });
});

test("a function that already says whether it is strict keeps what it says", () => {
  assert.equal(withStrictTools({ tools: [tool("read", { strict: false })] }).tools[0].function.strict, false);
});

test("the transform applies to a Chat Completions request the plugin marked, and to no other", () => {
  assert.equal(strictToolsTransform.applies({ ...CHAT, fields: { [FIELD]: true } }), true);
  assert.equal(strictToolsTransform.applies({ ...CHAT, fields: {} }), false);
  assert.equal(strictToolsTransform.applies({ ...CHAT }), false);
  assert.equal(strictToolsTransform.applies({ api: "openai", path: "/v1/responses", fields: { [FIELD]: true } }), false);
  assert.equal(strictToolsTransform.applies({ api: "anthropic", path: "/v1/messages", fields: { [FIELD]: true } }), false);
  assert.equal(strictToolsTransform.request({ tools: [tool("read")] }).tools[0].function.strict, true);
});

test("a failure is a bad request by its status or by the start of its message", () => {
  assert.equal(isBadRequest({ status: 400 }), true);
  assert.equal(isBadRequest({ message: "400 Invalid schema" }), true);
  assert.equal(isBadRequest({ message: "HTTP 400: no" }), true);
  assert.equal(isBadRequest({ status: 500, message: "boom" }), false);
  assert.equal(isBadRequest(), false);
});

test("a model nothing is known of is sent strict tools, and one being tried or learned is not", () => {
  assert.equal(sendsStrict(null), true);
  assert.equal(sendsStrict({ state: "trying", session: "a", at: "1:1" }), false);
  assert.equal(sendsStrict({ state: "off" }), false);
});

test("the first 400 to a strict request starts a try without strict and asks for the request again", () => {
  assert.deepEqual(afterFailure(null, { session: "a", at: "1:1", strict: true, badRequest: true }), { learned: { state: "trying", session: "a", at: "1:1" }, retry: true });
});

test("a failure that is not a 400, or of a request that was not strict, changes nothing", () => {
  assert.deepEqual(afterFailure(null, { session: "a", at: "1:1", strict: true, badRequest: false }), { learned: null, retry: false });
  assert.deepEqual(afterFailure(null, { session: "a", at: "1:1", strict: false, badRequest: true }), { learned: null, retry: false });
  assert.deepEqual(afterFailure({ state: "off" }, { session: "a", at: "1:1", strict: false, badRequest: true }), { learned: { state: "off" }, retry: false });
});

test("a 400 to the try itself means strict was not the reason: nothing is learned and nothing is sent again", () => {
  const trying = { state: "trying", session: "a", at: "1:1" };
  assert.deepEqual(afterFailure(trying, { session: "a", at: "1:1", strict: false, badRequest: true }), { learned: null, retry: false });
  assert.deepEqual(afterFailure(trying, { session: "b", at: "1:1", strict: false, badRequest: true }), { learned: trying, retry: false });
  assert.deepEqual(afterFailure(trying, { session: "a", at: "1:1", strict: false, badRequest: false }), { learned: trying, retry: false });
});

test("an answer to the try teaches that the model takes no strict tools; any other answer teaches nothing", () => {
  const trying = { state: "trying", session: "a", at: "1:1" };
  assert.deepEqual(afterAnswer(trying, "a"), { learned: { state: "off" }, refused: true });
  assert.deepEqual(afterAnswer(trying, "b"), { learned: trying, refused: false });
  assert.deepEqual(afterAnswer(null, "a"), { learned: null, refused: false });
  assert.deepEqual(afterAnswer({ state: "off" }, "a"), { learned: { state: "off" }, refused: false });
});

test("a try that ended with no answer teaches nothing, and another's try goes on", () => {
  const trying = { state: "trying", session: "side:1", at: "1" };
  assert.equal(afterGivenUp(trying, "side:1"), null);
  assert.deepEqual(afterGivenUp(trying, "a"), trying);
  assert.deepEqual(afterGivenUp({ state: "off" }, "side:1"), { state: "off" });
  assert.equal(afterGivenUp(undefined, "side:1"), null);
});
