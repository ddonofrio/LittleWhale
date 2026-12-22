// The browser family's Cordis plugin, mounted in an agent's preset: it registers the browser tools with Unsloth
// Studio's descriptions and parameters (texts.mjs) and runs them in a browser of the engine's own, started with
// Playwright the first time one is called: a Chrome or Chromium of this machine, without a window unless the agent's
// `browserAgent` shows it, its traffic through an egress proxy that refuses private and loopback addresses but the
// local origins the user named and the run's own servers (project-servers.mjs). Each agent gets its own browser context (executor.mjs), closed when the agent goes.
// A question a gate asks goes through DeepSeek Harness's approval service, so the approval-flow feature, when
// mounted, decides how it is shown and how long an "always" lasts.
import { lookup } from "node:dns/promises";
import { existsSync, realpathSync, statSync } from "node:fs";
import { isIP } from "node:net";
import { join, relative, sep } from "node:path";
import { namedOrigin, permissionsOf } from "../../features/browser-agent-policy/rules.mjs";
import { isInside, resolvePath } from "../../features/environment/rule.mjs";
import { hostBackend } from "../../features/os-sandbox/plugin.mjs";
import { importDsh, importDshDependencyOf } from "../../runtime/dsh.mjs";
import { programFile } from "./chrome.mjs";
import { createSession, MAX_SHOT_EDGE, router, runAction, WORKSPACE_ORIGIN } from "./executor.mjs";
import { pageAgentSource } from "./page-agent.js";
import { projectServers } from "./project-servers.mjs";
import { startBrowserProxy } from "./proxy.mjs";
import { BrowserArgumentError, formatResult, isGlobalAddress, keptPictureText, pictureSizeText, validatedRequest } from "./request.mjs";
import { toolText } from "./texts.mjs";
import { FILE_HEADERS, keepPicture, readWorkspaceFile, workspaceFile } from "./workspace.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-browser";

/** The tool registry, and the bridge for the environment's folder. */
export const inject = ["tools", "littlewhale"];

/** The browser's viewport: within the longest screenshot edge, so a screenshot's pixels are the page's. */
export const VIEWPORT = { width: MAX_SHOT_EDGE, height: 768 };

/** Where DeepSeek Harness's Playwright is found: its experimental Playwright plugin's `@playwright/mcp`. */
const PLAYWRIGHT = ["experimental/browser-use-playwright-mcp", "@playwright/mcp", "playwright-core"];

/** Said when the model that would look at a screenshot takes no images. LittleWhale's own: Studio does not offer
 *  browser_screenshot to such a model. */
export const NO_VISION = "browser_screenshot needs a model that takes images, and this one does not; use browser_snapshot, or give path to keep the picture in a file for one that does.";

/** Said with a picture kept in a file by a model that takes no images. LittleWhale's own. */
export const KEPT_UNSEEN = "This model takes no images, so you do not see it; use browser_snapshot to read the page.";

/** browser_screenshot's value: the page line and the picture's size, and the stored picture's reference. */
const SCREENSHOT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: { text: { type: "string", required: true }, image: { type: "object", additionalProperties: true } },
};

/**
 * The text of the user's last message to an agent: sites it names open without asking.
 * @param {{ role: string, source?: { kind?: string }, content: { type: string, text?: string }[] }[]} messages
 * @returns {string}
 */
export function lastUserText(messages) {
  const last = messages.findLast((message) => message.role === "user" && message.source?.kind === "user");
  return last ? last.content.filter((block) => block.type === "text").map((block) => block.text).join("\n") : "";
}

/**
 * What an approval about a gate is kept under: a permission per kind of question, and the site (with the label, for
 * a click) as its subject.
 * @param {{ ask: string, host: string, name: string }} gate
 * @returns {{ permission: string, subject: string }}
 */
export function approvalSubject(gate) {
  const label = gate.name.replace(/[*?]/g, "");
  return { permission: `browser_${gate.ask}`, subject: gate.ask === "click" ? `${gate.host} “${label}”` : gate.host || gate.ask };
}

/**
 * Why a navigation's host may not be opened after resolving it, or null: Studio refuses a name that resolves to a
 * non-public address (`_validate_and_resolve_host`).
 * @param {string} hostname
 * @returns {Promise<string | null>}  the error text
 */
