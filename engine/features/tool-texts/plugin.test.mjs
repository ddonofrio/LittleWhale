import assert from "node:assert/strict";
import { test } from "node:test";
import { apply } from "./plugin.mjs";

/** A stand-in root context: handlers by event, one session's agent, a preset registry that can change, and the fields set. */
function standIn() {
  const handlers = {};
  const fields = [];
  const agent = { ctx: {}, session: { id: "s1" } };
  const ctx = {
    preset: "lw-lead",
    on: (event, handler) => { handlers[event] = handler; },
    agents: { get: (id) => (id === "s1" ? agent : undefined) },
    agentPresets: { composedPreset: () => ctx.preset },
    littlewhale: { request: (id, value) => fields.push([id, value]) },
  };
  const request = () => handlers["llm/stream"]({ sessionId: "s1" }, () => {});
  return { ctx, handlers, fields, agent, request };
}

test("a request of an agent with texts of its own is marked with its preset; one without is not", () => {
  const { ctx, fields, request } = standIn();
  apply(ctx, { presets: ["lw-lead"] });
  request();
  assert.deepEqual(fields, [["s1", { toolTexts: "lw-lead" }]]);
  const fresh = standIn();
  fresh.ctx.preset = "lw-other";
  apply(fresh.ctx, { presets: ["lw-lead"] });
  fresh.request();
  assert.deepEqual(fresh.fields, []);
});

test("an agent's preset is read again once the runtime disposes of the agent", () => {
  const { ctx, handlers, fields, agent, request } = standIn();
  apply(ctx, { presets: ["lw-lead", "lw-other"] });
  request();
  handlers["agent/disposed"]({ agent });
  ctx.preset = "lw-other";
  request();
  assert.deepEqual(fields, [["s1", { toolTexts: "lw-lead" }], ["s1", { toolTexts: "lw-other" }]]);
});
