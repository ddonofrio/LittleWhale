// The provider-connections feature through the public API, on the scripted model: the output cap's name refitted
// after a rejection, and a metadata-service address refused.
import assert from "node:assert/strict";
import { covers, fail, harness, say, test } from "../../../testing/index.mjs";

const REJECTION = "Unrecognized request argument supplied: max_completion_tokens";

test("a 400 rejecting the output cap's name is retried once with the other name, and later requests use it", async (t) => {
  covers(t, "provider-connections#token-field-refit");
  const answer = (request) => ("max_completion_tokens" in request.body ? fail(400, { message: REJECTION }) : say("Done."));
  const h = await harness(t, { options: { "model-request-retry": { modelRetries: 0, retryBadRequest: false } }, script: [], routes: [{ match: () => true, respond: answer }] });
  assert.equal((await h.send("Hello.")).text, "Done.");
  assert.equal((await h.send("Again.")).text, "Done.");
  const sent = h.model.requests.map((request) => ("max_tokens" in request.body ? "max_tokens" : "max_completion_tokens" in request.body ? "max_completion_tokens" : "none"));
  assert.deepEqual(sent, ["max_completion_tokens", "max_tokens", "max_tokens"]);
  const records = h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/provider-connections");
  assert.deepEqual(records.map((event) => event.data.field), ["max_tokens"]);
});

test("a provider at a cloud metadata service's address is refused when the node opens", async (t) => {
  covers(t, "provider-connections#metadata-host-refused");
  await assert.rejects(harness(t, { script: [say("never")], providerURL: () => "http://169.254.169.254/v1" }), /cloud metadata service/);
});
