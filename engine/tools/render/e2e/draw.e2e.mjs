// The render family's tools the client draws, through the public API on the scripted model: `chart` and
// `render_html` check what the model gave, ask the client to draw it with a `show` event, and are offered only to a
// node whose client says it draws charts or pages.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames } from "../../../testing/index.mjs";

const SPEC = '{"type":"bar","data":{"labels":["Q1","Q2"],"datasets":[{"label":"Sales","data":[3,5]}]}}';
const SHOWS = { shows: ["chart", "html"] };

/** The results of the session's tool calls. */
const results = (h) => h.sessionEvents().filter((event) => event.type === "tool/result").map((event) => ({ text: event.data.message.content.map((part) => part.text).join(""), error: Boolean(event.data.message.isError) }));

test("chart asks the client to draw the Chart.js configuration and returns it to the model", async (t) => {
  covers(t, "tool.chart:valid");
  const h = await harness(t, { agents: [{ tools: ["chart"] }], client: SHOWS, script: [call("chart", { title: "Sales", description: "By quarter", spec: SPEC }), say("There.")] });
  await h.send("Chart the sales.");
  const [result] = results(h);
  assert.equal(result.error, false);
  assert.deepEqual(JSON.parse(result.text), JSON.parse(SPEC));
  const [show] = h.eventsOf("show");
  assert.equal(show.what, "chart");
  assert.equal(show.session, h.node.session);
  assert.equal(typeof show.call, "string");
  assert.equal(show.library, "chart.js@4");
  assert.equal(show.title, "Sales");
  assert.equal(show.description, "By quarter");
  assert.deepEqual(show.spec, JSON.parse(SPEC));
});

test("an area chart is drawn as a filled line", async (t) => {
  covers(t, "tool.chart:area");
  const h = await harness(t, { agents: [{ tools: ["chart"] }], client: SHOWS, script: [call("chart", { title: "Trend", spec: '{"type":"area","data":{"labels":["a","b"],"datasets":[{"data":[1,2]}]}}' }), say("There.")] });
  await h.send("Chart the trend.");
  const [show] = h.eventsOf("show");
  assert.equal(show.spec.type, "line");
  assert.deepEqual(show.spec.data.datasets, [{ fill: true, data: [1, 2] }]);
  assert.equal(show.description, null);
});

test("a chart spec that is not a Chart.js configuration comes back with Kilo Code's advice, and nothing is drawn", async (t) => {
  covers(t, "tool.chart:invalid-arguments");
  const h = await harness(t, { agents: [{ tools: ["chart"] }], client: SHOWS, script: [call("chart", { title: "Flow", spec: "graph TD; A-->B" }), call("chart", { title: "Flow", spec: '{"type":"bar"}' }), say("I will use mermaid.")] });
  await h.send("Draw the flow.");
  const out = results(h);
  assert.deepEqual(out.map((result) => result.error), [true, true]);
  assert.match(out[0].text, /Invalid chart spec: could not parse JSON\. If you are trying to render a diagram or mermaid chart, do NOT use the chart tool/);
  assert.match(out[1].text, /Invalid chart spec: must be a Chart\.js v4 config with "type" and "data" fields\./);
  assert.deepEqual(h.eventsOf("show"), []);
});

test("without a client that draws them, chart and render_html are not offered, and notes say why", async (t) => {
  covers(t, "tool.chart:unavailable", "tool.render_html:unavailable");
  const h = await harness(t, { agents: [{ tools: ["chart", "render_html", "present"] }], client: { shows: ["file"] }, script: [say("Hello.")] });
  await h.send("Hi.");
  assert.deepEqual(toolNames(h.requests()[0]), ["present"]);
  const notices = JSON.stringify(h.eventsOf("notice"));
  assert.match(notices, /The tool chart is not offered to Lead: it needs a client that shows charts \(client\.shows \\"chart\\"\), and this node's client does not\./);
  assert.match(notices, /The tool render_html is not offered to Lead: it needs a client that shows HTML pages \(client\.shows \\"html\\"\)/);
});

test("render_html asks the client to draw the page sandboxed and returns Unsloth Studio's result", async (t) => {
  covers(t, "tool.render_html:valid");
  const page = "<!doctype html><html><body><h1>Clock</h1><script>document.body.append(new Date().toISOString())</script></body></html>";
  const h = await harness(t, { agents: [{ tools: ["render_html"] }], client: SHOWS, script: [call("render_html", { code: page, title: "Clock" }), say("There.")] });
  await h.send("Show a clock.");
  const [result] = results(h);
  assert.equal(result.text, "Rendered HTML canvas: Clock. Do not call render_html again in this response unless the user asks for changes. For a later user request for a new canvas, call render_html once.");
  const [show] = h.eventsOf("show");
  assert.equal(show.what, "html");
  assert.equal(show.session, h.node.session);
  assert.equal(show.title, "Clock");
  assert.equal(show.html, page);
  assert.equal(show.sandbox, "allow-scripts");
  assert.equal(show.network, false);
});

test("a page that reaches the network is marked so for the client", async (t) => {
  covers(t, "tool.render_html:network");
  const page = '<script src="https://cdn.example.com/lib.js"></script><script>fetch("/data")</script>';
  const h = await harness(t, { agents: [{ tools: ["render_html"] }], client: SHOWS, script: [call("render_html", { code: page }), say("There.")] });
  await h.send("Show the data.");
  const [show] = h.eventsOf("show");
  assert.equal(show.network, true);
  assert.equal(show.title, null);
  assert.match(results(h)[0].text, /^Rendered HTML canvas\. Do not call/);
});

test("render_html with empty code comes back as Unsloth Studio's error, and nothing is drawn", async (t) => {
  covers(t, "tool.render_html:invalid-arguments");
  const h = await harness(t, { agents: [{ tools: ["render_html"] }], client: SHOWS, script: [call("render_html", { code: "   " }), say("Sorry.")] });
  await h.send("Show a page.");
  assert.deepEqual(results(h), [{ text: "Error: render_html requires a non-empty code string.", error: true }]);
  assert.deepEqual(h.eventsOf("show"), []);
});
