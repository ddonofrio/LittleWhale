// The date line on a live small model: the clock says a day that is not today, and the model, asked to write
// today's date to a file, writes the day its system prompt states. Runs with LITTLEWHALE_E2E=live or all, and is
// skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import dateTime from "../feature.mjs";
import { testClock, withClock } from "./clock.mjs";

liveTest("a live small model writes the date its system prompt states", async (t, live) => {
  covers(t, "date-time#live-date");
  const clock = await testClock(t, "2031-03-17T10:00:00Z");
  const h = await liveHarness(
    t,
    {
      features: [withClock(dateTime, clock.path)],
      agents: [{ prompt: "You are a careful assistant. Use your tools to do what you are asked.", tools: ["write"] }],
      options: { "date-time": { datePlacement: "system-first-line", clockRefreshMinutes: 10, timeZone: "UTC" } },
    },
    live,
  );
  const answer = await h.send("Write today's date, as YYYY-MM-DD and nothing else, to the file date.txt.");
  assert.equal(answer.error, false, answer.text);
  assert.equal((await h.files())["date.txt"]?.trim(), "2031-03-17");
});
