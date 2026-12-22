// Runs one agent's browser actions in its own browser: a Playwright browser context with the page agent
// (page-agent.js) installed in every document, one tab the agent works in, and the state the policy needs (the sites
// the user named or approved, the sites reached, the links on the page last read, the history the agent's browser
// made). Each action goes through the policy's gates first (features/browser-agent-policy/rules.mjs); a question is
// put to the user through the `ask` the plugin gives with each action. It knows nothing of tools or Cordis: the
// plugin turns calls into actions and results into what the model reads (request.mjs).
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8):
// studio/frontend/src/features/browser/agent/executor.ts (`perform`, `navigateTo`, `observe`, `arrive`,
// `stillAllowed`, `observeLoaded`, `settle`, `untilFilled`, `pass`, `admit`, `record`, `pagePoint`, `onScreen`,
// `moveTo`, `dragBetween`, `runScript`, `screenshot`, `readHistory`, `listTabs`, their limits and texts). Studio's
// tabs live in its browser panel; here a tab is a Playwright page of the agent's own browser context, a navigation's
// state comes from Playwright's events, keys, the wheel and the mouse at a point are real input (input.mjs), and the requests a page has open are counted here rather than by Studio's
// proxied frame. Studio's file tabs are the environment's files, served to the agent's browser under WORKSPACE_ORIGIN.
import { randomUUID } from "node:crypto";
import {
  blockedText, declinedText, gateElement, gateFileScript, gateHistory, gateNavigation, gateScript, gateUnlabelled, HISTORY_DECLINED, hostOfUrl, namedOrigin, navigationBlocks, siteOfUrl,
  unansweredText,
} from "../../features/browser-agent-policy/rules.mjs";
import { checkedAnswer } from "./answers.mjs";
import { holdKeys, NOTCH_PX, TAP_MS, turnWheel } from "./input.mjs";
import { pageAgentSource } from "./page-agent.js";
import { waitForPage } from "./page-wait.mjs";
import { FUNCTION_KEYS, MODIFIERS, pngSize, redirectChain, serverGoneText, withheld } from "./request.mjs";

/** The host the environment's files are served under to the agent's browser; `.invalid` never resolves. */
export const WORKSPACE_HOST = "workspace.littlewhale.invalid";

/** The origin of the environment's files in the agent's browser. */
export const WORKSPACE_ORIGIN = `http://${WORKSPACE_HOST}`;

/** Longest wait for a page to load, in milliseconds (`LOAD_TIMEOUT_MS`). */
export const LOAD_TIMEOUT_MS = 30_000;
/** Quiet a page needs after an action to count as settled (`SETTLE_QUIET_MS`). */
export const SETTLE_QUIET_MS = 350;
/** Longest wait for a page to settle after an action (`SETTLE_MAX_MS`). */
export const SETTLE_MAX_MS = 3_000;
/** Longest wait for a loaded page that keeps changing to fill itself in (`FILL_QUIET_MAX_MS`). */
export const FILL_QUIET_MAX_MS = 1_000;
/** A loaded page that opened no request has drawn what it will (`FILL_IDLE_QUIET_MS`). */
export const FILL_IDLE_QUIET_MS = 120;
/** Longest wait for a page's agent to answer while a page mounts (`PAGE_READY_MS`). */
export const PAGE_READY_MS = 4_000;
/** Longest wait for a script's result (`SCRIPT_WAIT_MS`). */
export const SCRIPT_WAIT_MS = 15_000;
/** Each document numbers its refs in a range of its own, within the server's nine digits (`REF_SPAN`, `LAST_BASE`). */
export const REF_SPAN = 100_000;
const LAST_BASE = 9_000 * REF_SPAN;
/** The longest edge of a screenshot (`MAX_SHOT_EDGE`); the browser's viewport fits it, so x and y map one to one. */
export const MAX_SHOT_EDGE = 1024;
/** How long a link's press shows before the page goes, when the cursor is drawn (`LINK_PRESS_MS`). */
const LINK_PRESS_MS = 350;
/** A drag moves in steps of about this many pixels, one per frame (`DRAG_STEP_PX`, `DRAG_FRAME_MS`). */
/** How long after its input a form or a link may still act, in milliseconds, and stays in the agent's tab. */
const OWN_TAB_MS = 1_000;
const DRAG_STEP_PX = 20;
const DRAG_FRAME_MS = 16;
/** The resource types whose open requests keep a page unsettled: what Studio's proxied frame counts. */
const COUNTED = new Set(["document", "fetch", "xhr"]);
/** Roles that take text, where Enter sends the form and Backspace edits (`TEXT_ROLES`). */
const TEXT_ROLES = new Set(["textbox", "searchbox", "password", "combobox", "spinbutton"]);

/** Sent when the agent's action was stopped (`STOPPED`). */
export const STOPPED = "The user stopped the browser agent. Do not use browser tools again unless they ask.";
const CLOSED = "the browser tab closed.";
const CHANGED_UNDER_POINT = "the page changed under that point; take a screenshot to see it again.";
const KEYBOARD_IN_FRAME = "the keyboard is in an embedded frame, which the browser tools can't reach; click the page outside it first.";
const KEY_ON_SELECT = "that key does nothing in this field; use browser_select to choose an option.";
const LINK_DRAG = "click the link instead of pressing the mouse on it.";
const STALE_SHOT = "the page changed since the screenshot those x and y come from; take a new one.";
const NO_PAGE = "No page is open yet. Call browser_navigate first, or browser_tabs to work in a tab already open.";

/**
 * The text a download's result notes. LittleWhale's own: Studio asks before a download and keeps it.
 * @param {string} name
 * @returns {string}
 */
