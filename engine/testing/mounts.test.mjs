import assert from "node:assert/strict";
import { test } from "node:test";
import { checkNamedOptions, mountedFamilies, mountedFeatures } from "./mounts.mjs";

const REGISTRY = [{ id: "a" }, { id: "b" }, { id: "c" }];
const FAMILIES = [
  { id: "files", tools: [{ id: "read" }, { id: "write" }] },
  { id: "shell", tools: [{ id: "bash" }] },
  { id: "web", tools: [{ id: "web_fetch" }] },
];

test("a spec that names no feature mounts none", () => {
  assert.deepEqual(mountedFeatures(undefined, REGISTRY), []);
  assert.deepEqual(mountedFeatures([], REGISTRY), []);
});

test("named features are mounted by id or as objects, in the registry's order, then the others in the order named", () => {
  const fixture = { id: "fixture" };
  const other = { id: "other" };
  assert.deepEqual(mountedFeatures([other, "c", fixture, "a"], REGISTRY), [REGISTRY[0], REGISTRY[2], other, fixture]);
});

test("an object with a registry feature's id takes that feature's place", () => {
  const replaced = { id: "b", replaced: true };
  assert.deepEqual(mountedFeatures(["c", replaced], REGISTRY), [replaced, REGISTRY[2]]);
});

test("\"all\" mounts the whole registry", () => {
  assert.deepEqual(mountedFeatures("all", REGISTRY), REGISTRY);
  assert.deepEqual(mountedFamilies("all", [], FAMILIES), FAMILIES);
});

test("an unknown id, an id named twice, or a value that is no list is refused", () => {
  assert.throws(() => mountedFeatures(["z"], REGISTRY), /names the feature "z", which is not registered\. Registered: a, b, c\./);
  assert.throws(() => mountedFeatures(["a", { id: "a" }], REGISTRY), /names the feature "a" twice/);
  assert.throws(() => mountedFeatures("a", REGISTRY), /features must be "all" or a list/);
  assert.throws(() => mountedFamilies(["nope"], [], FAMILIES), /names the tool family "nope", which is not registered/);
});

test("the families mounted are those listing an agent's tool, then those named", () => {
  const fixture = { id: "naps", tools: [{ id: "nap" }] };
  const agents = [{ tools: ["read"] }, { tools: ["bash", "nap"] }, {}];
  assert.deepEqual(mountedFamilies([fixture, "web"], agents, FAMILIES).map((family) => family.id), ["files", "shell", "naps", "web"]);
  assert.deepEqual(mountedFamilies(undefined, [{ tools: [] }], FAMILIES), []);
  assert.deepEqual(mountedFamilies(["files"], agents, FAMILIES).map((family) => family.id), ["shell", "files"]);
});

test("options set for a mounted feature pass", () => {
  checkNamedOptions({ options: { a: { x: 1 } }, agentOptions: { lead: { a: { x: 2 } } } }, [{ id: "a" }]);
  checkNamedOptions({}, []);
});

test("options set for a feature the test does not mount fail at once, saying to name it", () => {
  assert.throws(() => checkNamedOptions({ options: { nudges: {} } }, [{ id: "a" }]), {
    message: 'The test sets options for "nudges", which it does not mount. An end-to-end test runs exactly the features it names: add it to the spec\'s features, as in harness(t, { features: ["nudges"], … }).',
  });
  assert.throws(() => checkNamedOptions({ options: { a: {} }, agentOptions: { lead: { b: {}, c: {} }, other: { b: {} } } }, [{ id: "a" }]), /options for "b", "c", which it does not mount\. .*add them to the spec's features/);
});
