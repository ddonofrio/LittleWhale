// The computer-use policy under the permission modes that change it: `full` asks nothing (but a session the user
// stopped stays stopped), and `ask` asks about every call once, through the permission rules. Each test names the
// permission features it runs with. On the stand-in desktop; nothing touches this machine's.
import assert from "node:assert/strict";
import { call, covers, say, test } from "../../../testing/index.mjs";
import { approvals, computerHarness, inputs, results, standIn } from "../../../tools/computer/e2e/stand-in-family.mjs";

test("under the full permission mode calls run without asking, and a stop by the user still refuses them", async (t) => {
  covers(t, "computer-use-policy#full-mode");
  let h;
  h = await computerHarness(t, {
    features: ["permission-modes"],
    options: { "permission-modes": { permissionMode: "full" } },
    script: [
      call("computer", { action: "screenshot" }),
      call("computer", { action: "click", x: 200, y: 200 }, { until: () => standIn(h, { cursor: [1279, 799] }) }),
      call("computer", { action: "screenshot" }),
      say("Done."),
    ],
  });
  await h.send("Look, then click.");
  const [first, stopped, refused] = results(h);
  assert.equal(approvals(h).length, 0);
  assert.match(first.text, /^Done: Take a screenshot\./);
  assert.match(stopped.text, /the user moved the pointer into a corner of the screen/);
  assert.equal(refused.text, "Error: the user stopped computer use in this conversation, so nothing was done. Do not try again; tell the user they can allow it again by approving your next computer call, or by resuming computer use.");
  assert.deepEqual(await inputs(h), []);
});

test("under the ask permission mode every call is asked about once, by the permission rules", async (t) => {
  covers(t, "computer-use-policy#ask-mode");
  const h = await computerHarness(t, {
    features: ["permission-modes", "permission-rules"],
    options: { "permission-modes": { permissionMode: "ask" } },
    script: [call("computer", { action: "screenshot" }), call("computer", { action: "click", x: 100, y: 100 }), say("Done.")],
  });
  await h.send("Look, then click.");
  const asked = approvals(h);
  assert.equal(asked.length, 2);
  for (const request of asked) assert.doesNotMatch(request.reason ?? "", /^Use this computer/);
  assert.match(results(h)[1].text, /^Done: Click at \(100, 100\)\./);
  assert.equal((await inputs(h)).filter((entry) => entry.op === "click").length, 1);
});