export function downloadNote(name) {
  return `That address downloads a file (${name}); the browser keeps no downloads, so nothing was saved.`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * What a session needs from the plugin.
 * @typedef {object} Settings
 * @property {{ allowedDomains: string[], blockedDomains: string[] }} policy  the website policy
 * @property {string[]} localOrigins  the origins `browserLocalOrigins` names
 * @property {import("./project-servers.mjs").ProjectServers} [servers]  the run's own servers
 * @property {import("../../features/browser-agent-policy/rules.mjs").Permissions} permissions
 * @property {string} history  `browserHistory`: allow, ask, or block
 * @property {boolean} cursor  draw the agent's pointer (a window the user watches)
 */

/**
 * What one action needs from its call: the user's last message (sites it names open without asking), how to put a
 * question to the user, and the call's signal.
 * @typedef {{ userText: string, ask: (gate: object, remember?: boolean) => Promise<"allowed" | "declined" | "unanswered">, signal?: AbortSignal }} Run
 */

/**
 * The state of one agent's browser.
 * @param {any} context  a Playwright BrowserContext, its routes and init script already installed
 * @param {Settings} settings
 * @returns {object}
 */
export function createSession(context, settings) {
  const session = {
    context,
    settings,
    tabs: [],
    agentTab: null,
    // Sites the user named or approved, where the model may open addresses it made up; every site the agent has
    // been on; and the links on the page the agent last read.
    knownHosts: new Set([WORKSPACE_HOST]),
    reachedHosts: new Set([WORKSPACE_HOST]),
    opaqueHosts: new Set(),
    pageLinks: new Set(),
    // The origins of the run's own servers whose pages the agent opened.
    serverOrigins: new Set(),
    // Where the agent's own moves landed, so Back and Forward are checked before they load.
    trail: [],
    at: -1,
    // The pages the agent's browser opened, newest first.
    history: [],
    queue: Promise.resolve(),
    nextBase: 1,
  };
  context.on("page", (page) => adopt(session, page));
  for (const page of context.pages()) adopt(session, page);
  return session;
}

/**
 * The tab of a page, followed through Playwright's events: whether a navigation is under way, what its response
 * was, what failed, and the requests it has open.
 * @param {object} session
 * @param {any} page
 * @returns {object}
 */
export function adopt(session, page) {
  const known = session.tabs.find((tab) => tab.page === page);
  if (known) return known;
  const tab = { page, loading: false, navigation: null, refused: null, pageError: null, documentType: null, download: null, open: new Map(), closed: false, shot: null };
  const main = (request) => {
    try {
      return request.isNavigationRequest() && request.frame() === page.mainFrame();
    } catch {
      return false;
    }
  };
  page.on("request", (request) => {
    if (COUNTED.has(request.resourceType())) tab.open.set(request, Date.now());
    if (!main(request)) return;
    tab.loading = true;
    tab.navigation = request;
    tab.refused = null;
    tab.pageError = null;
    tab.documentType = null;
    tab.download = null;
  });
  page.on("requestfinished", (request) => tab.open.delete(request));
  page.on("requestfailed", (request) => {
    tab.open.delete(request);
    if (request !== tab.navigation) return;
    tab.loading = false;
    const failure = request.failure()?.errorText ?? "";
    if (!tab.refused && !tab.download && !/ERR_ABORTED/.test(failure)) tab.pageError = { url: request.url(), failure };
  });
  page.on("response", (response) => {
    if (response.request() === tab.navigation) tab.documentType = (response.headers()["content-type"] ?? "").split(";")[0].trim() || null;
  });
  page.on("load", () => {
    tab.loading = false;
  });
  // With a listener, the browser opens no file dialog on the user's screen when a page asks for a file.
  page.on("filechooser", () => {});
  page.on("download", (download) => {
    tab.download = download.suggestedFilename();
    tab.loading = false;
    download.cancel().catch(() => {});
  });
  page.on("close", () => {
    tab.closed = true;
    session.tabs = session.tabs.filter((other) => other !== tab);
    if (session.agentTab === tab) session.agentTab = null;
  });
  session.tabs.push(tab);
  return tab;
}

/**
 * Why a navigation request of a page's main frame may not go out, as the error the model reads, or null: an address
 * the browser may not open, or a site the website policy disallows. The plugin's route aborts it and records this.
 * @param {string} url
 * @param {Settings} settings
 * @returns {string | null}
 */
export function navigationRefusal(url, settings) {
  return withheld(url, settings);
}

/**
 * The route every request of the agent's browser passes: the environment's files are served under
 * WORKSPACE_ORIGIN; a main-frame navigation that may not go out is aborted and recorded on its tab, and so is a
 * request of another site's page to one of the run's own servers. Other requests go on, through the egress proxy the plugin started the browser with.
 * @param {object} session
 * @param {(route: any, request: any) => Promise<void>} serveWorkspace
 * @returns {(route: any, request: any) => Promise<void>}
 */
export function router(session, serveWorkspace) {
  return async (route, request) => {
    let parsed;
    try {
      parsed = new URL(request.url());
    } catch {
      return route.continue();
    }
    if (parsed.host === WORKSPACE_HOST) return serveWorkspace(route, request);
    let main = false;
    try {
      main = request.isNavigationRequest() && request.frame() === request.frame().page().mainFrame();
    } catch {
      main = false;
    }
    const { servers } = session.settings;
    if (main) {
      await servers?.check(request.url());
      const error = navigationRefusal(request.url(), session.settings);
      if (error) {
        const tab = session.tabs.find((item) => item.page === request.frame().page());
        if (tab) tab.refused = { url: request.url(), error };
        return route.abort("blockedbyclient");
      }
    } else if (fromOwnPage(session, request)) {
      // The project's page is the agent's own work, its scripts maybe the agent's: what it sends goes only where the
      // browser may open a page, the website access policy included, which the proxy does not know.
      if (withheld(request.url(), session.settings) && !(await servers?.check(request.url()))) return route.abort("blockedbyclient");
    } else if (servers && !namedOrigin(request.url(), session.settings.localOrigins) && (await servers.check(request.url()))) {
      return route.abort("blockedbyclient");
    }
    return route.continue();
  };
}

/**
 * Whether a request comes from a page of the project's own: its frame's page shows one. A request whose frame is not
 * known, such as a worker's, counts as one when any page of the agent's browser shows one.
 * @param {object} session
 * @param {any} request
 * @returns {boolean}
 */
export function fromOwnPage(session, request) {
  let page = null;
  try {
    page = request.frame()?.page() ?? null;
  } catch {
    page = null;
  }
  if (page) return isOwnUrl(session, page.mainFrame().url());
  return session.context.pages().some((item) => isOwnUrl(session, item.mainFrame().url()));
}

/**
 * The address a tab shows, or "" when it shows no web page.
 * @param {object} tab
 * @returns {string}
 */
export function tabUrl(tab) {
  if (tab.closed) return "";
  const url = tab.page.url();
  return /^https?:/i.test(url) ? url : "";
}

/**
 * Whether a URL is one of the environment's files.
 * @param {string} url
 * @returns {boolean}
 */
export function isWorkspaceUrl(url) {
  try {
    return new URL(url).host === WORKSPACE_HOST;
  } catch {
    return false;
  }
}

/**
 * Whether a URL is a page of the project's own: a file of the environment, or what one of the run's own servers
 * serves, by the last reading. What the agent does there is its own work: no site's rule applies, and nobody is asked.
 * @param {object} session
 * @param {string} url
 * @returns {boolean}
 */
export function isOwnUrl(session, url) {
  return isWorkspaceUrl(url) || Boolean(session.settings.servers?.has(url));
}

/**
 * The environment's path a workspace URL shows.
 * @param {string} url
 * @returns {string}
 */
export function workspacePathOfUrl(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  } catch {
    return "";
  }
}

/** The command the page agent runs, serialized into the page by Playwright. `fresh`: this document took the command's
 *  ref range, so the next document gets another. */
const RUN = (command) => {
  const agent = window[Symbol.for("unsloth.agent")];
  if (!agent) return { installed: false };
  const seen = Symbol.for("littlewhale.browser.based");
  const fresh = !Object.prototype.hasOwnProperty.call(window, seen);
  if (fresh) Object.defineProperty(window, seen, { value: true, enumerable: false });
  return { installed: true, fresh, result: agent.run(command) };
};

/** Notes, in the page, whether a turn of the wheel was left to the browser to scroll with: a page that takes it, as a
 *  map does, prevents that, and a frame's never comes here. */
const WATCH_WHEEL = () => {
  const key = Symbol.for("littlewhale.browser.wheel");
  if (!window[key]) window.addEventListener("wheel", (event) => (window[key].untaken = !event.defaultPrevented), { passive: true });
  window[key] = { untaken: false };
};

/** Whether the last turn of the wheel was left to the browser. */
const UNTAKEN_WHEEL = () => window[Symbol.for("littlewhale.browser.wheel")]?.untaken === true;

/**
 * One command in a tab's page, the page agent installed first if this document lacks it (executor.ts `pageCall`).
 * A document numbers its refs from the range of the first command it gets; the next range goes to the next document.
 * @param {object} session
 * @param {object} tab
 * @param {Record<string, unknown>} request
 * @returns {Promise<object>}  the checked answer
 */
