import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import office, { GROUP_ID, officeRows, OUTPUT_RETENTION_MS, PLUGIN } from "./family.mjs";
import { OFFICE_TOOLS, ownName } from "./plugin.mjs";

test("the office family is a sound declaration of tool-office's three tools", () => {
  assert.deepEqual(problemsOfFamily(office), []);
  assert.deepEqual(office.tools.map((tool) => tool.id), OFFICE_TOOLS);
});

test("the office tools run on an isolated office kit of their own, writing to the node's folder", () => {
  const [group] = officeRows({ tools: ["office_convert"], outputs: "/home/node/office/lead", vendor: "/opt/dsh" });
  assert.equal(group.id, GROUP_ID);
  assert.deepEqual(group.isolate, { officeKit: true });
  assert.deepEqual(group.config, [
    { id: "lw-office-kit", name: "@deepseek-ai/dsh-office-kit", config: { outputDirectory: "/home/node/office/lead", outputRetentionMs: OUTPUT_RETENTION_MS } },
    { id: "lw-tool-office", name: "@deepseek-ai/dsh-tool-office" },
    { id: "littlewhale-office-tools", name: PLUGIN, config: { tools: ["office_convert"], scopeModule: "file:///opt/dsh/packages/core/scope/lib/index.js" } },
  ]);
});

test("the model sees each office tool under its library id, run by the family's own registration of it", () => {
  assert.equal(ownName("office_render"), "lw_office_render");
  const out = office.compile({ agent: { id: "lead" }, tools: ["office_render", "office_recalculate"], paths: { node: "/n" } });
  assert.deepEqual(out.surface, { office_render: { from: "lw_office_render" }, office_recalculate: { from: "lw_office_recalculate" } });
  assert.equal(out.preset[0].config[0].config.outputDirectory, "/n/office/lead");
});
