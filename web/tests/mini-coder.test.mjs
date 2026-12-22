// What Mini Coder's chat asks for before its first message (public/mini-coder-setup.js): nothing that is already
// there, one thing at a time, and never a model that cannot do the work. e2e/mini-coder.e2e.mjs drives the window.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readBuiltins } from "../builtins.mjs";
import { MINI_CODER_WORKFLOW, activeChat, chatSetup, folderChanges, launchPlace, servedModels } from "../public/mini-coder-setup.js";

const local = { id: "p1", name: "LM Studio" };
const cloud = { id: "p2", name: "Cloud" };
const served = (id, modelId = "small") => ({ id, name: id, modelId });
const vendors = [
  { vendor: "Qwen", models: [{ key: "a", name: "Small", tools: null, providers: [served("p1"), served("p2", "qwen/small")] }] },
  { vendor: "Meta", models: [{ key: "b", name: "Chatty", tools: false, providers: [served("p1", "chatty")] }, { key: "c", name: "Big", tools: true, providers: [served("p2", "big")] }] },
];
const online = { p1: { online: true }, p2: { online: true } };
const kept = { providerId: "p1", modelId: "small", name: "Small", vendor: "Qwen", providerName: "LM Studio", effort: null };
const setup = (state) => chatSetup({ providers: [local, cloud], status: online, vendors, kept: null, picked: null, ...state });

test("with no provider, the provider is what is missing", () => {
  const { step, provider } = setup({ providers: [], status: {} });
  assert.deepEqual([step, provider], ["provider", null]);
});

test("a kept model its provider serves is ready, and asks nothing", () => {
  const { step, provider, model, listed } = setup({ kept });
  assert.deepEqual([step, provider.id, model.modelId, listed.key], ["ready", "p1", "small", "a"]);
});

test("a provider with no model kept asks for the model, offering that provider's", () => {
  const { step, provider, models } = setup({ picked: "p2" });
  assert.deepEqual([step, provider.id, models.map((item) => item.entry.modelId)], ["model", "p2", ["qwen/small", "big"]]);
});

test("picking another provider asks for one of its models, though the kept one still works", () => {
  const { step, provider, model, lost } = setup({ kept, picked: "p2" });
  assert.deepEqual([step, provider.id, model, lost], ["model", "p2", null, null]);
});

test("nothing is chosen before the providers have answered, and the kept model is shown meanwhile", () => {
  const { step, model } = setup({ kept, status: null });
  assert.deepEqual([step, model.name], ["checking", "Small"]);
});

test("an offline provider says why, and an online one is preferred when nothing is kept", () => {
  const status = { p1: { online: false, reason: "unreachable" }, p2: { online: true } };
  assert.deepEqual([setup({ kept, status }).step, setup({ kept, status }).reason], ["offline", "unreachable"]);
  assert.equal(setup({ status }).provider.id, "p2");
});

test("a provider LittleWhale cannot check is not ready", () => {
  assert.equal(setup({ kept, status: { p1: { online: null, reason: "unchecked" } } }).step, "offline");
});

test("a kept model that is no longer served is asked for again, by name", () => {
  const { step, lost } = setup({ kept: { ...kept, modelId: "gone", name: "Gone" } });
  assert.deepEqual([step, lost], ["model", "Gone"]);
});

test("a kept model whose provider was deleted is asked for again", () => {
  assert.equal(setup({ providers: [cloud], kept }).step, "model");
});

test("models that do not call tools are left out and counted", () => {
  const { models, toolless } = servedModels(vendors, "p1");
  assert.deepEqual([models.map((item) => item.entry.name), toolless], [["Small"], 1]);
  assert.equal(setup({ kept: { ...kept, modelId: "chatty" } }).step, "model");
});

test("a chosen folder that cannot be used is asked for once the model is in place", () => {
  assert.equal(setup({ kept, folderLost: true }).step, "folder");
  assert.equal(setup({ kept, folderLost: true }).listed.key, "a", "the model stays in reach");
  assert.equal(setup({ folderLost: true }).step, "model");
});

test("a chat with no folder chosen gets a new environment, and one with a folder the environment saved for it, or a first one", () => {
  const environments = [{ id: "e1", name: "Site", folder: "/code/site" }];
  assert.deepEqual(launchPlace(null, environments, "Mini Coder 1"), { name: "Mini Coder 1" });
  assert.deepEqual(launchPlace("/code/site", environments, "Mini Coder 1"), { id: "e1" });
  assert.deepEqual(launchPlace("/code/game", environments, "Mini Coder 1"), { name: "game", folder: "/code/game" });
  assert.deepEqual(launchPlace("/", environments, "Mini Coder 1"), { name: "/", folder: "/" });
});

test("the next chat works elsewhere when the kept folder is not the one of the chat in progress", () => {
  const root = "/home/environments";
  assert.equal(folderChanges(null, `${root}/chat`, root), false, "a new folder each chat, as this one had");
  assert.equal(folderChanges("/code/site", "/code/site", root), false);
  assert.equal(folderChanges("/code/site", `${root}/chat`, root), true);
  assert.equal(folderChanges(null, "/code/site", root), true);
});

test("the chat in progress is the user's active run of the workflow", () => {
  const run = (id, fields) => ({ id, workflowId: "w", status: "running", ...fields });
  assert.equal(activeChat([run("ended", { status: "stopped" }), run("board", { board: { id: "b" } }), run("other", { workflowId: "x" }), run("mine")], "w").id, "mine");
  assert.equal(activeChat([run("ended", { status: "finished" })], "w"), null);
});

test("Mini Coder's workflow is predefined, and starts with the user", async () => {
  const workflow = (await readBuiltins("workflows")).find((item) => item.id === MINI_CODER_WORKFLOW);
  assert.ok(workflow, "no predefined workflow has the id Mini Coder runs");
  assert.equal(workflow.nodes.find((node) => node.id === workflow.startId).kind, "user");
});