export async function pageCall(session, tab, request) {
  const command = { ...request, cursor: session.settings.cursor, base: session.nextBase, span: REF_SPAN };
  const started = Date.now();
  while (true) {
    if (tab.closed) throw new Error(CLOSED);
    let reply = await tab.page.evaluate(RUN, command).catch(() => null);
    if (reply && !reply.installed) {
      await tab.page.evaluate(pageAgentSource()).catch(() => null);
      reply = await tab.page.evaluate(RUN, command).catch(() => null);
    }
    if (reply?.installed && reply.fresh === true) session.nextBase = session.nextBase > LAST_BASE ? 1 : session.nextBase + REF_SPAN;
    const answer = reply?.installed ? checkedAnswer(reply.result) : null;
    if (answer) return answer;
    // The page may still be mounting after a navigation.
    if (Date.now() - started > PAGE_READY_MS) throw new Error("the page is not answering; it may still be loading, or it is not a web page. Try browser_snapshot again.");
    await sleep(250);
  }
}

/** The requests a tab opened since a time and still has open. */
const openSince = (tab, since) => [...tab.open.values()].filter((at) => at >= since).length;

async function waitForLoad(tab, signal) {
  const started = Date.now();
  // A navigation marks the tab loading at once; one the page starts may report a beat later.
  await sleep(150);
  while (Date.now() - started < LOAD_TIMEOUT_MS) {
    if (signal?.aborted || tab.closed) return tab.closed ? null : tab;
    if (!tab.loading) return tab;
    await sleep(100);
  }
  return tab.closed ? null : tab;
}

function waitOnPage(session, tab, left, since, changingMaxMs, signal, idleQuietMs) {
  return waitForPage({
    maxMs: SETTLE_MAX_MS,
    changingMaxMs,
    quietMs: SETTLE_QUIET_MS,
    idleQuietMs,
    now: Date.now,
    sleep,
    status: async () => {
      if (tab.closed) return null;
      const answer = await pageCall(session, tab, { op: "status" }).catch(() => null);
      return answer ? { quietMs: answer.quietMs, requests: openSince(tab, since) } : null;
    },
    moved: () => tab.closed || tab.loading || left(tab),
    aborted: () => Boolean(signal?.aborted),
  });
}

/** Until the page settles after an action sent at `since`, following any navigation it started (`settle`). */
async function settle(session, tab, urlBefore, since, signal) {
  await sleep(120);
  const state = await waitOnPage(session, tab, (now) => tabUrl(now) !== urlBefore, since, SETTLE_MAX_MS, signal);
  if (state === "moved" && !tab.closed) return waitForLoad(tab, signal);
  return tab.closed ? null : tab;
}

/** Until a loaded page fills itself in; true if requests were still open (`untilFilled`). */
async function untilFilled(session, tab, since, signal) {
  const url = tabUrl(tab);
  return (await waitOnPage(session, tab, (now) => tabUrl(now) !== url, since, FILL_QUIET_MAX_MS, signal, FILL_IDLE_QUIET_MS)) === "loading";
}

/**
 * The text a gate's answer gives the model, or null when the action may go on (`pass`).
 * @param {object} gate
 * @param {Run} run
 * @param {boolean} [remember]  whether an approval may be kept for the site
 * @returns {Promise<string | null>}
 */
async function pass(gate, run, remember = true) {
  if (gate.kind === "allow") return null;
  if (gate.kind === "block") return blockedText(gate.reason);
  if (run.signal?.aborted) return STOPPED;
  const answer = await run.ask(gate, remember);
  if (answer === "allowed") return null;
  if (answer === "unanswered") return unansweredText(gate.ask, gate.host);
  return declinedText(gate.ask, gate.host);
}

function admit(session, url, gate) {
  const host = siteOfUrl(url);
  if (!host || isOwnUrl(session, url)) return;
  session.reachedHosts.add(host);
  if (!(gate.kind === "allow" && gate.linked)) session.knownHosts.add(host);
}

function record(session, op, url) {
  const { trail, at } = session;
  if (op === "back" && trail[at - 1] === url) session.at -= 1;
  else if (op === "forward" && trail[at + 1] === url) session.at += 1;
  else if (op !== "reload" || trail[at] !== url) {
    session.trail = [...trail.slice(0, at + 1), url];
    session.at = session.trail.length - 1;
  }
}

function moveRun(session, tab) {
  session.agentTab = tab;
  session.trail = [];
  session.at = -1;
}

/** The site rules for a page: in a page of the project's own, actions and unlabelled clicks are the agent's own work. */
function permissionsFor(session, url) {
  const { permissions } = session.settings;
  if (!isOwnUrl(session, url)) return permissions;
  const own = { ...permissions.defaults, signIn: "allow", submit: "allow", click: "allow", unlabelled: "allow" };
  return { defaults: own, sites: {} };
}

function navigationContext(session, run) {
  const current = session.agentTab ? tabUrl(session.agentTab) : "";
  return {
    policy: session.settings.policy,
    permissions: session.settings.permissions,
    currentUrl: session.reachedHosts.has(siteOfUrl(current)) ? current : "",
    knownHosts: session.knownHosts,
    pageLinks: session.pageLinks,
    userText: run.userText,
  };
}

/** The gate before opening an address: a page of the project's own opens, another site by the policy. */
function gateAddress(session, url, run, over = {}) {
  return isOwnUrl(session, url) ? { kind: "allow" } : gateNavigation(url, { ...navigationContext(session, run), ...over });
}

/** An element as the gates see it: a form of the project's own page that sends to the project is not a site's. */
function gatedInfo(session, info, here) {
  return isOwnUrl(session, here) && (isWorkspaceUrl(here) || isOwnUrl(session, info.formAction)) ? { ...info, formAction: "" } : info;
}

/** Why the page of a server of the run that has ended is not used, or null. */
async function serverGone(session, url) {
  const { servers } = session.settings;
  if (!servers || (await servers.check(url)) || !withheld(url, session.settings)) return null;
  return session.serverOrigins.has(new URL(url).origin) ? serverGoneText(new URL(url).host, servers.startable) : null;
}

/** A page's links, with each search-result redirect's landing page too (`linkedPages`). */
function linkedPages(links) {
  return links.flatMap((link) =>
    redirectChain(link).flatMap((url) => {
      try {
        return [new URL(url).href];
      } catch {
        return [];
      }
    }),
  );
}

const title = (tab) => tab.page.title().catch(() => "");

/**
 * The page a tab shows, read for the model (`observe`).
 * @returns {Promise<object>}
 */
async function observe(session, tab, run, note, op = { op: "snapshot" }, rereads = 2) {
  if (tab.refused) return { ok: false, error: tab.refused.error };
  if (tab.pageError) {
    // The host only: an error is outside the untrusted-content fence, and a path is the page's words.
    return { ok: false, error: `${hostOfUrl(tab.pageError.url) || "The page"} could not be loaded (the site refused, needs a check the panel can't pass, or is unreachable).` };
  }
  const url = tabUrl(tab);
  if (!url) return { ok: false, error: "No web page is open. Use browser_navigate first." };
  const answer = await pageCall(session, tab, op);
  if (!answer.ok) return { ok: false, error: answer.error ?? "the page could not be read." };
  // A page that moved during the read is one nobody checked: its words and links stay out.
  if (tab.closed || tab.loading || tabUrl(tab) !== url) {
    const rewrote = !tab.closed && !tab.loading && siteOfUrl(tabUrl(tab)) === siteOfUrl(url);
    if (rereads > 0 && rewrote) return observe(session, tab, run, note, op, rereads - 1);
    return { ok: false, error: "the page changed while it was being read; take a snapshot again." };
  }
  const workspace = isWorkspaceUrl(url);
  // The agent can write the project's pages, so their links are not the user's.
  if (op.op === "snapshot" || op.op === "find") session.pageLinks = new Set(isOwnUrl(session, url) ? [] : linkedPages(answer.links ?? []));
  const joined = [note, answer.note].filter(Boolean).join(" ") || undefined;
  if (workspace) return { ok: true, file: workspacePathOfUrl(url), text: answer.text, note: joined };
  return { ok: true, url, title: await title(tab), text: answer.text, note: joined };
}

