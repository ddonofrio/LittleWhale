// The computer tool on a live small model that sees images (LIVE_MODELS.second), over the stand-in desktop, so the
// model's clicks land on no real screen: asked in plain words, it looks at the screen and clicks what it was asked
// to. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key. It asserts what the tool did,
// never the model's words.
import assert from "node:assert/strict";
import { covers, LIVE_MODELS, liveHarness, liveTest } from "../../../testing/index.mjs";
import { NOTES, standIn, standInFamily } from "./stand-in-family.mjs";

const PROMPT = "You are a helpful assistant who can see and use the user's computer through the computer tool. Use it to do what the user asks.";

/** A white screen with a large red button in its middle, inside Notes. */
const BUTTON = { screen: { fill: "#ffffff", rects: [{ x: 540, y: 340, width: 200, height: 120, fill: "#e02020" }] }, front: NOTES, windows: [{ id: 1, ...NOTES }], cursor: [100, 700] };

liveTest("a live small model looks at the screen and clicks the red button", async (t, live) => {
  covers(t, "tool.computer:live");
  const h = await liveHarness(t, {
    features: ["computer-use-policy"],
    families: [standInFamily({ scenes: [BUTTON] })],
    options: { "computer-use-policy": { computerUse: true, computerAllowedApps: ["Notes"] } },
    agents: [{ tools: ["computer"], input: ["text", "image"], prompt: PROMPT }],
    client: { approvals: true },
    answer: () => ({ choice: "once" }),
  }, { ...live, model: LIVE_MODELS.second });
  const answer = await h.send("Take a screenshot of my screen, then click the red button in the middle of it.");
  assert.equal(answer.error, false, answer.text);
  const clicks = (await standIn(h)).calls.filter((entry) => entry.op === "click");
  assert.ok(clicks.length > 0, "the model clicked nothing");
  const hit = clicks.some((click) => click.x >= 540 && click.x < 740 && click.y >= 340 && click.y < 460);
  assert.ok(hit, `no click landed on the button: ${JSON.stringify(clicks)}`);
});
