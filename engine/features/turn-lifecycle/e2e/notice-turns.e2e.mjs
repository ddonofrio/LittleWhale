// Sends that race a turn no send started: a background job settles while the lead is idle, its notice opens a turn,
// and the client sends a message the moment that turn starts, or the moment it ends. Under each `incomingMessages`
// value, with a notice turn that calls the model (a job that finished) and one that ends at once (a job a stop
// killed, whose notice turn-lifecycle holds), the send resolves. One send per test: a later send would wake the
// lead and carry an earlier one left behind.
import assert from "node:assert/strict";
import { call, covers, harness, hang, lastUserText, say, test } from "../../../testing/index.mjs";

const POSIX = { skip: process.platform === "win32" };
/** Holds the first step of a turn that claimed nothing until a send reaches the lead: see hold-empty-turn.mjs. */
const holdEmptyTurn = {
  id: "hold-empty-turn-fixture",
  title: "Hold an empty turn",
  summary: "Holds a turn that claimed no message until the user's next message arrives.",
  options: [],
  behaviors: [],
  compile: () => ({ root: [{ id: "littlewhale-hold-empty-turn", name: new URL("./hold-empty-turn.mjs", import.meta.url).href, config: {} }] }),
};
const FEATURES = ["turn-lifecycle", holdEmptyTurn];
const SETTLED = ["completed", "superseded"];

/** A model step that answers whatever the last user text was, so that the order of turns does not matter. */
const echo = (request) => say(`Answer to: ${lastUserText(request)}`);

/**
 * Start a background job, let it settle while the lead is idle (it finishes, or a stop kills it), and send a message
 * as the notice's turn starts or as it ends. Resolves with the answer.
 */
async function raceNoticeTurn(t, { incomingMessages, killed, when }) {
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["bash", "job_list"] }],
    options: { "turn-lifecycle": { incomingMessages, cancelStopsJobs: true } },
    script: [call("bash", { description: "Sleep", command: killed ? "sleep 30" : "sleep 0.3", run_in_background: true }), killed ? hang() : say("Started."), echo],
    onExhausted: "repeat-last",
  });
  // Listening from the start: the notice's turn may start before a poll for the job's settlement would return.
  const sends = [];
  let settled = false;
  let noticeTurn = null;
  const raced = new Promise((resolve) => {
    const off = h.node.on("session", ({ session, event }) => {
      if (session !== h.node.session) return;
      if (event.type === "job/settled") settled = true;
      else if (event.type === "turn/start" && settled && noticeTurn === null) {
        noticeTurn = event.data.turn;
        if (when === "start") sends.push(h.node.send({ text: "Sent as the notice's turn starts." }));
      } else if (event.type === "turn/end" && event.data.turn === noticeTurn) {
        if (when === "end") sends.push(h.node.send({ text: "Sent as the notice's turn ends." }));
        off();
        resolve();
      }
    });
  });
  const first = h.send("Start a job.");
  if (killed) {
    await h.requested(2);
    await h.node.stop("lead");
  }
  await first;
  await Promise.race([raced, new Promise((_, reject) => setTimeout(() => reject(new Error("The job's notice started no turn.")), 15_000))]);
  const answers = await Promise.race([
    Promise.all(sends),
    new Promise((_, reject) => setTimeout(() => reject(new Error("A send raced with the notice's turn was never answered.")), 15_000)),
  ]);
  return { h, answers };
}

for (const incomingMessages of ["next-step", "next-turn", "supersede"]) {
  for (const killed of [false, true]) {
    for (const when of ["start", "end"]) {
    test(`${incomingMessages}: a send as the turn a ${killed ? "killed" : "finished"} job's notice starts ${when === "start" ? "begins" : "ends"} is answered`, POSIX, async (t) => {
      covers(t, `turn-lifecycle.incomingMessages:${incomingMessages}`, "turn-lifecycle#answer-per-turn");
      const { h, answers } = await raceNoticeTurn(t, { incomingMessages, killed, when });
      for (const answer of answers) {
        assert.equal(answer.error, false, answer.text);
        assert.ok(SETTLED.includes(answer.reason), answer.reason);
      }
      // The message reached the model, and the node is idle again.
      assert.equal(answers.length, 1);
      assert.match(JSON.stringify(h.requests().map((request) => request.body.messages)), /Sent as the notice's turn/);
      assert.equal(h.node.status, "idle");
    });
    }
  }
}