/** The page the tab shows now, before the model reads or acts on it (`stillAllowed`). */
async function stillAllowed(session, tab, run) {
  const url = tabUrl(tab);
  const host = siteOfUrl(url);
  if (!host || isWorkspaceUrl(url)) return null;
  const gone = await serverGone(session, url);
  if (gone) return gone;
  if (isOwnUrl(session, url)) return null;
  const away = withheld(url, session.settings);
  if (away) return away;
  const blocked = navigationBlocks(url, session.settings.policy, session.settings.permissions);
  if (blocked) return `The page is on ${host}, but ${blocked}. Use browser_navigate to go elsewhere.`;
  if (session.reachedHosts.has(host)) return null;
  const gate = gateAddress(session, url, run, { currentUrl: "" });
  const refused = await pass(gate, run);
  if (refused) return `The page is on ${host}. ${refused}`;
  admit(session, url, gate);
  return null;
}

/**
 * Where a navigation ended up, checked before the model reads it: a redirect or a script can land on a blocked
 * site, or on a new one the user never approved (`arrive`).
 */
async function arrive(session, tab, requested, op, run, since, note) {
  if (tab.refused) return { ok: false, error: tab.refused.error };
  if (tab.download) {
    const name = tab.download;
    tab.download = null;
    return { ok: true, url: tabUrl(tab), title: await title(tab), note: downloadNote(name) };
  }
  const url = tabUrl(tab);
  const host = siteOfUrl(url);
  if (session.settings.servers?.has(url)) session.serverOrigins.add(new URL(url).origin);
  if (url && !isOwnUrl(session, url)) {
    const away = withheld(url, session.settings);
    if (away) return { ok: false, error: away };
    const blocked = navigationBlocks(url, session.settings.policy, session.settings.permissions);
    if (blocked) return { ok: false, error: `The page went to ${host}, but ${blocked}. Go back.` };
    if (host && host !== siteOfUrl(requested) && !session.reachedHosts.has(host)) {
      const gate = gateAddress(session, url, run, { currentUrl: requested });
      const refused = await pass(gate, run);
      if (refused) return { ok: false, error: `The page went to ${host}. ${refused}` };
      admit(session, url, gate);
    }
    if (host) session.reachedHosts.add(host);
    session.history.unshift({ url, title: await title(tab), visitedAt: Date.now() });
  }
  if (url) record(session, op, url);
  // The last page's links don't vouch for addresses once the tab has moved.
  session.pageLinks = new Set();
  return observeLoaded(session, tab, run, since, note);
}

/** The page the tab shows once loaded, before the model reads it (`observeLoaded`). */
async function observeLoaded(session, tab, run, since, note) {
  const url = tabUrl(tab);
  if (url && !isOwnUrl(session, url) && tab.documentType && !/html/i.test(tab.documentType)) {
    return { ok: true, url, title: await title(tab), note: `${note ? `${note} ` : ""}This address is a file (${tab.documentType}), shown to the user; the browser tools can't read it. web_search with this url can.` };
  }
  if (url && !tab.pageError && !tab.refused && (await untilFilled(session, tab, since, run.signal))) {
    note = [note, "The page still had requests open when read; snapshot again if something is missing."].filter(Boolean).join(" ");
  }
  return observe(session, tab, run, note);
}

/** A tab for the agent to open an address in: its own, or a new one. */
async function agentTabFor(session) {
  if (session.agentTab && !session.agentTab.closed) return session.agentTab;
  const page = await session.context.newPage();
  const tab = adopt(session, page);
  moveRun(session, tab);
  return tab;
}

/**
 * Load an address in a tab and wait for it, as far as it loads: a download, which Playwright reports as a failed
 * navigation, is waited for, so its name is on the tab when the navigation's outcome is read.
 * @param {object} tab
 * @param {string} url
 * @param {string} [referer]
 */
async function goto(tab, url, referer) {
  tab.loading = true;
  let failure = null;
  await tab.page.goto(url, { waitUntil: "load", timeout: LOAD_TIMEOUT_MS, ...(referer ? { referer } : {}) }).catch((error) => {
    failure = error;
  });
  if (failure && /Download is starting/.test(String(failure.message)) && !tab.download && !tab.closed) {
    const download = await tab.page.waitForEvent("download", { timeout: 5_000 }).catch(() => null);
    if (download && !tab.download) tab.download = download.suggestedFilename();
  }
  if (!tab.closed) tab.loading = false;
}

async function open(session, url, signal) {
  const tab = await agentTabFor(session);
  await goto(tab, url);
  return signal?.aborted || tab.closed ? null : tab;
}

/** browser_navigate to an address (`navigateTo`): the gate, then the tab opens it. */
async function navigateTo(session, address, op, run) {
  const url = redirectChain(address).at(-1);
  const gate = gateAddress(session, url, run);
  const refused = await pass(gate, run);
  if (refused) return { ok: false, error: refused };
  admit(session, url, gate);
  const since = Date.now();
  const tab = await open(session, url, run.signal);
  if (!tab) return { ok: false, error: run.signal?.aborted ? STOPPED : CLOSED };
  return arrive(session, tab, url, op, run, since);
}

/** browser_navigate to a file of the environment (`openWorkspaceFile`). */
async function openWorkspaceFile(session, file, run) {
  const since = Date.now();
  const tab = await open(session, file.url, run.signal);
  if (!tab) return { ok: false, error: run.signal?.aborted ? STOPPED : CLOSED };
  return arrive(session, tab, file.url, "open_file", run, since, `Opened ${file.shown} from the workspace.`);
}

/** CSS pixels of the page for a point of the latest screenshot, or why they no longer apply (`pagePoint`). */
async function pagePoint(session, tab, x, y) {
  if (x === undefined || y === undefined) return null;
  const shot = tab.shot;
  if (!shot) return { x, y };
  if (tabUrl(tab) !== shot.url) return STALE_SHOT;
  const status = await pageCall(session, tab, { op: "status" });
  if (["width", "height", "scrollX", "scrollY", "scrolls", "doc"].some((key) => status[key] !== shot[key])) return STALE_SHOT;
  return { x: x * shot.scaleX, y: y * shot.scaleY };
}

async function onScreen(session, tab, ref, x, y, scroll = true) {
  const point = await pagePoint(session, tab, x, y);
  if (point) return point;
  const found = await pageCall(session, tab, { op: "locate", ref: ref ?? "", scroll });
  if (!found.ok) return found.error ?? `${ref} could not be found.`;
  if (found.x === undefined || found.y === undefined) return `${ref} is not on screen; scroll to it first.`;
  return { x: found.x, y: found.y };
}

async function unchanged(session, tab, point, hit, info) {
  const again = await pageCall(session, tab, { op: "describe", ref: "", ...point }).catch(() => null);
  return Boolean(again?.ok && again.hit === hit && JSON.stringify(again.info) === info);
}

async function afterward(session, tab, before, op, run, since, note) {
  const after = await settle(session, tab, before, since, run.signal);
  if (!after) return { ok: false, error: CLOSED };
  const now = tabUrl(after);
  if (now && now !== before) return arrive(session, after, before, op, run, since, note);
  return observe(session, after, run, note);
}

