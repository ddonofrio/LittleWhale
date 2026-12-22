// The project's own servers through the public API: a page served by a server the run's agents started with bash
// under the OS sandbox is the project's own page, for every agent of the run, and nothing else on this computer
// opens. The servers are Python's, from the system (`/usr/bin/python3`): a sandboxed command cannot read a program
// installed in the user's home. They need an OS sandbox backend, so elsewhere these tests are skipped and say so.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startWebServer } from "../../../../web/server.mjs";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { chromePrograms, firstPresent, programFile } from "../../../tools/browser/chrome.mjs";
import { closedPort, refIn, startSite } from "../../../tools/browser/e2e/site.mjs";
import { hostBackend } from "../../os-sandbox/plugin.mjs";

const skip = hostBackend() !== "macos-seatbelt" ? "no Seatbelt on this machine: the servers are told and tested under it" : firstPresent(chromePrograms(), (name) => programFile(name) !== null) ? false : "no Chrome or Chromium on this machine";

const FEATURES = ["agent-definition", "subagents", "agent-messaging", "os-sandbox", "process-environment", "network-egress", "browser-agent-policy", "approval-flow"];

/** A page whose button buys, whose canvas answers a click, and whose picture is drawn with WebGL. */
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Shop</title></head><body>
<canvas id="gl" width="200" height="100" style="position:fixed;left:0;top:0"></canvas>
<div style="margin-top:120px"><button id="buy">Buy now</button><p id="out">Nothing yet</p></div><script src="/shop.js"></script></body></html>`;
const SCRIPT = `const out = document.getElementById("out");
document.getElementById("buy").addEventListener("click", () => { out.textContent = "Bought"; });
const canvas = document.getElementById("gl");
canvas.addEventListener("click", () => { out.textContent = "Clicked the canvas"; });
const gl = canvas.getContext("webgl");
gl.clearColor(1, 0, 0, 1);
gl.clear(gl.COLOR_BUFFER_BIT);`;

/** A server that answers `/to?<address>` with a redirect there, and any other path as a file. */
const REDIRECTS = `import http.server, sys
class H(http.server.SimpleHTTPRequestHandler):
  def do_GET(self):
    if self.path.startswith("/to?"):
      self.send_response(302); self.send_header("Location", self.path[4:]); self.send_header("Content-Length", "0"); self.end_headers()
    else: super().do_GET()
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
`;

/** A server that only passes each request on to another port of this computer, and answers why it could not. */
const FORWARDS = `import http.server, sys, urllib.request
class H(http.server.BaseHTTPRequestHandler):
  def do_GET(self):
    try: body = urllib.request.build_opener(urllib.request.ProxyHandler({})).open("http://127.0.0.1:" + sys.argv[2] + self.path, timeout=5).read()
    except Exception as error: body = ("Not reached: " + str(error)).encode()
    self.send_response(200); self.send_header("Content-Type", "text/plain"); self.end_headers(); self.wfile.write(body)
