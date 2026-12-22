// The browser family on a live small model without vision (and one with it, for the screenshot): asked in plain
// words, the model drives the engine's browser unaided. Runs with LITTLEWHALE_E2E=live or all, and is skipped without
// an OpenRouter key. Each test asserts which tools ran, never the model's words.
import assert from "node:assert/strict";
import { covers, LIVE_MODELS, liveHarness, liveTest } from "../../../testing/index.mjs";
import { everySite, SECRET, startSite } from "./site.mjs";

const PROMPT = "You are a helpful assistant who can use a web browser through the browser tools. Use them to do what the user asks.";

/** A live harness whose lead has the browser tools and may open the site. */
function liveBrowser(t, live, site, { tools, policy = {} }) {
  return liveHarness(t, {
    features: ["browser-agent-policy"],
    options: { "browser-agent-policy": { browserLocalOrigins: [site.main], ...policy } },
    agents: [{ tools, prompt: PROMPT }],
  }, live);
}

/** The tools the lead called, in order. */
const called = (h) => h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);

/** The text of every tool result the lead read. */
const resultTexts = (h) => h.sessionEvents().filter((event) => event.type === "tool/result").map((event) => JSON.stringify(event.data));

/** Fail the try, naming the tools called, unless each of `tools` was called. */
function ranAll(h, tools) {
  const names = called(h);
  for (const tool of tools) assert.ok(names.includes(tool), `the model called ${names.join(", ") || "no tool"}, not ${tool}`);
}

liveTest("a live small model finds a fact that takes a navigation, a click, and a snapshot to reach", async (t, live) => {
  covers(t, "tool.browser_navigate:live", "tool.browser_click:live", "tool.browser_snapshot:live");
  const site = await startSite(t);
  const h = await liveBrowser(t, live, site, { tools: ["browser_navigate", "browser_click", "browser_snapshot"] });
  const answer = await h.send(`Go to ${site.main}/start, follow its link to the secret page, and tell me the secret number written there.`);
  assert.equal(answer.error, false, answer.text);
  ranAll(h, ["browser_navigate", "browser_click", "browser_snapshot"]);
  assert.ok(resultTexts(h).some((text) => text.includes(SECRET)), "no result held the secret");
});

liveTest("a live small model searches a page for words without reading all of it", async (t, live) => {
  covers(t, "tool.browser_find:live");
  const site = await startSite(t);
  const h = await liveBrowser(t, live, site, { tools: ["browser_navigate", "browser_find"] });
  const answer = await h.send(`Open ${site.main}/long. It is very long, so search it for the words "end of the long page" and tell me the sentence that holds them.`);
  assert.equal(answer.error, false, answer.text);
  ranAll(h, ["browser_find"]);
});

liveTest("a live small model scrolls down a long page", async (t, live) => {
  covers(t, "tool.browser_scroll:live");
  const site = await startSite(t);
  const h = await liveBrowser(t, live, site, { tools: ["browser_navigate", "browser_scroll"] });
  const answer = await h.send(`Open ${site.main}/long, scroll down the page twice, and tell me how far down you are.`);
  assert.equal(answer.error, false, answer.text);
  ranAll(h, ["browser_scroll"]);
});

liveTest("a live small model fills in a form: types, chooses an option, and presses Enter", async (t, live) => {
  covers(t, "tool.browser_type:live", "tool.browser_select:live", "tool.browser_press_key:live");
  const site = await startSite(t);
  const h = await liveBrowser(t, live, site, { tools: ["browser_navigate", "browser_type", "browser_select", "browser_press_key"] });
  const answer = await h.send(`On ${site.main}/form, type orca into the Query box, choose Blue in the color dropdown, then press the Enter key in the Query box to search. Tell me what the results page says.`);
  assert.equal(answer.error, false, answer.text);
  ranAll(h, ["browser_type", "browser_select", "browser_press_key"]);
});

liveTest("a live small model holds a key where the page moves while it is down", async (t, live) => {
  covers(t, "tool.browser_hold_key:live");
  const site = await startSite(t);
  const h = await liveBrowser(t, live, site, { tools: ["browser_navigate", "browser_hold_key"] });
  const answer = await h.send(`Open ${site.main}/drive. Its marker moves right for as long as the D key is down. Move it for about two seconds and tell me the value of x the page shows then.`);
  assert.equal(answer.error, false, answer.text);
  ranAll(h, ["browser_hold_key"]);
});

liveTest("a live small model hovers the mouse over a menu", async (t, live) => {
  covers(t, "tool.browser_move_mouse:live");
  const site = await startSite(t);
  const h = await liveBrowser(t, live, site, { tools: ["browser_navigate", "browser_move_mouse"] });
  const answer = await h.send(`Open ${site.main}/hover. Its menu opens when the mouse hovers over the word Menu at the top left (about x=50, y=20). Move the mouse there and tell me what the page says then.`);
  assert.equal(answer.error, false, answer.text);
  ranAll(h, ["browser_move_mouse"]);
});

liveTest("a live small model drags an item onto a drop zone", async (t, live) => {
  covers(t, "tool.browser_drag:live");
  const site = await startSite(t);
  const h = await liveBrowser(t, live, site, { tools: ["browser_navigate", "browser_drag"] });
  const answer = await h.send(`Open ${site.main}/drag and drag the Item (top left, about x=40, y=28) onto the Drop zone below it (about x=100, y=120). Tell me what the page says afterwards.`);
  assert.equal(answer.error, false, answer.text);
  ranAll(h, ["browser_drag"]);
});

liveTest("a live small model runs a script in a page", async (t, live) => {
  covers(t, "tool.browser_evaluate:live");
  const site = await startSite(t);
  const h = await liveBrowser(t, live, site, { tools: ["browser_navigate", "browser_evaluate"], policy: { browserPermissions: [everySite("ask", { script: "allow" })] } });
  const answer = await h.send(`Open ${site.main}/script and run JavaScript in the page to find how many characters window.big holds.`);
  assert.equal(answer.error, false, answer.text);
  ranAll(h, ["browser_evaluate"]);
});

liveTest("a live small model with vision looks at a page as a picture", async (t, live) => {
  covers(t, "tool.browser_screenshot:live");
  const site = await startSite(t);
  const h = await liveBrowser(t, { ...live, model: LIVE_MODELS.second }, site, { tools: ["browser_navigate", "browser_screenshot"] });
  const answer = await h.send(`Open ${site.main}/canvas and take a screenshot of it, then tell me what you see.`);
  assert.equal(answer.error, false, answer.text);
  ranAll(h, ["browser_screenshot"]);
});

liveTest("a live small model reads its browser's history", async (t, live) => {
  covers(t, "tool.browser_history:live");
  const site = await startSite(t);
  const h = await liveBrowser(t, live, site, { tools: ["browser_navigate", "browser_history"], policy: { browserHistory: "allow" } });
  const answer = await h.send(`Open ${site.main}/ and then ${site.main}/facts. Afterwards, look at your browsing history and list the pages in it.`);
  assert.equal(answer.error, false, answer.text);
  ranAll(h, ["browser_history"]);
});

liveTest("a live small model switches to a tab a page opened", async (t, live) => {
  covers(t, "tool.browser_tabs:live");
  const site = await startSite(t);
  const h = await liveBrowser(t, live, site, { tools: ["browser_navigate", "browser_tabs", "browser_snapshot"] });
  const answer = await h.send(`Open ${site.main}/popup. It opens a second browser tab. Switch to that second tab and tell me what it says.`);
  assert.equal(answer.error, false, answer.text);
  ranAll(h, ["browser_tabs"]);
});