/** browser_move_mouse (`moveTo`). */
async function moveTo(session, tab, action, run, before) {
  const at = await onScreen(session, tab, action.ref, action.x, action.y);
  if (typeof at === "string") return { ok: false, error: at };
  const since = Date.now();
  await pageCall(session, tab, { op: "pointer", phase: "move", ...at });
  await tab.page.mouse.move(at.x, at.y);
  return afterward(session, tab, before, action.op, run, since);
}

/** The gates both ends of a drag pass, as clicks: a drop can delete, send, or buy too. */
async function passPointGates(session, info, before, run) {
  const permissions = permissionsFor(session, before);
  const gated = gatedInfo(session, info, before);
  let asked = false;
  for (const gate of [gateElement("click", gated, before, session.settings.policy, permissions), gateUnlabelled(info, before, permissions, session.opaqueHosts)]) {
    if (!gate) continue;
    asked ||= gate.kind === "ask";
    const refused = await pass(gate, run);
    if (refused) return { refused, asked };
    if (gate.kind === "ask" && gate.ask === "pointer") session.opaqueHosts.add(gate.host);
  }
  return { refused: null, asked };
}

/** A click at a point the gates let through: the mouse goes there, what is there is checked once more, and it is pressed. */
async function clickPoint(session, tab, point, hit, sig) {
  await tab.page.mouse.move(point.x, point.y);
  const checked = await pageCall(session, tab, { op: "click", ref: "", ...point, expect: hit, sig, directLinks: true });
  if (!checked.ok || checked.navigate) return checked;
  await pageCall(session, tab, { op: "own_tab", ms: OWN_TAB_MS });
  await tab.page.mouse.down();
  await sleep(TAP_MS);
  await tab.page.mouse.up();
  return checked;
}

/**
 * browser_scroll without a ref (`scrollPage`): the wheel turned over a point, the middle of the page unless one is
 * given, about a screen or the notches asked for. What is under the mouse decides what it does, as for a person: the
 * page or a panel scrolls, a map zooms.
 */
async function scrollBy(session, tab, action, run, before) {
  const status = await pageCall(session, tab, { op: "status" });
  const at = action.x === undefined ? { x: Math.round((status.width ?? 0) / 2), y: Math.round((status.height ?? 0) / 2) } : await pagePoint(session, tab, action.x, action.y);
  if (typeof at === "string") return { ok: false, error: at };
  const down = action.direction !== "up";
  const distance = action.notches ? action.notches * NOTCH_PX : Math.max(200, (status.height ?? 0) * 0.85);
  await tab.page.evaluate(WATCH_WHEEL).catch(() => null);
  const since = Date.now();
  await turnWheel(tab.page, at, down ? distance : -distance, () => Boolean(run.signal?.aborted) || tab.closed || tab.loading);
  const after = await settle(session, tab, before, since, run.signal);
  if (!after) return { ok: false, error: CLOSED };
  const untaken = await tab.page.evaluate(UNTAKEN_WHEEL).catch(() => false);
  const still = (await pageCall(session, tab, { op: "status" }).catch(() => null))?.scrolls === status.scrolls;
  return afterward(session, tab, before, action.op, run, since, untaken && still ? `Already at the ${down ? "bottom" : "top"}.` : undefined);
}

/** browser_press_key and browser_hold_key: the keys tapped, or held for the seconds asked for. */
async function pressKeys(session, tab, action, run, before) {
  const ms = action.seconds ? action.seconds * 1000 : TAP_MS;
  await pageCall(session, tab, { op: "own_tab", ms: ms + OWN_TAB_MS });
  const since = Date.now();
  await holdKeys(tab.page, action.keys, ms, () => Boolean(run.signal?.aborted) || tab.closed || tab.loading);
  if (run.signal?.aborted) return { ok: false, error: STOPPED };
  return afterward(session, tab, before, action.op, run, since);
}

/** browser_drag: pressed on one point, moved a frame at a time, released on the other (`dragBetween`). */
async function dragBetween(session, tab, action, run, before) {
  const { signal } = run;
  const scroll = Boolean(action.ref && action.toRef);
  const start = await onScreen(session, tab, action.ref, action.x, action.y, scroll);
  if (typeof start === "string") return { ok: false, error: start };
  const end = await onScreen(session, tab, action.toRef, action.toX, action.toY, scroll);
  if (typeof end === "string") return { ok: false, error: end };
  const from = scroll ? await onScreen(session, tab, action.ref, undefined, undefined, false) : start;
  if (typeof from === "string") return { ok: false, error: "the start and end don't fit on screen together; drag by x and y, or in shorter steps." };
  const hits = [];
  const sigs = [];
  const infos = [];
  const docs = [];
  const links = [];
  let asked = false;
  for (const point of [from, end]) {
    const described = await pageCall(session, tab, { op: "describe", ref: "", ...point });
    if (!described.ok || !described.info) return { ok: false, error: described.error ?? "nothing is at that point." };
    const gates = await passPointGates(session, described.info, before, run);
    if (gates.refused) return { ok: false, error: gates.refused };
    asked ||= gates.asked;
    hits.push(described.hit ?? "");
    sigs.push(described.sig ?? "");
    infos.push(JSON.stringify(described.info));
    docs.push(described.doc ?? "");
    links.push(described.info.href);
  }
  // Pressed and released on one link, a real mouse follows it, which only a click is gated for.
  if (links[0] && links[0] === links[1]) return { ok: false, error: LINK_DRAG };
  if (signal?.aborted) return { ok: false, error: STOPPED };
  if (asked && !(await unchanged(session, tab, from, hits[0], infos[0]))) return { ok: false, error: CHANGED_UNDER_POINT };
  // A handler can navigate mid-drag: the rest must not act on a page nobody gated.
  const doc = docs[0];
  const sameTab = () => !tab.closed && !tab.loading && tabUrl(tab) === before;
  const { mouse } = tab.page;
  const since = Date.now();
  await mouse.move(from.x, from.y);
  const down = await pageCall(session, tab, { op: "pointer", phase: "down", ...from, expect: hits[0], sig: sigs[0] });
  if (!down.ok) return { ok: false, error: down.error };
  await mouse.down();
  // Paced like a hand: pages often take one move per frame, or wait for a distance before a drag starts.
  const steps = Math.min(25, Math.max(5, Math.round(Math.hypot(end.x - from.x, end.y - from.y) / DRAG_STEP_PX)));
  let at = from;
  let sent = performance.now();
  for (let step = 1; step <= steps && !signal?.aborted; step++) {
    await sleep(Math.max(0, DRAG_FRAME_MS - (performance.now() - sent)));
    if (!sameTab()) break;
    sent = performance.now();
    // The last step lands on `end` exactly: interpolated floats can miss it by an ulp.
    const next = step === steps ? end : { x: from.x + ((end.x - from.x) * step) / steps, y: from.y + ((end.y - from.y) * step) / steps };
    if (session.settings.cursor) await pageCall(session, tab, { op: "pointer", phase: "move", ...next }).catch(() => null);
    await mouse.move(next.x, next.y);
    at = next;
  }
  // Escape ends a drag that listens for it; the button is let go where it was pressed.
  const cancel = async (error) => {
    await tab.page.keyboard.press("Escape").catch(() => {});
    await mouse.move(from.x, from.y).catch(() => {});
    await mouse.up().catch(() => {});
    return { ok: false, error };
  };
  // A new document only has the button let go, which presses nothing there; the same one (a hash or pushState move)
  // has its drag cancelled.
  const left = async (current) => {
    const error = "the page changed during the drag, so it was not finished; take a snapshot.";
    const now = current ?? (await pageCall(session, tab, { op: "status" }).catch(() => null))?.doc;
    if (doc && now === doc) return cancel(error);
    await mouse.up().catch(() => {});
    return { ok: false, error };
  };
  if (signal?.aborted) return cancel(STOPPED);
  if (!doc || !sameTab()) return left();
  // Drop zones can appear or relabel once a drag starts: re-ask unless the end is unchanged.
  const target = await pageCall(session, tab, { op: "describe", ref: "", ...end }).catch(() => null);
  if (target?.doc !== doc) return left(target?.doc);
  if (at.x !== end.x || at.y !== end.y) return cancel("the drag stopped short; take a snapshot to see where things are.");
  if (!target?.ok || !target.info) return cancel(target?.error ?? "nothing is at the drag's end.");
  if (target.hit !== hits[1] || JSON.stringify(target.info) !== infos[1]) {
    const gates = await passPointGates(session, target.info, before, run);
    if (gates.refused) return cancel(gates.refused);
    const again = await pageCall(session, tab, { op: "describe", ref: "", ...end }).catch(() => null);
    if (!sameTab() || again?.doc !== doc) return left(again?.doc);
    if (!again?.ok || again.hit !== target.hit || JSON.stringify(again.info) !== JSON.stringify(target.info)) return cancel(CHANGED_UNDER_POINT);
  }
  if (signal?.aborted) return cancel(STOPPED);
  const up = await pageCall(session, tab, { op: "pointer", phase: "up", ...end, expect: target.hit ?? "", sig: target.sig ?? "" });
  if (!up.ok) return cancel(up.error ?? CHANGED_UNDER_POINT);
  await pageCall(session, tab, { op: "own_tab", ms: OWN_TAB_MS });
  await mouse.up();
  return afterward(session, tab, before, action.op, run, since);
}

