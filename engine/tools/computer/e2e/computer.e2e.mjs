// The computer tool's classes through the public API, on the scripted model and the stand-in desktop (stand-in.mjs):
// a 1280x800 screen sent as a 1008x616 picture, Notes in front and always allowed, so only a session's first call
// asks. Nothing here touches this machine's desktop; the real driver's classes are tested by hand
// (engine/docs/manual-tests.md).
import assert from "node:assert/strict";
import { call, covers, say, test } from "../../../testing/index.mjs";
import { approvals, computerHarness, inputs, results } from "./stand-in-family.mjs";

const look = call("computer", { action: "screenshot" });
const allowNotes = { computerAllowedApps: ["Notes"] };

test("actions in then run one after another, and the result lists them", async (t) => {
  covers(t, "tool.computer:chain");
  const h = await computerHarness(t, {
    policy: allowNotes,
    script: [look, call("computer", { action: "click", x: 100, y: 50, then: [{ action: "type", text: "milk" }, { action: "key", keys: "enter" }] }), say("Done.")],
  });
  await h.send("Add milk.");
  assert.match(results(h)[1].text, /^Done: Click at \(100, 50\); Type "milk"; Press enter\.\n/);
  assert.deepEqual(await inputs(h), [
    { op: "click", x: (100 * 1280) / 1008, y: (50 * 800) / 616, button: "left", count: 1, mods: [] },
    { op: "type", text: "milk" },
    { op: "key", mods: [], key: "enter" },
  ]);
});

test("zoom sends an enlarged part of the screen, for reading only", async (t) => {
  covers(t, "tool.computer:zoom");
  const h = await computerHarness(t, { script: [look, call("computer", { action: "zoom", region: [0, 0, 200, 100] }), say("Done.")] });
  await h.send("Read the corner.");
  const [, zoomed] = results(h);
  assert.match(zoomed.text, /^Done: Zoom in on the screen\.\nEnlarged view attached\. It is only for reading: x and y still refer to the full screenshot\./);
  assert.deepEqual([zoomed.attachment.width, zoomed.attachment.height], [400, 204]);
});

test("typing and key chords reach the window in front", async (t) => {
  covers(t, "tool.computer:keyboard");
  const h = await computerHarness(t, {
    policy: allowNotes,
    script: [look, call("computer", { action: "type", text: "Dear Ann,\nhi" }), call("computer", { action: "key", keys: "cmd+a cmd+c", repeat: 2 }), say("Done.")],
  });
  await h.send("Write and copy.");
  assert.deepEqual(await inputs(h), [
    { op: "type", text: "Dear Ann,\nhi" },
    { op: "key", mods: ["cmd"], key: "a" },
    { op: "key", mods: ["cmd"], key: "c" },
    { op: "key", mods: ["cmd"], key: "a" },
    { op: "key", mods: ["cmd"], key: "c" },
  ]);
});

test("drag, scroll, move, double and right clicks reach the desktop", async (t) => {
  covers(t, "tool.computer:pointer");
  const h = await computerHarness(t, {
    policy: allowNotes,
    script: [
      look,
      call("computer", { action: "double_click", x: 504, y: 308, then: [{ action: "right_click", x: 504, y: 308 }, { action: "move", x: 0, y: 308 }, { action: "scroll", x: 504, y: 308, direction: "down", amount: 5 }, { action: "drag", x: 100, y: 100, to_x: 200, to_y: 100 }] }),
      say("Done."),
    ],
  });
  await h.send("Use the mouse.");
  const done = await inputs(h);
  assert.deepEqual(done.map((entry) => entry.op), ["click", "click", "move", "move", "scroll", "drag"]);
  assert.equal(done[0].count, 2);
  assert.equal(done[1].button, "right");
  assert.deepEqual(done[4], { op: "scroll", dx: 0, dy: 5, at: [640, 400] });
  assert.equal(done[5].points.length, 13);
  assert.match(results(h)[1].text, /^Done: Double-click at \(504, 308\); Right-click at \(504, 308\); Move the pointer to \(0, 308\); Scroll down 5; Drag from \(100, 100\) to \(200, 100\)\./);
});

test("open_app opens an app by name and checks the one that came forward", async (t) => {
  covers(t, "tool.computer:open-app");
  const h = await computerHarness(t, { standIn: { apps: { Notes: "Notes", "text edit": "TextEdit" } }, script: [call("computer", { action: "open_app", name: "Text Edit" }), say("Done.")] });
  await h.send("Open TextEdit.");
  assert.match(approvals(h)[0].reason, /Apps used for the first time here: TextEdit\./);
  assert.match(results(h)[0].text, /^Done: Open TextEdit\.\nScreenshot attached: 1008x616 pixels\. x and y are pixels in it\.\nIn front: <untrusted_screen_text>TextEdit<\/untrusted_screen_text>$/);
  assert.deepEqual(await inputs(h), [{ op: "open_app", name: "Text Edit" }]);
});

test("arguments in Anthropic's and other models' dialects run as Studio's", async (t) => {
  covers(t, "tool.computer:dialect");
  const h = await computerHarness(t, {
    policy: allowNotes,
    script: [
      call("computer", { action: "screenshot" }),
      call("computer", { action: "left_click", coordinate: [100, 50] }),
      call("computer", { action: "key", text: "Return" }),
      call("computer", { action: "scroll", coordinate: [100, 50], scroll_direction: "up", scroll_amount: 2 }),
      say("Done."),
    ],
  });
  await h.send("Click and press return.");
  assert.deepEqual((await inputs(h)).map((entry) => entry.op === "key" ? entry.key : entry.op), ["click", "enter", "move", "scroll"]);
});

test("arguments that cannot be used come back as an error the model can correct", async (t) => {
  covers(t, "tool.computer:invalid-arguments");
  const h = await computerHarness(t, { script: [call("computer", { action: "fly" }), call("computer", { action: "click" }), say("Done.")] });
  await h.send("Fly.");
  assert.deepEqual(results(h).map(({ text, error }) => ({ text, error })), [
    { text: "Error: 'fly' is not an action. Use one of: screenshot, zoom, click, double_click, right_click, move, drag, scroll, type, key, wait, open_app.", error: true },
    { text: "Error: click needs x and y, taken from the latest screenshot.", error: true },
  ]);
});

test("an app that does not open is reported as a sentence", async (t) => {
  covers(t, "tool.computer:failure");
  const h = await computerHarness(t, { script: [call("computer", { action: "open_app", name: "Nowhere" }), say("Done.")] });
  await h.send("Open Nowhere.");
  assert.match(results(h)[0].text, /^Error: Open Nowhere was not done: no application named Nowhere was found on this Mac\./);
});

test("a call past the limits of actions or text does nothing", async (t) => {
  covers(t, "tool.computer:limits");
  const h = await computerHarness(t, {
    script: [call("computer", { action: "type", text: "x".repeat(4001) }), call("computer", { action: "wait", then: Array.from({ length: 8 }, () => ({ action: "wait" })) }), say("Done.")],
  });
  await h.send("Type a lot.");
  assert.deepEqual(results(h).map((result) => result.text), ["Error: text is longer than 4000 characters.", "Error: at most 8 actions in one call."]);
  assert.deepEqual(await inputs(h), []);
});
