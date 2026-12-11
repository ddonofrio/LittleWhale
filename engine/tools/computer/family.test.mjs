import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import { permissionText, resultOf } from "./cua.mjs";
import { DriverError, missingMembers } from "./driver.mjs";
import family, { PLUGIN, REAL_DRIVER, TOOL_PLUGIN } from "./family.mjs";
import { standInDriver } from "./stand-in.mjs";
import { description, parameters } from "./texts.mjs";

const SEES = [{ providerId: "p", modelId: "qwen/qwen3-vl-8b-instruct", input: ["text", "image"] }];
const lead = { id: "lead", name: "Lead", models: SEES };
const on = { "computer-use-policy": { computerUse: true } };

test("the computer family is a sound declaration: one tool on macOS, with live and manual classes", () => {
  assert.deepEqual(problemsOfFamily(family), []);
  const [tool] = family.tools;
  assert.equal(tool.id, "computer");
  assert.deepEqual(tool.needs, { platform: "darwin" });
  assert.ok(tool.classes.some((item) => item.on === "live"));
  assert.ok(tool.classes.filter((item) => item.on === "manual").length >= 3);
});

test("compile mounts the root plugin with the harness's options and the real driver, and the tool in the agent's preset", () => {
  const options = { "computer-use-policy": { computerUse: true, computerAllowedApps: ["Notes"], computerBlockedApps: ["Mail"], computerGrantIdleMinutes: 5 } };
  assert.deepEqual(family.compile({ definition: {}, agent: lead, tools: ["computer"], options }), {
    root: [{ id: "littlewhale-computer", name: PLUGIN, config: { coordinates: "auto", allowedApps: ["Notes"], blockedApps: ["Mail"], grantIdleMinutes: 5, driver: REAL_DRIVER } }],
    preset: [{ id: "littlewhale-computer-tool", name: TOOL_PLUGIN, config: { mode: "grid" } }],
    surface: { computer: { from: "computer" } },
  });
});

test("compile notes why an agent is not offered the tool", () => {
  assert.deepEqual(family.compile({ definition: {}, agent: lead, tools: ["computer"], options: {} }), {
    notes: ["The tool computer is not offered to Lead: the harness does not let it use the computer (computerUse is off)."],
  });
  const blind = { ...lead, models: [{ providerId: "p", modelId: "m", input: ["text"] }] };
  assert.deepEqual(family.compile({ definition: {}, agent: blind, tools: ["computer"], options: on }), {
    notes: ["The tool computer is not offered to Lead: needs a model that sees images, and none of its models does."],
  });
});

test("the description is Studio's for the mode, with the system filled in, and then's items are spelled out", () => {
  const system = { os: "macOS", shortcutModifier: "cmd" };
  assert.match(description("pixels", system), /^See and control this computer \(macOS\) while .* x and y are pixels in the latest screenshot, counted from its top-left corner\. .*shortcuts such as cmd\+c/);
  assert.match(description("grid", system), /x and y run from 0 to 1000 across the latest screenshot/);
  const schema = parameters(system);
  assert.deepEqual(schema.required, ["action"]);
  assert.equal(schema.properties.action.enum.length, 12);
  assert.equal(schema.properties.keys.description, 'For key: a key or shortcut, such as "enter" or "cmd+a".');
  assert.deepEqual(schema.properties.region, { type: "array", items: { type: "number" }, description: "For zoom: left, top, right, bottom of the part to enlarge." });
  assert.deepEqual(schema.properties.then.items.required, ["action"]);
  assert.deepEqual(schema.properties.then.items.properties.x, { type: "number" });
});

test("the stand-in implements the driver interface and records input without touching the desktop", async () => {
  const driver = standInDriver({ kind: "stand-in", apps: { notes: "Notes" } });
  assert.deepEqual(missingMembers(driver), []);
  await driver.click(1, 2, "left", 1, []);
  assert.equal(await driver.openApp("Notes"), "Notes");
  await assert.rejects(driver.openApp("Nope"), DriverError);
  await driver.sleep(500);
  assert.deepEqual(driver.command({}).calls.map((call) => call.op), ["click", "open_app", "open_app"]);
  assert.equal(driver.command({ advance: 1000 }).now, driver.now());
  assert.deepEqual(await driver.cursor(), [1, 2]);
});

test("the Cua Driver's refusals become driver errors, and missing permissions a sentence", () => {
  assert.deepEqual(resultOf({ rawJson: '{"structuredContent":{"x":1}}' }), { structuredContent: { x: 1 } });
  assert.throws(() => resultOf({ rawJson: '{"isError":true,"content":[{"type":"text","text":"no window"}]}' }), { message: "no window" });
  assert.equal(
    permissionText(["Accessibility", "Screen Recording"], "/bin/node"),
    "macOS's Accessibility and Screen Recording permissions for /bin/node, which runs the engine; ask the user to allow it in System Settings > Privacy & Security, then open the harness again",
  );
});