/**
 * The expression that runs an approved script as the page agent's `run`, spliced past the page's CSP as Studio's
 * native views do; the script's syntax errors make the whole expression fail, which reads as "did not run".
 * @param {string} id
 * @param {string} doc
 * @param {string} script
 * @returns {string}
 */
export function scriptExpression(id, doc, script) {
  return `(() => { const agent = window[Symbol.for("unsloth.agent")]; if (!agent) return { installed: false }; return { installed: true, result: agent.evaluate(${JSON.stringify(id)}, ${JSON.stringify(doc)}, async () => {\n${script}\n}) }; })()`;
}

/**
 * What the model reads when browser_evaluate's page changed before the script ran: the user is named only when the
 * user was asked, since a script that runs without asking was waited on by nobody.
 * @param {boolean} asked  whether the user was asked about the script
 * @param {boolean} [unclear]  whether the script may instead have a syntax error
 * @returns {string}
 */
export function scriptChangedText(asked, unclear = false) {
  const when = asked ? "while the user was asked" : "before it ran";
  if (unclear) return `the script did not run: the page changed ${when}, or it has a syntax error.`;
  return asked ? "the page changed while the user was asked, so the script did not run; take a snapshot." : "the page changed before the script ran, so it did not run; take a snapshot.";
}

/**
 * browser_evaluate (`runScript`): on a site's page, shown to the user verbatim and asked about unless the site's rule
 * allows scripts; in a page of the project's own, the agent's work, run without asking when `browserFileScripts`
 * allows it and refused otherwise.
 */
async function runScript(session, tab, action, run, before) {
  const { signal } = run;
  const script = action.script ?? "";
  if (!script.trim()) return { ok: false, error: "the script is empty." };
  const gate = isOwnUrl(session, before) ? gateFileScript(session.settings.fileScripts) : gateScript(before, session.settings.permissions, script);
  if (gate.kind === "block") return { ok: false, error: gate.reason };
  // The document the user sees as they approve: a reload or a page at the same address is another one.
  const doc = (await pageCall(session, tab, { op: "status" })).doc;
  if (!doc) return { ok: false, error: "the page is not answering; take a snapshot." };
  // A script answer is never kept for the site: each script is asked about.
  const refused = await pass(gate, run, false);
  if (refused) return { ok: false, error: refused };
  if (signal?.aborted) return { ok: false, error: STOPPED };
  const asked = gate.kind === "ask";
  if (tab.closed || tab.loading || tabUrl(tab) !== before) return { ok: false, error: scriptChangedText(asked) };
  const since = Date.now();
  const id = `s${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const reply = await tab.page.evaluate(scriptExpression(id, doc, script)).catch(() => null);
  if (reply && !reply.installed) return { ok: false, error: scriptChangedText(asked) };
  const started = reply ? checkedAnswer(reply.result) : null;
  if (!started) return { ok: false, error: scriptChangedText(asked, true) };
  if (!started.ok) return { ok: false, error: started.error };
  let outcome = `Still running after ${SCRIPT_WAIT_MS / 1000} s; its result is lost.`;
  const until = Date.now() + SCRIPT_WAIT_MS;
  while (Date.now() < until) {
    if (signal?.aborted) return { ok: false, error: STOPPED };
    if (tab.closed || tab.loading || tabUrl(tab) !== before) {
      outcome = "The page moved on before the script finished.";
      break;
    }
    const answer = await pageCall(session, tab, { op: "evaluated", id });
    if (!answer.ok) return { ok: false, error: answer.error };
    if (!answer.pending) {
      outcome = answer.text ?? "";
      break;
    }
    await sleep(100);
  }
  const after = await settle(session, tab, before, since, signal);
  if (!after) return { ok: false, error: CLOSED };
  const now = tabUrl(after);
  if (now && now !== before) return arrive(session, after, before, action.op, run, since, outcome.slice(0, 900));
  if (isWorkspaceUrl(now)) return { ok: true, file: workspacePathOfUrl(now), text: outcome };
  return { ok: true, url: now, title: await title(after), text: outcome };
}

/** browser_screenshot: the visible page as a PNG, secret fields masked, its point scale kept for later x and y. */
async function screenshot(session, tab) {
  const url = tabUrl(tab);
  const masked = await pageCall(session, tab, { op: "mask", on: true }).catch(() => null);
  if (!masked?.ok) return { ok: false, error: "the page could not be prepared for a screenshot; use browser_snapshot." };
  let png = null;
  try {
    await sleep(100);
    png = await tab.page.screenshot({ type: "png", scale: "css", timeout: 10_000 }).catch(() => null);
  } finally {
    await pageCall(session, tab, { op: "mask", on: false }).catch(() => null);
  }
  if (!png) return { ok: false, error: "the screenshot failed." };
  // A page that moved during the capture is one nobody checked or masked: no picture of it.
  if (tab.closed || tab.loading || tabUrl(tab) !== url) return { ok: false, error: "the page changed while the screenshot was taken; take a snapshot first." };
  const [width, height] = pngSize(png) ?? [masked.width ?? 1, masked.height ?? 1];
  const cssWidth = masked.width || width;
  const cssHeight = masked.height || height;
  tab.shot = { url, width: masked.width, height: masked.height, scrollX: masked.scrollX, scrollY: masked.scrollY, scrolls: masked.scrolls, doc: masked.doc, scaleX: cssWidth / width, scaleY: cssHeight / height };
  const workspace = isWorkspaceUrl(url);
  return { ok: true, ...(workspace ? { file: workspacePathOfUrl(url) } : { url, title: await title(tab) }), image: png, width, height };
}

/** browser_history: the pages the agent's browser opened, by `browserHistory` (`readHistory`). */
async function readHistory(session, action, run) {
  const gate = gateHistory(session.settings.history, action.query ?? "");
  if (gate.kind === "block") return { ok: false, error: gate.reason };
  if (gate.kind === "ask") {
    const answer = await run.ask(gate, true);
    if (answer === "unanswered") return { ok: false, error: unansweredText("history", "") };
    if (answer !== "allowed") return { ok: false, error: HISTORY_DECLINED };
  }
  const terms = (action.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const visits = session.history.filter((visit) => terms.every((term) => `${visit.title} ${visit.url}`.toLowerCase().includes(term))).slice(0, action.limit ?? 20);
  const when = (at) => new Date(at).toISOString().slice(0, 16).replace("T", " ");
  const lines = visits.map((visit) => `${when(visit.visitedAt)}  ${visit.title || "(untitled)"}  ${visit.url}`);
  return { ok: true, text: lines.length ? lines.join("\n") : "No pages in the browsing history match." };
}

/** browser_tabs: the agent's tabs by site alone, a title being browsing history, or a switch to one (`listTabs`). */
async function listTabs(session, action) {
  const { tabs } = session;
  const where = (tab) => `a web page on ${hostOfUrl(tabUrl(tab)) || "this computer"}`;
  if (action.tab !== undefined) {
    const tab = tabs[action.tab - 1];
    if (!tab) return { ok: false, error: `There is no tab ${action.tab}; browser_tabs lists them.` };
    if (!tabUrl(tab)) return { ok: false, error: "That tab has no page or file in it." };
    if (session.agentTab !== tab) moveRun(session, tab);
    await tab.page.bringToFront().catch(() => {});
    if (isWorkspaceUrl(tabUrl(tab))) return { ok: true, file: workspacePathOfUrl(tabUrl(tab)), note: `Switched to tab ${action.tab}. Its preview works as a page: browser_snapshot, browser_click and browser_type act in it.` };
    return { ok: true, note: `Switched to tab ${action.tab}, ${where(tab)}. browser_snapshot reads it.` };
  }
  const rows = tabs.map((tab, index) => {
    const url = tabUrl(tab);
    const what = isWorkspaceUrl(url) ? `File: ${workspacePathOfUrl(url)}` : url ? `Web page on ${hostOfUrl(url) || "this computer"}` : "New tab";
    return `${index + 1}. ${what}${tab === session.agentTab ? " (the agent's tab)" : ""}`;
  });
  return { ok: true, text: rows.join("\n") || "No tabs are open.", note: rows.length ? "browser_tabs with tab switches to one." : undefined };
}

/** browser_navigate back, forward, or reload: the destination is gated before the tab moves. */
async function moveInHistory(session, tab, action, run, before) {
  const { op } = action;
  const step = op === "back" ? -1 : op === "forward" ? 1 : 0;
  if (op !== "reload") {
    const canGo = await tab.page.evaluate((back) => (back ? navigation.canGoBack : navigation.canGoForward), op === "back").catch(() => true);
    if (!canGo) {
      const refused = await stillAllowed(session, tab, run);
      if (refused) return { ok: false, error: refused };
      return observe(session, tab, run, `There is no ${op === "back" ? "previous" : "next"} page in this tab's history; this is still the same page.`);
    }
  }
  const destination = op === "reload" ? before : (session.trail[session.at] === before && session.trail[session.at + step]) || "";
  if (destination) {
    const gone = await serverGone(session, destination);
    if (gone) return { ok: false, error: gone };
    const own = isOwnUrl(session, destination);
    const blocked = own ? null : navigationBlocks(destination, session.settings.policy, session.settings.permissions);
    const gate = blocked
      ? { kind: "block", reason: blocked }
      : siteOfUrl(destination) === siteOfUrl(before) && session.reachedHosts.has(siteOfUrl(before))
        ? { kind: "allow" }
        : gateAddress(session, destination, run);
    const refused = await pass(gate, run);
    if (refused) return { ok: false, error: refused };
    admit(session, destination, gate);
  } else {
    // History from before the agent's own moves: where it leads is unknown, and not kept by an always answer.
    const where = op === "back" ? "the previous page" : "the next page";
    const refused = await pass({ kind: "ask", ask: "open", host: where, name: "", detail: "", prompt: `Open ${where}?` }, run, false);
    if (refused) return { ok: false, error: refused };
  }
  const since = Date.now();
  const options = { waitUntil: "load", timeout: LOAD_TIMEOUT_MS };
  const move = op === "back" ? tab.page.goBack(options) : op === "forward" ? tab.page.goForward(options) : tab.page.reload(options);
  await move.catch(() => {});
  if (tab.closed) return { ok: false, error: CLOSED };
  tab.loading = false;
  return arrive(session, tab, before, op, run, since);
}