http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
`;

/** Starts a server as an agent is told to. */
const start = (command) => call("bash", { description: "Start the server", command: `${command} > $TMPDIR/server.log 2>&1 &` });
const serve = (port) => start(`/usr/bin/python3 -m http.server ${port} --bind 127.0.0.1`);

/** Holds a step until something listens on a port: how long a server takes to start depends on the machine's load. */
const listening = (port) => async () => {
  for (;;) {
    const up = await new Promise((resolve) => {
      const socket = connect(port, "127.0.0.1", () => resolve(socket.destroy() && true)).on("error", () => resolve(false));
    });
    if (up) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};
const launch = (agent, prompt = "Go.") => call("subagent", { description: "one step", agent, prompt });
const go = (url) => call("browser_navigate", { url });

/** A lead that launches a builder with the shell and a checker with the browser, each fresh; nobody answers approvals. */
function team(t, { script, files, policy = {}, options = {}, checker = [], features = [] }) {
  return harness(t, {
    features: [...FEATURES, ...features],
    agents: [
      { id: "lead", tools: ["subagent"] },
      { id: "builder", name: "Builder", toolDescription: "Runs commands.", tools: ["bash"] },
      { id: "checker", name: "Checker", toolDescription: "Looks at pages.", tools: ["browser_navigate", "browser_snapshot", "browser_click", "browser_screenshot", ...checker], input: ["text", "image"] },
    ],
    swarm: { subagents: { enabled: true, agentIds: ["builder", "checker"], parallel: 1, serial: null, stopOthers: false } },
    options: { "browser-agent-policy": policy, ...options },
    client: { approvals: true },
    files,
    script,
  });
}

/** What the tools of an agent launched once answered, in order. */
const answers = (h, agent) => toolResults(h.requests(agent).at(-1)).map((result) => result.text);

test("a page served by a server one agent started opens for another, fresh agent, which clicks and sees it, and nobody is asked", { skip }, async (t) => {
  covers(t, "browser-agent-policy#own-server-opens");
  const port = await closedPort();
  const h = await team(t, {
    files: { "index.html": PAGE, "shop.js": SCRIPT },
    script: {
      lead: [launch("builder"), launch("checker"), say("Done.")],
      builder: [serve(port), say("Started.", { until: listening(port) })],
      checker: [go(`http://127.0.0.1:${port}/`), (request) => call("browser_click", { ref: refIn(request, /Buy now/) }), call("browser_screenshot"), call("browser_click", { x: 20, y: 20 }), say("Seen.")],
    },
  });
  await h.send("Try the shop.");
  const [opened, bought, picture, canvas] = answers(h, "checker");
  assert.match(opened, new RegExp(`Page: Shop <http://127\\.0\\.0\\.1:${port}/>`));
  assert.match(bought, /Bought/);
  assert.match(picture, /The picture is 1024x768 pixels/);
  assert.match(canvas, /Clicked the canvas/);
  assert.deepEqual(h.eventsOf("interaction"), []);
});

test("another server of this computer stays closed: one the run did not start, LittleWhale's own, and either behind a redirect of the run's own", { skip }, async (t) => {
  covers(t, "browser-agent-policy#other-server-refused");
  const site = await startSite(t);
  const home = await mkdtemp(join(tmpdir(), "lw-home-"));
  const web = await startWebServer({ home, port: 0 });
  t.after(async () => {
    await web.close();
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  });
  const littlewhale = new URL(web.url).origin;
  const port = await closedPort();
  const own = `http://127.0.0.1:${port}`;
  const h = await team(t, {
    policy: { browserFileScripts: "allow" },
    checker: ["browser_evaluate"],
    files: { "index.html": "<p>Own</p>", "serve.py": REDIRECTS },
    script: {
      lead: [launch("builder"), launch("checker"), say("Done.")],
      builder: [start(`/usr/bin/python3 serve.py ${port}`), say("Started.", { until: listening(port) })],
      checker: [
        go(`${site.main}/`),
        go(`${littlewhale}/`),
        go(`${own}/to?${site.main}/`),
        go(`${own}/to?${littlewhale}/`),
        go(`${own}/`),
        call("browser_evaluate", { script: `const reach = (url) => fetch(url).then((r) => (r.ok ? r.text() : "refused"), () => "refused"); return [await reach("/"), await reach("${site.main}/shared"), await reach("${littlewhale}/")];` }),
        say("Tried."),
      ],
    },
  });
  await h.send("Look around.");
  const [other, lw, toOther, toLw, opened, reached] = answers(h, "checker");
  for (const text of [other, lw]) assert.equal(text, `Error: 127.0.0.1 is a local address, and the browser only opens public sites. This project's servers running now: ${own}. A page in the workspace opens by its path, with no server, such as url "page.html".`);
  for (const text of [toOther, toLw]) assert.equal(text, "Error: the page went to 127.0.0.1 is not a public address, so its content is withheld. Navigate to a public site.");
  assert.match(opened, /Own/);
  assert.match(reached, /Returned: \["<p>Own<\/p>","refused","refused"\]/);
});

