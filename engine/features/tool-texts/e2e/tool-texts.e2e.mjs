// The tool-texts feature through the public API, on the scripted model: an agent's requests offer a tool with its
// own text while another agent of the same harness reads the library's, a parameter's rule changes that
// parameter's text only, several rules apply together, and a tool the client declares takes its text too.
import assert from "node:assert/strict";
import { covers, harness, say, test } from "../../../testing/index.mjs";
import toolTexts from "../feature.mjs";

/** The declaration of the tool `name` in a recorded Chat Completions request. */
const offered = (request, name) => request.body.tools.find((tool) => tool.function.name === name).function;

/** A copy of a declaration with its description and one parameter's description set back, to compare the rest. */
const without = (declaration, parameter, original) => {
  const copy = structuredClone(declaration);
  copy.description = original.description;
  if (parameter) copy.parameters.properties[parameter].description = original.parameters.properties[parameter].description;
  return copy;
};

test("the agent's request offers the tool with its trained text; another agent's offers the library's", async (t) => {
  covers(t, "tool-texts#tool-description", "tool-texts.toolTexts:one", "tool-texts.toolTexts:empty", "tool-texts.toolTexts:per-agent");
  const features = [toolTexts, "agent-definition"];
  const h = await harness(t, {
    features,
    agents: [{ tools: ["read"] }, { id: "critic", tools: ["read"] }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }] },
    options: { "tool-texts": { toolTexts: [] }, "agent-definition": { startAgents: "all-marked" } },
    agentOptions: { lead: { "tool-texts": { toolTexts: [{ tool: "read", parameter: "", text: "Read one file of the folder." }] } } },
    script: { lead: [say("Lead done.")], critic: [say("Critic done.")] },
  });
  await h.send("Begin.");
  await h.requested(1, "critic");
  const lead = offered(h.requests("lead")[0], "read");
  const library = offered(h.requests("critic")[0], "read");
  assert.equal(lead.description, "Read one file of the folder.");
  assert.notEqual(library.description, lead.description);
  assert.ok(library.description.length > 0);
  assert.deepEqual(without(lead, "", library), library);
});

test("a parameter's rule changes that parameter's text only", async (t) => {
  covers(t, "tool-texts#parameter-description");
  const h = await harness(t, { features: [toolTexts], agents: [{ tools: ["read"] }], script: [say("Done.")] });
  await h.send("Begin.");
  const library = offered(h.requests()[0], "read");
  const trained = await harness(t, {
    features: [toolTexts],
    agents: [{ tools: ["read"] }],
    options: { "tool-texts": { toolTexts: [{ tool: "read", parameter: "file_path", text: "The file's path, relative to the folder." }] } },
    script: [say("Done.")],
  });
  await trained.send("Begin.");
  const read = offered(trained.requests()[0], "read");
  assert.equal(read.parameters.properties.file_path.description, "The file's path, relative to the folder.");
  assert.deepEqual(without(read, "file_path", library), library);
});

test("several rules apply together, each to its own text", async (t) => {
  covers(t, "tool-texts.toolTexts:many");
  const h = await harness(t, {
    features: [toolTexts],
    agents: [{ tools: ["read", "write"] }],
    options: { "tool-texts": { toolTexts: [
      { tool: "read", parameter: "", text: "Read a file." },
      { tool: "write", parameter: "", text: "Write a file." },
      { tool: "write", parameter: "content", text: "The whole new text." },
    ] } },
    script: [say("Done.")],
  });
  await h.send("Begin.");
  const [request] = h.requests();
  assert.equal(offered(request, "read").description, "Read a file.");
  assert.equal(offered(request, "write").description, "Write a file.");
  assert.equal(offered(request, "write").parameters.properties.content.description, "The whole new text.");
});

test("a client tool, as a board's are, takes its trained text", async (t) => {
  covers(t, "tool-texts#client-tool");
  const location = { name: "get_location", description: "Get the user's location.", parameters: { type: "object", properties: { precision: { type: "string", description: "city or street" } } } };
  const h = await harness(t, {
    features: ["client-tools", toolTexts],
    client: { tools: [location] },
    options: { "tool-texts": { toolTexts: [{ tool: "get_location", parameter: "", text: "Where the person is." }, { tool: "get_location", parameter: "precision", text: "How close: city or street." }] } },
    script: [say("Done.")],
  });
  await h.send("Where am I?");
  const tool = offered(h.requests()[0], "get_location");
  assert.equal(tool.description, "Where the person is.");
  assert.equal(tool.parameters.properties.precision.description, "How close: city or street.");
});
