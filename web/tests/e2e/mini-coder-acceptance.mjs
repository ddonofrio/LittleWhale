// The acceptance scenario of Mini Coder (issue 31) as one person lives it, in a real browser on the real server and
// engine, whatever model answers: from User View with no provider to a falling-block game played in the chat, then
// what Advanced View shows of it, and Mini Coder opened again. It checks what was done, never the model's words; each
// check is kept with its outcome, so that a run that goes wrong still ends in a report (mini-coder-report.mjs). The
// provider's key is typed in the form as a person does, and is cut from every message, and from the profile at the end.
// mini-coder-acceptance.e2e.mjs runs it, on the scripted model and on a live one.
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importDshDependencyOf } from "../../../engine/runtime/dsh.mjs";
import { chromePrograms, firstPresent, programFile } from "../../../engine/tools/browser/chrome.mjs";
import { MINI_CODER_WORKFLOW } from "../../public/mini-coder-setup.js";
import { agentTree } from "../../public/trace-stats.js";
import { tuningReport } from "./mini-coder-report.mjs";
import { playWithKeys } from "./play-probe.mjs";
import { askedOfFileManager, startWebServer } from "./web-server.mjs";

const CHROME = firstPresent(chromePrograms(), (name) => programFile(name) !== null);
const playwright = await importDshDependencyOf("experimental/browser-use-playwright-mcp", "@playwright/mcp", "playwright-core").catch(() => null);
/** Why the scenario cannot run on this machine, or false. */
export const noBrowser = !CHROME ? "no Chrome or Chromium on this machine" : !playwright ? "DeepSeek Harness's Playwright is not installed" : false;

/** What the issue asks Mini Coder for, word for word. */
export const REQUEST = "Create a playable falling-block puzzle game in a single HTML file (Tetris-style, with original visuals and no copied assets).";
/** The Mini Coder agents, by their ids in agents/littlewhale/mini-coder/. */
const BUILDER = "1e0a0112-0000-4000-8000-000000000003";
const CHECKER = "1e0a0113-0000-4000-8000-000000000004";
/** The harness's node in the workflow, whose trace holds its agents'. */
const NODE = "coder";
/** What the lead has: anything else it called would be work of its own. */
const LEAD_TOOLS = ["subagent", "present"];
/** What My Little Whale shows of Mini Coder under each location, each in its LittleWhale folder, in Mini Coder's own when there is one. */
const PLACES = { agents: ["Mini Coder", "Mini Builder", "Mini Checker", "Mini Scout"], swarms: ["Mini Coder"], harnesses: ["Mini Coder"], workflows: ["Mini Coder"] };
/** How long LittleWhale itself may take to answer, apart from the model. */
const UI_MS = 60_000;

/** A text as a regular expression that matches it alone. */
const literal = (text) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/** Every file under a folder. */
async function filesUnder(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

/**
 * Go through the scenario once.
 * @param {{ key: string, baseURL?: string, modelId: string, limitMs: number, keep: boolean, say?: (line: string) => void }} options
 *   `key` is OpenRouter's; `baseURL` replaces its address; `limitMs` is how long the game may take; `keep` leaves
 *   the profile, without the key, for a person to read; `say` tells what is going on
 * @returns {Promise<{ checks: { name: string, ok: boolean, detail: string }[], report: string, file: string | null, home: string, held: string[] }>}
 *   `file` is where the report was saved; `held` names the files of the profile that held the key, now removed
 */
export async function playScenario({ key, baseURL, modelId, limitMs, keep, say = () => {} }) {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-acceptance-"));
  // The key stays in no folder, not even when the test is interrupted.
  const forget = () => rmSync(join(home, "providers.json"), { force: true });
  const interrupted = () => {
    forget();
    process.exit(130);
  };
  process.on("exit", forget);
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, interrupted);

  const clean = (text) => String(text).replaceAll(key, "[the key]");
  const checks = [];
  /** Do one step and keep its outcome; what it returns says what was seen. */
  const check = async (name, step) => {
    try {
      const detail = await step();
      checks.push({ name, ok: true, detail: clean(detail ?? "") });
      return true;
    } catch (error) {
      checks.push({ name, ok: false, detail: clean(error?.message ?? error).split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 3).join(" ").slice(0, 400) });
      return false;
    }
  };

  const seen = { run: null, events: [], folder: null, waited: null, screenshot: null };
  let server;
  let browser;
  let logs = null;
  const held = [];
  try {
    server = await startWebServer({ home, port: 0 });
    browser = await (playwright.chromium ?? playwright.default.chromium).launch({ executablePath: programFile(CHROME) });
    say(`Mini Coder is at work in ${home}; follow it at ${server.url}`);
    logs = await play({ server, browser, home, key, baseURL, modelId, limitMs, check, seen });
  } catch (error) {
    checks.push({ name: "the scenario went to its end", ok: false, detail: clean(error?.message ?? error).slice(0, 400) });
  } finally {
    await browser?.close().catch(() => {});
    await server?.close().catch(() => {});
    process.off("exit", forget);
    for (const signal of ["SIGINT", "SIGTERM"]) process.off(signal, interrupted);
    for (const file of await filesUnder(home)) {
      if (!(await readFile(file).catch(() => Buffer.alloc(0))).includes(key)) continue;
      held.push(file.slice(home.length + 1));
      await rm(file, { force: true });
    }
  }
  const report = clean(tuningReport({ ...seen, checks, modelId, logs }));
  const file = logs ? join(logs, "tuning-report.md") : join(home, "tuning-report.md");
  if (keep) await writeFile(file, report);
  else await rm(home, { recursive: true, force: true, maxRetries: 5 });
  return { checks, report, file: keep ? file : null, home, held };
}