test("once its server has ended, a page can be neither used nor opened, though another program answers on its port", { skip }, async (t) => {
  covers(t, "browser-agent-policy#own-server-gone");
  const [port, later] = [await closedPort(), await closedPort()];
  const url = `http://127.0.0.1:${port}/`;
  const other = createServer((_request, response) => response.end("<h1>Somebody else's</h1>"));
  t.after(() => other.close());
  const taken = () => new Promise((resolve) => other.listen(port, "127.0.0.1", resolve));
  const h = await team(t, {
    checker: ["bash"],
    files: { "index.html": "<h1>Own</h1>" },
    script: {
      lead: [launch("checker"), say("Done.")],
      checker: [
        serve(port),
        call("browser_navigate", { url }, { until: listening(port) }),
        call("bash", { description: "Stop the server", command: `kill $(pgrep -f "http.server ${port}"); sleep 0.5` }),
        call("browser_snapshot", {}, { until: taken }),
        go("reload"),
        go(url),
        serve(later),
        call("browser_navigate", { url: `http://localhost:${later}/` }, { until: listening(later) }),
        say("Tried."),
      ],
    },
  });
  await h.send("Try it.");
  const [, opened, , read, reloaded, again, , back] = answers(h, "checker");
  const start = 'A project that needs its own server opens at its address once it runs: start it with bash, the command ending in "> $TMPDIR/server.log 2>&1 & sleep 5; cat $TMPDIR/server.log", which keeps its log out of the project.';
  assert.match(opened, /Own/);
  for (const text of [read, reloaded]) assert.equal(text, `Error: the server on 127.0.0.1:${port} is no longer running, so its page cannot be used. ${start}`);
  assert.equal(again, `Error: 127.0.0.1 is a local address, and the browser only opens public sites. A page in the workspace opens by its path, with no server, such as url "page.html". ${start}`);
  assert.match(back, /Own/, "a server started again opens");
});

test("a server of the run that passes requests on to another port of this computer reaches nothing there", { skip }, async (t) => {
  covers(t, "browser-agent-policy#own-server-forwards");
  const site = await startSite(t);
  const port = await closedPort();
  const h = await team(t, {
    files: { "forward.py": FORWARDS },
    script: {
      lead: [launch("builder"), launch("checker"), say("Done.")],
      builder: [start(`/usr/bin/python3 forward.py ${port} ${new URL(site.main).port}`), say("Started.", { until: listening(port) })],
      checker: [go(`http://127.0.0.1:${port}/facts`), say("Tried.")],
    },
  });
  await h.send("Try it.");
  const [page] = answers(h, "checker");
  assert.match(page, /Not reached: .*Operation not permitted/);
  assert.doesNotMatch(page, /4172/);
});

test("a page of another site cannot send requests to the run's own server", { skip }, async (t) => {
  covers(t, "browser-agent-policy#own-server-foreign-page");
  const site = await startSite(t);
  const port = await closedPort();
  const probe = `return await fetch("http://127.0.0.1:${port}/", { mode: "no-cors" }).then(() => "reached", () => "refused");`;
  const allow = { site: "*", open: "allow", signIn: "ask", submit: "ask", click: "ask", unlabelled: "ask", script: "allow" };
  const h = await team(t, {
    policy: { browserLocalOrigins: [site.main], browserPermissions: [allow], browserFileScripts: "allow" },
    checker: ["browser_evaluate"],
    files: { "index.html": "<p>Own</p>" },
    script: {
      lead: [launch("builder"), launch("checker"), say("Done.")],
      builder: [serve(port), say("Started.", { until: listening(port) })],
      checker: [go(`${site.main}/`), call("browser_evaluate", { script: probe }), go(`http://127.0.0.1:${port}/`), call("browser_evaluate", { script: probe }), say("Tried.")],
    },
  });
  await h.send("Try it.");
  const [, foreign, , own] = answers(h, "checker");
  assert.match(foreign, /Returned: "refused"/);
  assert.match(own, /Returned: "reached"/);
});

test("with browserFileScripts at block, a script in a page of the run's own server is refused without asking", { skip }, async (t) => {
  covers(t, "browser-agent-policy#own-server-script");
  const port = await closedPort();
  const h = await team(t, {
    checker: ["browser_evaluate"],
    files: { "index.html": "<p>Own</p>" },
    script: {
      lead: [launch("builder"), launch("checker"), say("Done.")],
      builder: [serve(port), say("Started.", { until: listening(port) })],
      checker: [go(`http://127.0.0.1:${port}/`), call("browser_evaluate", { script: "return 1;" }), say("Tried.")],
    },
  });
  await h.send("Try it.");
  assert.match(answers(h, "checker")[1], /^Error: Not done: scripts don't run in the workspace's own pages in this harness/);
  assert.deepEqual(h.eventsOf("interaction"), []);
});