async function resolveProblem(hostname) {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return null;
  let found;
  try {
    found = await lookup(host, { all: true });
  } catch (error) {
    return `Failed to resolve host: ${error?.code ?? error?.message ?? error}`;
  }
  if (!found.length) return `Failed to resolve host: no addresses for '${host}'`;
  const local = found.find((entry) => !isGlobalAddress(entry.address));
  return local ? `refusing to fetch non-public address ${local.address}.` : null;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: string[], executable: string, headless: boolean, rules: object[], history: string, localOrigins: string[], fileScripts: string, servers: boolean,
 *   policy: { allowedDomains: string[], blockedDomains: string[] } }} config
 */
export async function apply(ctx, config) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const environment = realpathSync(ctx.littlewhale.paths.environment);
  const settings = { policy: config.policy, localOrigins: config.localOrigins, permissions: permissionsOf(config.rules), history: config.history, fileScripts: config.fileScripts, cursor: !config.headless };
  const backend = config.servers ? hostBackend() : null;
  if (backend) {
    settings.servers = projectServers({
      ports: async () => (await ctx.get("littlewhaleSandbox")?.serverPorts()) ?? new Set(),
      // Bubblewrap ends what a command left behind when the command ends (profile.mjs).
      startable: backend === "macos-seatbelt",
      blockedDomains: config.policy.blockedDomains,
    });
  }
  /** The browser and its proxy, started with the first call. */
  let started = null;
  /** Each agent's session, by session id, as a promise. */
  const sessions = new Map();

  const launch = () => {
    started ??= (async () => {
      const playwright = await importDshDependencyOf(...PLAYWRIGHT);
      const chromium = playwright.chromium ?? playwright.default?.chromium;
      const executablePath = programFile(config.executable);
      if (!executablePath) throw new Error(`the browser could not start: ${config.executable} is not on this machine.`);
      // Every request goes through the proxy, loopback included (Playwright adds Chrome's `<-loopback>`); the proxy
      // lets the named local origins and the run's own servers through and holds the rest to public addresses.
      const proxy = await startBrowserProxy({ origins: settings.localOrigins, serves: settings.servers?.check });
      try {
        const browser = await chromium.launch({
          executablePath,
          headless: config.headless,
          proxy: { server: proxy.url },
          // WebRTC would reach private addresses around the proxy.
          args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
        });
        return { browser, proxy };
      } catch (error) {
        await proxy.close();
        throw new Error(`the browser could not start: ${String(error?.message ?? error).split("\n")[0]}`);
      }
    })();
    started.catch(() => {
      started = null;
    });
    return started;
  };

  const serveWorkspace = async (route, request) => {
    if (request.method() !== "GET" && request.method() !== "HEAD") return route.fulfill({ status: 405, headers: FILE_HEADERS, contentType: "text/plain", body: "Files of the workspace can only be read." });
    let path;
    try {
      path = decodeURIComponent(new URL(request.url()).pathname);
    } catch {
      path = "";
    }
    const file = readWorkspaceFile(environment, path);
    if (!file) return route.fulfill({ status: 404, headers: FILE_HEADERS, contentType: "text/plain", body: "There is no such file in the workspace." });
    return route.fulfill({ status: 200, headers: FILE_HEADERS, contentType: file.type, body: file.data });
  };

  const sessionOf = (agent) => {
    const key = String(agent?.session?.id ?? "node");
    if (!sessions.has(key)) {
      const pending = (async () => {
        const { browser } = await launch();
        const context = await browser.newContext({ viewport: VIEWPORT, acceptDownloads: false, serviceWorkers: "block" });
        await context.addInitScript({ content: pageAgentSource() });
        const session = createSession(context, settings);
        await context.route("**/*", router(session, serveWorkspace));
        return session;
      })();
      sessions.set(key, pending);
      pending.catch(() => sessions.delete(key));
    }
    return sessions.get(key);
  };

  ctx.on("agent/disposed", ({ agent }) => {
    const key = String(agent?.session?.id ?? agent?.id);
    const pending = sessions.get(key);
    if (!pending) return;
    sessions.delete(key);
    pending.then((session) => session.context.close()).catch(() => {});
  });
  ctx.on("dispose", async () => {
    const current = started;
    started = null;
    sessions.clear();
    if (!current) return;
    try {
      const { browser, proxy } = await current;
      await browser.close().catch(() => {});
      await proxy.close();
    } catch {
      // It never started.
    }
  });

  /** Put a gate's question to the user through the approval service, unless an approval kept for it covers it. */
  const ask = async (exec, gate, remember) => {
    const approval = ctx.get("approval");
    if (!approval || !exec.agent) return "unanswered";
    const approvals = ctx.get("littlewhaleApprovals");
    const { permission, subject } = approvalSubject(gate);
    if (remember && approvals?.allows(exec.agent, permission, [subject])) return "allowed";
    approvals?.describe(exec.callId, { permission, patterns: [subject], always: remember ? [subject] : [] });
    const reason = gate.detail && gate.detail !== gate.prompt ? `${gate.prompt}\n${gate.detail}` : gate.prompt;
    const outcome = await approval.request({ agent: exec.agent, toolName: exec.name, callId: exec.callId, reason, displayReason: { en: reason }, signal: exec.signal });
    return outcome === "allowed-once" ? "allowed" : outcome === "unavailable" ? "unanswered" : "declined";
  };

  /** Whether the model behind a call takes images; a model that declares nothing is taken to see. */
  const seesImages = async (exec) => {
    try {
      const routed = exec.agent?.session.requestHeader()?.config;
      const provider = routed?.provider ?? exec.agent?.options?.provider;
      const model = routed?.model ?? exec.agent?.options?.model;
      const info = provider && model ? await ctx.get("llm")?.resolveModelInfo(provider, model, exec.signal) : undefined;
      return !info?.inputModalities || info.inputModalities.includes("image");
    } catch {
      return true;
    }
  };

  const isFile = (name) => {
    const full = join(environment, name);
    try {
      return existsSync(full) && statSync(full).isFile();
    } catch {
      return false;
    }
  };

  const fail = (message) => new HarnessError(message, "BROWSER");

  /**
   * Keep a screenshot in the file the model named, and say where it is. Whether the file may be outside the
   * environment is the environment feature's to say, as for a file tool: it reads the path the family declares.
   */
  const keep = async (path, png, exec) => {
    const folder = (exec.agent && (await ctx.get("workingDirectory")?.ensure(exec.agent, exec.signal))) || environment;
    const full = resolvePath(path, folder);
    try {
      const { replaced } = await keepPicture(full, png);
      return keptPictureText(isInside(folder, full) ? relative(folder, full).split(sep).join("/") : full, replaced);
    } catch (error) {
      throw fail(`the picture could not be kept in ${path}: ${error?.code ?? error?.message ?? error}.`);
    }
  };

  for (const id of config.tools) {
    const { description, parameters } = toolText(id, settings);
    const screenshot = id === "browser_screenshot";
    ctx.tools.register(
      defineTool({
        name: id,
        description,
        parameters,
        output: screenshot
          ? { schema: SCREENSHOT_SCHEMA, render: (_args, value) => [{ type: "text", text: value.text }, ...(value.image ? [{ type: "image", attachment: value.image }] : [])] }
          : { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
        async execute(args, exec) {
          let action;
          try {
            if (id === "browser_navigate") await settings.servers?.look();
            action = validatedRequest(id, args ?? {}, { ...settings, isFile });
            if (action.op === "navigate" && !namedOrigin(action.url, settings.localOrigins) && !settings.servers?.has(action.url)) {
              const problem = await resolveProblem(new URL(action.url).hostname);
              if (problem) throw new BrowserArgumentError(problem);
            }
            if (action.op === "open_file") {
              const file = workspaceFile(environment, action.path);
              action.file = { shown: file.shown, url: `${WORKSPACE_ORIGIN}/${file.shown.split("/").map(encodeURIComponent).join("/")}` };
            }
          } catch (error) {
            if (error instanceof BrowserArgumentError) throw fail(error.message);
            throw error;
          }
          const sees = !screenshot || (await seesImages(exec));
          if (!sees && !action.path) throw fail(NO_VISION);
          let session;
          try {
            session = await sessionOf(exec.agent);
          } catch (error) {
            throw fail(String(error?.message ?? error).split("\n")[0]);
          }
          const run = {
            userText: exec.agent ? lastUserText(exec.agent.session.deriveMessages()) : "",
            ask: (gate, remember) => ask(exec, gate, remember),
            signal: exec.signal,
          };
          const result = await runAction(session, action, run);
          const formatted = formatResult(id, result, settings);
          if (formatted.error !== undefined) throw fail(formatted.error);
          if (!screenshot) return formatted.text;
          const kept = action.path ? await keep(action.path, result.image, exec) : null;
          if (!sees) return { text: `${formatted.text}\n${kept} ${KEPT_UNSEEN}` };
          const attachments = ctx.get("attachments");
          if (!attachments) throw fail("the browser could not keep the screenshot: no attachment store is mounted.");
          const image = await attachments.saveImage({ data: new Uint8Array(result.image), mediaType: "image/png", name: "screenshot.png" });
          return { text: `${formatted.text}\n${kept ? `${kept}\n` : ""}${pictureSizeText(result.width, result.height)}`, image: JSON.parse(JSON.stringify(image)) };
        },
      }),
    );
  }
}
