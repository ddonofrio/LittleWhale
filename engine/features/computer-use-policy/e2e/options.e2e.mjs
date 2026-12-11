// Each class of the computer-use policy's options, on the scripted model and the stand-in desktop (a 1280x800 screen
// sent as a 1008x616 picture, Notes in front); nothing touches this machine's desktop.
import assert from "node:assert/strict";
import { call, covers, say, test } from "../../../testing/index.mjs";
import { approvals, computerHarness, inputs, NOTES, results, SCENE, standIn } from "../../../tools/computer/e2e/stand-in-family.mjs";

const look = call("computer", { action: "screenshot" });
const MAPS = { id: 2, app: "Maps", appId: "com.apple.Maps", title: "Map", bounds: [640, 0, 640, 800] };
const TWO_APPS = { ...SCENE, windows: [MAPS, { id: 1, ...NOTES, bounds: [0, 0, 640, 800] }] };

/** The tools the lead's first request offered, by name. */
const offered = (h, agent) => (h.requests(agent)[0]?.body.tools ?? []).map((tool) => tool.function.name);

test("with computerUse on the lead is offered computer, and with it off it is not, and a note says why", async (t) => {
  covers(t, "computer-use-policy.computerUse:on", "computer-use-policy.computerUse:off");
  const on = await computerHarness(t, { script: [say("Hi.")] });
  await on.send("Hello.");
  assert.deepEqual(offered(on), ["computer"]);
  const off = await computerHarness(t, { policy: { computerUse: false }, script: [say("Hi.")] });
  await off.send("Hello.");
  assert.deepEqual(offered(off), []);
  assert.ok(off.node.notes.includes("The tool computer is not offered to Lead: the harness does not let it use the computer (computerUse is off)."));
});

test("computerUse differs per agent", async (t) => {
  covers(t, "computer-use-policy.computerUse:per-agent");
  const h = await computerHarness(t, {
    agents: [{ tools: ["computer"], input: ["text", "image"] }, { id: "helper", tools: ["computer"], input: ["text", "image"] }],
    agentOptions: { helper: { "computer-use-policy": { computerUse: false } } },
    script: { lead: [say("Hi.")], helper: [] },
  });
  await h.send("Hello.");
  assert.deepEqual(offered(h), ["computer"]);
  assert.ok(h.node.notes.includes("The tool computer is not offered to Helper: the harness does not let it use the computer (computerUse is off)."));
});

test("auto coordinates follow the model's name: a Qwen3-VL model answers on the grid", async (t) => {
  covers(t, "computer-use-policy.computerCoordinates:auto");
  const h = await computerHarness(t, {
    agents: [{ id: "qwen3-vl", tools: ["computer"], input: ["text", "image"] }],
    script: [look, call("computer", { action: "click", x: 500, y: 500 }), say("Done.")],
    policy: { computerAllowedApps: ["Notes"] },
  });
  await h.send("Click the middle.");
  assert.match(h.requests()[0].body.tools[0].function.description, /x and y run from 0 to 1000 across the latest screenshot/);
  assert.match(results(h)[0].text, /Screenshot attached\. x and y run from 0 to 1000 across it, from its top-left corner\./);
  const [click] = (await inputs(h)).filter((entry) => entry.op === "click");
  assert.deepEqual([Math.round(click.x), Math.round(click.y)], [640, 400]);
});

test("grid coordinates: x=500, y=500 clicks the middle of the screen", async (t) => {
  covers(t, "computer-use-policy.computerCoordinates:grid");
  const h = await computerHarness(t, { policy: { computerCoordinates: "grid", computerAllowedApps: ["Notes"] }, script: [look, call("computer", { action: "click", x: 500, y: 500 }), say("Done.")] });
  await h.send("Click the middle.");
  const [click] = (await inputs(h)).filter((entry) => entry.op === "click");
  assert.deepEqual([Math.round(click.x), Math.round(click.y)], [640, 400]);
});