/** The scenario itself. Resolves with the run's log folder, or null when no run was launched. */
async function play({ server, browser, home, key, baseURL, modelId, limitMs, check, seen }) {
  const get = async (path) => {
    const response = await fetch(server.url + path);
    assert.ok(response.ok, `GET ${path}: ${response.status}`);
    return response.json();
  };
  const theRun = () => get(`/api/runs/${seen.run.id}`);

  /** LittleWhale in a browser of its own, with Mini Coder opened from its shortcut. */
  async function openMiniCoder() {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    context.setDefaultTimeout(UI_MS);
    const page = await context.newPage();
    await page.goto(server.url);
    await page.locator('[data-icon-id="agent-training"]').waitFor({ state: "attached" });
    assert.equal(await page.locator('.desktop[data-place="shown"]').getAttribute("data-desktop-id"), "user", "LittleWhale opens on User View");
    await page.getByRole("button", { name: /^Mini Coder/ }).click();
    const win = page.locator('[data-desktop-id="user"] [data-window-id="mini-coder"]');
    await win.getByLabel("Message").waitFor();
    return { context, page, win, panel: win.locator(".mini-coder-panel"), box: win.getByLabel("Message"), model: win.locator('[data-action="model"]') };
  }
  const ready = (page) => page.waitForFunction(() => document.querySelector(".mini-coder .run-send")?.disabled === false);

  let chat;
  const opened = await check("Mini Coder opens from User View, with no provider", async () => {
    assert.deepEqual((await get("/api/providers")).providers, []);
    chat = await openMiniCoder();
    await chat.win.getByText("Mini Coder needs a model.").waitFor();
  });
  if (!opened) return null;

  const configured = await check("OpenRouter and the model are set up in the chat's footer", async () => {
    const { page, win, panel, model } = chat;
    await win.getByRole("button", { name: "Connect a model provider" }).click();
    await panel.getByPlaceholder("Search providers").fill("OpenRouter");
    await panel.getByRole("button", { name: "OpenRouter", exact: true }).click();
    if (baseURL) await panel.getByLabel("Base URL").fill(baseURL);
    // Playwright puts what it types in its errors, and `clean` takes the key out of them.
    await panel.getByLabel("API key").fill(key);
    await panel.getByRole("button", { name: "Connect", exact: true }).click();
    const search = panel.getByPlaceholder("Search models by name or vendor");
    const refused = panel.locator(".mini-coder-error:not(:empty)");
    await search.or(refused).first().waitFor();
    if (await refused.count()) assert.fail(await refused.textContent());
    await search.fill(modelId);
    const option = panel.getByRole("option").filter({ has: page.locator(".search-select-detail", { hasText: new RegExp(`· ${literal(modelId)}$`) }) });
    await option.first().waitFor({ timeout: 10_000 }).catch(() => assert.fail(`OpenRouter lists no ${modelId} that calls tools.`));
    await option.first().click();
    await panel.waitFor({ state: "hidden" });
    await ready(page);
    const { providers } = await get("/api/providers");
    assert.deepEqual(providers.map((item) => item.kind), ["openrouter"]);
    const { model: kept } = (await get("/api/workflows")).workflows.find((item) => item.id === MINI_CODER_WORKFLOW).options;
    assert.deepEqual([kept.providerId, kept.modelId], [providers[0].id, modelId]);
    return `${await model.textContent()} on ${providers[0].name}`;
  });
  if (!configured) return null;

  const launched = await check("the request is sent, and launches a run", async () => {
    await chat.box.fill(REQUEST);
    seen.sentAt = Date.now();
    await chat.box.press("Enter");
    await chat.win.locator(".run-message.from-user", { hasText: "falling-block" }).waitFor();
    [seen.run] = (await get("/api/runs")).runs.filter((run) => run.workflowId === MINI_CODER_WORKFLOW);
    assert.ok(seen.run, "no run of Mini Coder's workflow");
  });
  if (!seen.run) return null;
  const { logGroups } = await get("/api/log-groups");
  const logs = join(logGroups.find((group) => group.id === seen.run.logGroupId).folder, seen.run.id);
  if (!launched) return logs;

  await check("the lead answers within the time limit, asking nobody for permission", async () => {
    for (;;) {
      const run = (seen.run = await theRun());
      seen.waited = Date.now() - seen.sentAt;
      const { interactions } = await get(`/api/runs/${run.id}/interactions`);
      assert.deepEqual(interactions.map((item) => `${item.kind}: ${item.title ?? item.tool ?? item.reason ?? ""}`), [], "it waits for the user, who is not here");
      const last = run.messages.findLast((message) => message.from === NODE && !message.show);
      if (!run.waitingOn.length) {
        assert.ok(last, `the run is ${run.status} with no answer`);
        assert.ok(!last.error, `it failed: ${last.text}`);
        return `${Math.round(seen.waited / 1000)} s`;
      }
      assert.ok(seen.waited < limitMs, `still at work after ${Math.round(limitMs / 60_000)} minutes (LITTLEWHALE_MINI_CODER_MINUTES allows more)`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  });
  // What it did until now, also when it did not end.
  seen.events = (await get(`/api/runs/${seen.run.id}/trace?node=${NODE}`)).events;
  const tree = agentTree(seen.events, seen.run.sessions?.[NODE] ?? null);
  const lead = tree.find((agent) => agent.root);
  const calls = seen.events.filter((event) => event.type === "tool/call");
  const { folder, files } = await get(`/api/runs/${seen.run.id}/files`);
  seen.folder = await realpath(folder).catch(() => folder);

  await check("the lead leaves the work to fresh subagents: one builds, one checks, and it touches no file", () => {
    const own = calls.filter((event) => event.sessionId === lead?.id).map((event) => event.data.name);
    assert.deepEqual([...new Set(own)].filter((name) => !LEAD_TOOLS.includes(name)), [], "the lead worked by itself");
    const launchedIds = tree.filter((agent) => !agent.root).map((agent) => agent.agentId);
    assert.ok(launchedIds.includes(BUILDER), "no Mini Builder was launched");
    assert.ok(launchedIds.includes(CHECKER), "no Mini Checker was launched");
    return tree.filter((agent) => !agent.root).map((agent) => agent.agentName).join(", ");
  });

  const pages = files.filter((file) => /\.html?$/i.test(file.path));
  let page = null; // the one page: { path, html }
  await check("one self-contained HTML file is in the run's environment", async () => {
    assert.deepEqual(pages.length, 1, `${pages.length} HTML files: ${pages.map((file) => file.path).join(", ") || "none"}`);
    page = { path: join(folder, pages[0].path), html: await readFile(join(folder, pages[0].path), "utf8") };
    // What it loads from elsewhere: an address, or a file beside it. Data in the page itself, and links within it, are its own.
    const loads = [...page.html.matchAll(/<(?:script|img|audio|video|source|iframe|link)\b[^>]*?\b(?:src|href)\s*=\s*["']?(?!data:|blob:|#)([^"'\s>]+)|@import\s+(?:url\()?["']?([^"')\s;]+)|url\(\s*["']?(?!data:|blob:|#)([^"')\s]+)/gi)].map((found) => found[1] ?? found[2] ?? found[3]);
    assert.deepEqual(loads, [], "it loads something else");
    return `${pages[0].path}, ${pages[0].size} bytes`;
  });

  const shown = seen.run.messages.filter((message) => message.show?.kind === "file").flatMap((message) => message.show.files.map((file, index) => ({ message, file, index }))).findLast(({ file }) => /\.html?$/i.test(file.path));
  const presented = await check("the page is presented in the chat", () => {
    assert.ok(shown, "no HTML file was presented");
    if (page) assert.equal(join(folder, shown.file.path), page.path);
    return shown.file.path;
  });

  const item = chat.win.locator(".run-shown-file.page").last();
  if (presented) {
    await check("the game is visible in the chat and answers the keyboard", async () => {
      const frame = item.locator("iframe");
      const ask = item.getByRole("button", { name: "Show the page" });
      await frame.or(ask).first().waitFor();
      const asked = await ask.isVisible();
      if (asked) await ask.click();
      await frame.scrollIntoViewIfNeeded();
      const box = await frame.boundingBox();
      assert.ok(box.width > 200 && box.height > 150, `the preview is ${box.width} by ${box.height}`);
      const { answers, started, idle, pressed } = await playWithKeys(chat.page, frame);
      seen.screenshot = join(logs, "game.png");
      await chat.page.screenshot({ path: seen.screenshot });
      assert.ok(answers, `the arrow keys change nothing in it, after ${started} (squares changed without a key: ${idle.join(" ")}; with one: ${pressed.join(" ")})`);
      assert.ok(!asked, "it is played, but only after Show the page: its code reaches the network");
      return `started with ${started}`;
    });
    await check("its links give the real file, and its folder", async () => {
      const real = await readFile(join(folder, shown.file.path));
      const link = item.locator(".run-shown-name");
      const response = await fetch(new URL(await link.getAttribute("href"), server.url));
      assert.ok(real.equals(Buffer.from(await response.arrayBuffer())), "the link serves another content");
      const [download] = await Promise.all([chat.page.waitForEvent("download"), item.getByRole("link", { name: "Download" }).click()]);
      assert.ok(real.equals(await readFile(await download.path())), "the download is another content");
      const [answer] = await Promise.all([chat.page.waitForResponse((one) => one.url().endsWith(`/api/runs/${seen.run.id}/folder`)), item.getByRole("button", { name: "Open folder" }).click()]);
      const body = await answer.json();
      assert.equal(body.folder, await realpath(join(folder, shown.file.path, "..")), body.error);
      // A computer with no desktop has nothing to open it with, and gives the folder instead.
      if (process.platform === "darwin" || process.platform === "win32") assert.equal(answer.status(), 200, body.error);
      // The tests' stand-in for the file manager was asked, not the computer's own.
      if (answer.status() === 200 && process.platform !== "win32") assert.ok(askedOfFileManager().at(-1)?.at(-1)?.startsWith(body.folder), "the file manager was asked for another folder");
      return answer.status() === 200 ? "the file manager was asked to open the folder" : "no desktop here: the folder was given to copy";
    });
  }

  await check("Advanced View shows the run, its model and provider, and Mini Coder's agents, swarm, harness, and workflow", async () => {
    const view = chat.page;
    await view.locator(".desktop-switcher-handle").hover();
    await view.locator(".desktop-switcher-list").getByRole("button", { name: "Advanced View" }).click();
    await view.locator(`[data-icon-id="run-${seen.run.id}"]`).click();
    const settings = view.locator(`[data-window-id="run-${MINI_CODER_WORKFLOW}"]`);
    const chip = settings.locator(".workflow-model .chip");
    await chip.waitFor();
    assert.match(await chip.textContent(), new RegExp(`OpenRouter · ${literal(modelId)}`));
    await settings.locator('[data-action="view"]').click();
    const canvas = view.locator(`[data-window-id="run-view-${seen.run.id}"]`);
    await canvas.locator(".run-node[data-kind=harness]").waitFor();
    await canvas.locator(".run-message", { hasText: "falling-block" }).first().waitFor();
    for (const win of [canvas, settings]) await win.getByRole("button", { name: "Close", exact: true }).first().click();
    await view.locator('[data-icon-id="my-little-whale"]').click();
    const whale = view.locator('[data-window-id="my-little-whale"]');
    const go = (place) => whale.locator(`.sidebar-item[data-location="${place}"]`).first().evaluate((button) => button.click());
    const tile = (name) => whale.locator(".finder-view .finder-label").getByText(name, { exact: true });
    await go("providers");
    await tile("OpenRouter").waitFor();
    for (const [place, names] of Object.entries(PLACES)) {
      await go(place);
      await whale.locator('[data-builtin-folder="LittleWhale"]').click();
      const own = whale.locator('[data-builtin-folder="Mini Coder"]');
      await own.or(tile(names[0])).first().waitFor();
      if (await own.count()) await own.click();
      for (const name of names) await tile(name).first().waitFor();
    }
  });
  await chat.context.close();

  await check("opened again, Mini Coder asks for nothing: its provider and model are in place", async () => {
    const again = await openMiniCoder();
    await again.win.locator(".run-message.from-user", { hasText: "falling-block" }).waitFor();
    await again.win.getByRole("button", { name: "New chat" }).click();
    // A chat still at work, past the time limit, is stopped first.
    if (seen.run.waitingOn.length) await again.page.getByRole("button", { name: "Stop it and start anew" }).click();
    await again.win.getByRole("heading", { name: "What do you want to build?" }).waitFor();
    await ready(again.page);
    assert.equal(await again.panel.isVisible(), false, "a panel asks for something");
    assert.equal(await again.win.locator(".mini-coder-note").isVisible(), false, await again.win.locator(".mini-coder-note").textContent());
    assert.equal(await again.win.getByLabel("Provider", { exact: true }).evaluate((select) => select.selectedOptions[0].text), "OpenRouter");
    assert.equal((await get("/api/providers")).providers.length, 1);
    await again.context.close();
  });
  return logs;
}