/**
 * Do one action in the agent's browser (`perform`).
 * @param {object} session
 * @param {Record<string, any>} action  as request.mjs `validatedRequest` gives it; `open_file` carries `file: { url, shown }`
 * @param {Run} run
 * @returns {Promise<{ ok: boolean, error?: string, url?: string, title?: string, file?: string, note?: string, text?: string, image?: Buffer, width?: number, height?: number }>}
 */
export async function perform(session, action, run) {
  const { signal } = run;
  if (signal?.aborted) return { ok: false, error: "the action expired before it could run." };
  if (action.op === "navigate") return navigateTo(session, action.url, action.op, run);
  if (action.op === "open_file") return openWorkspaceFile(session, action.file, run);
  if (action.op === "history") return readHistory(session, action, run);
  if (action.op === "tabs") return listTabs(session, action);

  const tab = session.agentTab && !session.agentTab.closed ? session.agentTab : null;
  if (!tab) return { ok: false, error: NO_PAGE };
  const ready = tab.loading ? await waitForLoad(tab, signal) : tab;
  if (!ready) return { ok: false, error: CLOSED };
  const before = tabUrl(ready);
  if (action.op === "back" || action.op === "forward" || action.op === "reload") return moveInHistory(session, ready, action, run, before);

  const here = before;
  const moved = await stillAllowed(session, ready, run);
  if (moved) return { ok: false, error: moved };
  if (!here && action.op !== "snapshot" && action.op !== "find") return { ok: false, error: "No web page is open. Use browser_navigate first." };

  switch (action.op) {
    case "snapshot":
      return observe(session, ready, run, undefined, { op: "snapshot", fullPage: action.fullPage, ...(action.ref ? { ref: action.ref } : {}) });
    case "find":
      return observe(session, ready, run, undefined, { op: "find", query: action.query ?? "" });
    case "scroll": {
      if (!action.ref) return scrollBy(session, ready, action, run, here);
      const since = Date.now();
      const scrolled = await pageCall(session, ready, { op: "scroll", ref: action.ref });
      if (!scrolled.ok) return { ok: false, error: scrolled.error };
      return afterward(session, ready, here, action.op, run, since, scrolled.note);
    }
    case "screenshot":
      return screenshot(session, ready);
    case "move":
      return moveTo(session, ready, action, run, here);
    case "drag":
      return dragBetween(session, ready, action, run, here);
    case "evaluate":
      return runScript(session, ready, action, run, here);
  }

  // Acting on an element: what it is decides whether the user is asked first.
  const ref = action.ref ?? "";
  const point = action.op === "click" ? await pagePoint(session, ready, action.x, action.y) : null;
  if (typeof point === "string") return { ok: false, error: point };
  const described = await pageCall(session, ready, { op: "describe", ref, ...point, ...(action.op === "select" ? { value: action.value ?? "" } : {}) });
  if (!described.ok || !described.info) return { ok: false, error: described.error ?? (point ? "nothing is at that point." : `${ref} could not be found.`) };
  const { info } = described;
  // Where a link or a form leads may be another of the run's servers, which the gates below ask about.
  for (const url of [info.href, info.formAction]) await session.settings.servers?.check(url);
  const inFile = isWorkspaceUrl(here);
  const gated = gatedInfo(session, info, here);
  const { policy } = session.settings;
  const permissions = permissionsFor(session, here);
  const gates = [];
  if (action.op === "click" || action.op === "type") gates.push(gateElement(action.op, gated, here, policy, permissions));
  const opaque = point ? gateUnlabelled(info, here, permissions, session.opaqueHosts) : null;
  if (opaque) gates.push(opaque);
  if (action.op === "select") {
    // The option the page will select: its value can differ from the label the user sees.
    const chosen = info.role === "combobox" ? { ...gated, name: info.option || action.value || "" } : gated;
    // A card-expiry or other secret dropdown is the user's to fill, as its text field would be.
    if (info.tag === "select" || info.role === "combobox") gates.push(gateElement("type", gated, here, policy, permissions));
    gates.push(gateElement("select", chosen, here, policy, permissions));
  }
  const pressed = action.op === "press" ? action.keys : [];
  if (pressed.length && /^i?frame$/.test(info.tag)) return { ok: false, error: KEYBOARD_IN_FRAME };
  // Which option a key would choose is not known before it does, so it could not be gated.
  if (pressed.length && info.tag === "select" && pressed.some((key) => key !== "Tab" && key !== "Escape" && !MODIFIERS.includes(key))) return { ok: false, error: KEY_ON_SELECT };
  // Enter or Space on a focused button or link is a click on it, so it asks what a click would.
  const activates = pressed.includes("Enter") || pressed.includes("Space");
  if (inFile && activates && info.role === "link") return { ok: false, error: "click the link instead of pressing a key on it." };
  if (activates && !TEXT_ROLES.has(info.role)) gates.push(gateElement("click", gated, here, policy, permissions));
  // Deleting is editing: a password or card field the agent can't type into it can't empty either.
  // A letter, a digit or a sign writes in a field, and elsewhere it is an app's shortcut that nothing names, as a
  // point of a canvas is; so is a function key.
  const writes = pressed.some((key) => key.length === 1 || key === "Space");
  if (writes) gates.push(gateElement("type", gated, here, policy, permissions));
  const shortcut = pressed.some((key) => key.length === 1 || FUNCTION_KEYS.includes(key)) && !TEXT_ROLES.has(info.role) ? gateUnlabelled({ role: "element", name: "", href: "", tag: `key ${pressed.join("+")}` }, here, permissions, session.opaqueHosts) : null;
  if (shortcut) gates.push(shortcut);
  if (pressed.includes("Backspace") || pressed.includes("Delete")) {
    gates.push(gateElement("type", gated, here, policy, permissions));
    // Outside a text field it is an app's delete shortcut, asked like a Delete button.
    if (!TEXT_ROLES.has(info.role)) gates.push(gateElement("click", { ...gated, name: `delete key on ${info.name || info.role}` }, here, policy, permissions));
  }
  // Enter in a field sends its form, so it is held to what a submit button would be.
  const submits = (action.op === "type" && action.submit) || (pressed.includes("Enter") && TEXT_ROLES.has(info.role)) || ((action.op === "click" || activates) && info.submits);
  // A link Enter follows is gated before it loads; a click's link comes back as `navigate` and is gated below.
  const followsLink = !inFile && /^https?:/i.test(info.href) && info.href.split("#")[0] !== here.split("#")[0] && activates && info.role === "link";
  const linkEnd = followsLink ? redirectChain(info.href).at(-1) : "";
  const linkGate = followsLink ? gateAddress(session, linkEnd, run) : null;
  if (linkGate) gates.push(linkGate);
  const wrappers = followsLink ? redirectChain(info.href).slice(0, -1) : [];
  const wrapperGates = wrappers.map((url) => gateAddress(session, url, run));
  gates.push(...wrapperGates);
  // A form sending to another site carries what was typed there: a new site asks, as a navigation would.
  const formAction = submits && gated.formAction ? gated.formAction : "";
  const formGate = formAction && siteOfUrl(formAction) !== siteOfUrl(here) ? gateAddress(session, formAction, run) : null;
  if (formAction) {
    // A submit button's own click gate already asks what a submit would.
    if (!info.submits) gates.push(gateElement("submit", info, here, policy, permissions));
    if (formGate) gates.push(formGate);
  }
  for (const gate of gates) {
    const refused = await pass(gate, run);
    if (refused) return { ok: false, error: refused };
  }
  if (signal?.aborted) return { ok: false, error: STOPPED };
  for (const gate of [opaque, shortcut]) if (gate) session.opaqueHosts.add(gate.host);
  // A point's control can be relabelled or rewired around the same leaf while the user decides.
  if (point && gates.some((gate) => gate.kind === "ask")) {
    if (!(await unchanged(session, ready, point, described.hit ?? "", JSON.stringify(info)))) return { ok: false, error: CHANGED_UNDER_POINT };
    if (signal?.aborted) return { ok: false, error: STOPPED };
  }
  if (formGate) admit(session, formAction, formGate);
  if (linkGate) admit(session, linkEnd, linkGate);
  wrappers.forEach((url, index) => admit(session, url, wrapperGates[index]));

  // Before the action goes out, after any question: a request its handler starts at once is the action's too.
  const since = Date.now();
  let note;
  if (action.op === "click") {
    const clicked = point ? await clickPoint(session, ready, point, described.hit ?? "", described.sig ?? "") : await pageCall(session, ready, { op: "click", ref, directLinks: true });
    if (!clicked.ok) return { ok: false, error: clicked.error };
    if (clicked.navigate) {
      const pressedAt = Date.now();
      // A link: opened in this tab, under the same rules as any other address. Its href is read now, so it may
      // not be one the last snapshot listed.
      const end = redirectChain(clicked.navigate).at(-1);
      await session.settings.servers?.check(end);
      const gate = gateAddress(session, end, run);
      const refused = await pass(gate, run);
      if (refused) return { ok: false, error: refused };
      admit(session, end, gate);
      // The page goes the moment the tab navigates, taking the cursor with it: let its press show first.
      if (session.settings.cursor) await sleep(Math.max(0, LINK_PRESS_MS - (Date.now() - pressedAt)));
      if (signal?.aborted) return { ok: false, error: STOPPED };
      const sent = Date.now();
      await goto(ready, end, here);
      if (ready.closed) return { ok: false, error: CLOSED };
      return arrive(session, ready, end, action.op, run, sent);
    }
    note = clicked.note;
  } else if (action.op === "type") {
    const typed = await pageCall(session, ready, { op: "type", ref, text: action.text ?? "", submit: action.submit === true });
    if (!typed.ok) return { ok: false, error: typed.error };
    note = typed.note;
  } else if (action.op === "select") {
    const chosen = await pageCall(session, ready, { op: "select", ref, value: action.value ?? "" });
    if (!chosen.ok) return { ok: false, error: chosen.error };
    note = chosen.note;
  } else if (action.op === "press") {
    return pressKeys(session, ready, action, run, here);
  } else {
    return { ok: false, error: `unknown browser action ${action.op}.` };
  }
  return afterward(session, ready, here, action.op, run, since, note);
}

/**
 * Run an action after the session's earlier ones: one agent's actions never overlap (executor.ts `runBrowserAction`).
 * A failure the page or Playwright throws becomes the action's error.
 * @param {object} session
 * @param {Record<string, any>} action
 * @param {Run} run
 * @returns {Promise<object>}
 */
export function runAction(session, action, run) {
  const next = session.queue.then(async () => {
    try {
      return await perform(session, action, run);
    } catch (error) {
      // The first line only: Playwright's messages go on with a call log.
      return { ok: false, error: (error instanceof Error ? error.message : String(error)).split("\n")[0] };
    }
  });
  session.queue = next.catch(() => undefined);
  return next;
}