test("pixel coordinates: a point outside the picture fails with the picture's size", async (t) => {
  covers(t, "computer-use-policy.computerCoordinates:pixels");
  const h = await computerHarness(t, {
    agents: [{ id: "qwen3-vl", tools: ["computer"], input: ["text", "image"] }],
    policy: { computerCoordinates: "pixels", computerAllowedApps: ["Notes"] },
    script: [look, call("computer", { action: "click", x: 1100, y: 10 }), say("Done.")],
  });
  await h.send("Click.");
  assert.match(h.requests()[0].body.tools[0].function.description, /x and y are pixels in the latest screenshot/);
  assert.match(results(h)[1].text, /^Error: Click at \(1100, 10\) was not done: \(1100, 10\) is outside the screenshot, which is 1008x616 pixels\./);
});

test("with no app always allowed, a click in Notes asks after the go-ahead", async (t) => {
  covers(t, "computer-use-policy.computerAllowedApps:empty");
  const h = await computerHarness(t, { script: [look, call("computer", { action: "click", x: 100, y: 100 }), say("Done.")] });
  await h.send("Click.");
  assert.equal(approvals(h).length, 2);
});

test("an app always allowed does not ask", async (t) => {
  covers(t, "computer-use-policy.computerAllowedApps:one");
  const h = await computerHarness(t, { policy: { computerAllowedApps: ["Notes"] }, script: [look, call("computer", { action: "click", x: 100, y: 100 }), say("Done.")] });
  await h.send("Click.");
  assert.equal(approvals(h).length, 1);
});

test("several apps always allowed: clicks in each do not ask", async (t) => {
  covers(t, "computer-use-policy.computerAllowedApps:many");
  const h = await computerHarness(t, {
    standIn: { scenes: [TWO_APPS] },
    policy: { computerAllowedApps: ["Notes", "Maps"] },
    script: [look, call("computer", { action: "click", x: 100, y: 100, then: [{ action: "click", x: 900, y: 100 }] }), say("Done.")],
  });
  await h.send("Click both.");
  assert.equal(approvals(h).length, 1);
  assert.equal((await inputs(h)).filter((entry) => entry.op === "click").length, 2);
});

test("with no app blocked, a click in Notes is done", async (t) => {
  covers(t, "computer-use-policy.computerBlockedApps:empty");
  const h = await computerHarness(t, { script: [look, call("computer", { action: "click", x: 100, y: 100 }), say("Done.")] });
  await h.send("Click.");
  assert.match(results(h)[1].text, /^Done: Click at \(100, 100\)\./);
});

test("a blocked app is never clicked", async (t) => {
  covers(t, "computer-use-policy.computerBlockedApps:one");
  const h = await computerHarness(t, { policy: { computerBlockedApps: ["Notes"] }, script: [look, call("computer", { action: "click", x: 100, y: 100 }), say("Done.")] });
  await h.send("Click.");
  assert.match(results(h)[1].text, /was not done: Notes is blocked in LittleWhale's settings, so nothing is done in it\. Do not try again; tell the user\./);
  assert.deepEqual(await inputs(h), []);
});

test("several blocked apps: each is refused, by whole words", async (t) => {
  covers(t, "computer-use-policy.computerBlockedApps:many");
  const h = await computerHarness(t, {
    standIn: { scenes: [TWO_APPS] },
    policy: { computerBlockedApps: ["Mail", "maps"] },
    script: [look, call("computer", { action: "click", x: 900, y: 100 }), say("Done.")],
  });
  await h.send("Click the map.");
  assert.match(results(h)[1].text, /Maps is blocked in LittleWhale's settings/);
  assert.deepEqual(await inputs(h), []);
});

test("the shortest idle time: a go-ahead lapses after one minute", async (t) => {
  covers(t, "computer-use-policy.computerGrantIdleMinutes:min");
  let h;
  h = await computerHarness(t, {
    policy: { computerGrantIdleMinutes: 1 },
    script: [look, call("computer", { action: "screenshot" }, { until: () => standIn(h, { advance: 60_001 }) }), say("Done.")],
  });
  await h.send("Look twice.");
  assert.equal(approvals(h).length, 2);
});

test("the longest idle time is accepted and a go-ahead lasts a day", async (t) => {
  covers(t, "computer-use-policy.computerGrantIdleMinutes:max");
  let h;
  h = await computerHarness(t, {
    policy: { computerGrantIdleMinutes: 1440 },
    script: [look, call("computer", { action: "screenshot" }, { until: () => standIn(h, { advance: 1439 * 60_000 }) }), say("Done.")],
  });
  await h.send("Look twice.");
  assert.equal(approvals(h).length, 1);
  assert.equal(results(h).length, 2);
});
