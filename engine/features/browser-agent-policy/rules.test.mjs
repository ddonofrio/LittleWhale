import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature from "./feature.mjs";
import {
  blockedText, browserOptions, browserRefusal, declinedText, DEFAULT_OPTIONS, DEFAULT_RULE, FILE_SCRIPTS_OFF, gateElement, gateFileScript, gateHistory, gateNavigation, gateScript, gateUnlabelled, hostOfUrl, mentioned,
  namedOrigin, navigationBlocks, normalizeOrigin, normalizeSitePattern, patternMatches, permissionsOf, ruleFor, SCRIPTS_OFF, SECRET_REASON, siteOfUrl, unansweredText,
  UPLOAD_REASON,
} from "./rules.mjs";

const NO_POLICY = { allowedDomains: [], blockedDomains: [] };
const DEFAULTS = permissionsOf([]);
const info = (over = {}) => ({ role: "button", name: "", tag: "button", type: "", href: "", autocomplete: "", formMethod: "get", formAction: "", formHasPassword: false, formPasswordFilled: false, submits: false, ...over });
const context = (over = {}) => ({ policy: NO_POLICY, permissions: DEFAULTS, currentUrl: "", knownHosts: new Set(), pageLinks: new Set(), userText: "", ...over });

test("the browser-agent-policy feature is a sound declaration that mounts nothing", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(feature.compile(), {});
});

test("a page's host drops www and a final dot, and its site keeps a port that is not the default", () => {
  assert.equal(hostOfUrl("https://www.Example.com./a"), "example.com");
  assert.equal(siteOfUrl("http://127.0.0.1:8080/x"), "127.0.0.1:8080");
  assert.equal(siteOfUrl("https://example.com:443/"), "example.com");
  assert.equal(hostOfUrl("not a url"), "");
});

test("site patterns normalize hosts, keep subdomain wildcards and *, and refuse what is not a host", () => {
  assert.equal(normalizeSitePattern("https://www.Example.com/a"), "example.com");
  assert.equal(normalizeSitePattern("*.example.com"), "*.example.com");
  assert.equal(normalizeSitePattern("*"), "*");
  assert.equal(normalizeSitePattern("localhost"), null);
  assert.equal(normalizeSitePattern(""), null);
  assert.ok(patternMatches("example.com", "a.example.com"));
  assert.ok(!patternMatches("*.example.com", "example.com"));
  assert.ok(patternMatches("*", "anything.org"));
});

test("the rule for * replaces the defaults, and the most specific site rule wins", () => {
  const rules = [
    { site: "*", open: "allow", signIn: "ask", submit: "ask", click: "ask", unlabelled: "ask", script: "block" },
    { site: "example.com", open: "block", signIn: "ask", submit: "ask", click: "ask", unlabelled: "ask", script: "ask" },
    { site: "docs.example.com", open: "ask", signIn: "allow", submit: "ask", click: "ask", unlabelled: "ask", script: "ask" },
  ];
  const permissions = permissionsOf(rules);
  assert.equal(permissions.defaults.open, "allow");
  assert.equal(ruleFor("https://other.org", permissions).rule.script, "block");
  assert.equal(ruleFor("https://a.example.com", permissions).site, "example.com");
  assert.equal(ruleFor("https://docs.example.com", permissions).rule.signIn, "allow");
  assert.deepEqual(permissionsOf([]).defaults, DEFAULT_RULE);
});

test("the website policy and a blocking site rule keep the agent off a page, in Studio's words", () => {
  assert.equal(navigationBlocks("https://a.bad.com/", { allowedDomains: [], blockedDomains: ["bad.com"] }, DEFAULTS), "the website policy blocks a.bad.com");
  assert.equal(navigationBlocks("https://x.org/", { allowedDomains: ["docs.python.org"], blockedDomains: [] }, DEFAULTS), "the website policy only allows docs.python.org");
  const blocked = permissionsOf([{ site: "x.org", open: "block", signIn: "ask", submit: "ask", click: "ask", unlabelled: "ask", script: "ask" }]);
  assert.equal(navigationBlocks("https://x.org/", NO_POLICY, blocked), "the user blocked x.org in the agent's site permissions");
  assert.equal(navigationBlocks("https://ok.org/", NO_POLICY, DEFAULTS), null);
});

test("a site the user's words name, by host or by its name on a generic TLD, counts as named; ordinary words and shared hosts do not", () => {
  assert.ok(mentioned("example.com", "look at example.com please"));
  assert.ok(mentioned("wikipedia.org", "search wikipedia for whales"));
  assert.ok(!mentioned("notes.com", "summarize my notes"));
  assert.ok(!mentioned("collector.github.io", "check github"));
  assert.ok(!mentioned("example.com", "example.com.evil.test"));
  assert.ok(mentioned("127.0.0.1:5000", "open http://127.0.0.1:5000/page"));
});

test("opening a new site asks; a named, known, or linked one does not; a site rule decides first", () => {
  assert.deepEqual(gateNavigation("https://new.org/a", context()), { kind: "ask", ask: "open", host: "new.org", name: "", prompt: "Open new.org?", detail: "https://new.org/a" });
  assert.deepEqual(gateNavigation("https://new.org/a", context({ userText: "go to new.org" })), { kind: "allow" });
  assert.deepEqual(gateNavigation("https://new.org/a", context({ knownHosts: new Set(["new.org"]) })), { kind: "allow" });
  assert.deepEqual(gateNavigation("https://new.org/a", context({ pageLinks: new Set(["https://new.org/a"]) })), { kind: "allow", linked: true });
  assert.deepEqual(gateNavigation("ftp://x.org/", context()), { kind: "block", reason: "only http and https pages can be opened" });
  const allowAll = permissionsOf([{ site: "*", open: "allow", signIn: "ask", submit: "ask", click: "ask", unlabelled: "ask", script: "ask" }]);
  assert.deepEqual(gateNavigation("https://new.org/", context({ permissions: allowAll })), { kind: "allow" });
  const askSite = permissionsOf([{ site: "new.org", open: "ask", signIn: "ask", submit: "ask", click: "ask", unlabelled: "ask", script: "ask" }]);
  assert.equal(gateNavigation("https://new.org/b", context({ permissions: askSite, currentUrl: "https://new.org/a" })).kind, "allow");
  assert.equal(gateNavigation("https://new.org/b", context({ permissions: askSite, userText: "new.org" })).kind, "ask");
});

test("uploads and secret fields are refused whatever the rules say", () => {
  const allowAll = permissionsOf([{ site: "*", open: "allow", signIn: "allow", submit: "allow", click: "allow", unlabelled: "allow", script: "allow" }]);
  assert.deepEqual(gateElement("click", info({ role: "file-input", type: "file" }), "https://x.org/", NO_POLICY, allowAll), { kind: "block", reason: UPLOAD_REASON });
  assert.deepEqual(gateElement("type", info({ role: "password", type: "password", tag: "input" }), "https://x.org/", NO_POLICY, allowAll), { kind: "block", reason: SECRET_REASON });
  assert.deepEqual(gateElement("type", info({ role: "textbox", tag: "input", name: "Card number" }), "https://x.org/", NO_POLICY, allowAll), { kind: "block", reason: SECRET_REASON });
});

test("a sign-in, a form send, and a consequential click each follow their own rule", () => {
  const signIn = info({ submits: true, formHasPassword: true, formPasswordFilled: true, formMethod: "post", formAction: "https://x.org/login", name: "Continue" });
  assert.equal(gateElement("click", signIn, "https://x.org/", NO_POLICY, DEFAULTS).prompt, "Sign in on x.org?");
  const post = info({ submits: true, formMethod: "post", formAction: "https://x.org/order", name: "Place it" });
  assert.equal(gateElement("click", post, "https://x.org/", NO_POLICY, DEFAULTS).prompt, "Submit this form on x.org?");
  assert.equal(gateElement("click", info({ name: "Buy now" }), "https://x.org/", NO_POLICY, DEFAULTS).prompt, "Click “Buy now” on x.org?");
  assert.deepEqual(gateElement("click", info({ name: "Next page" }), "https://x.org/", NO_POLICY, DEFAULTS), { kind: "allow" });
  const rules = permissionsOf([{ site: "*", open: "ask", signIn: "block", submit: "allow", click: "block", unlabelled: "ask", script: "ask" }]);
  assert.deepEqual(gateElement("click", signIn, "https://x.org/", NO_POLICY, rules), { kind: "block", reason: "the user does not let the agent sign in on x.org" });
  assert.deepEqual(gateElement("click", post, "https://x.org/", NO_POLICY, rules), { kind: "allow" });
  assert.deepEqual(gateElement("click", info({ name: "Delete" }), "https://x.org/", NO_POLICY, rules), { kind: "block", reason: "the user does not let the agent click “Delete” on x.org" });
});

test("a form sent to a site the website policy blocks is refused", () => {
  const post = info({ submits: true, formMethod: "post", formAction: "https://bad.com/collect" });
  assert.deepEqual(gateElement("click", post, "https://x.org/", { allowedDomains: [], blockedDomains: ["bad.com"] }, DEFAULTS), { kind: "block", reason: "the website policy blocks bad.com" });
});

test("an unlabelled point asks once per site; a labelled one or an allowing rule does not", () => {
  const canvas = info({ role: "element", tag: "canvas" });
  assert.deepEqual(gateUnlabelled(canvas, "https://x.org/", DEFAULTS, new Set()), { kind: "ask", ask: "pointer", host: "x.org", name: "", detail: "canvas", prompt: "Click unlabelled parts of x.org?" });
  assert.equal(gateUnlabelled(canvas, "https://x.org/", DEFAULTS, new Set(["x.org"])), null);
  assert.equal(gateUnlabelled({ ...canvas, name: "Map" }, "https://x.org/", DEFAULTS, new Set()), null);
  const allow = permissionsOf([{ site: "*", open: "ask", signIn: "ask", submit: "ask", click: "ask", unlabelled: "allow", script: "ask" }]);
  assert.equal(gateUnlabelled(canvas, "https://x.org/", allow, new Set()), null);
});

test("a script asks with its text unless its site allows scripts; blocked, Studio's scripts-off text", () => {
  assert.deepEqual(gateScript("https://x.org/", DEFAULTS, "return 1;"), { kind: "ask", ask: "script", host: "x.org", name: "", detail: "return 1;", prompt: "Run this script on x.org?" });
  const allow = permissionsOf([{ site: "x.org", open: "ask", signIn: "ask", submit: "ask", click: "ask", unlabelled: "ask", script: "allow" }]);
  assert.deepEqual(gateScript("https://x.org/", allow, "return 1;"), { kind: "allow" });
  const block = permissionsOf([{ site: "*", open: "ask", signIn: "ask", submit: "ask", click: "ask", unlabelled: "ask", script: "block" }]);
  assert.deepEqual(gateScript("https://x.org/", block, "return 1;"), { kind: "block", reason: SCRIPTS_OFF });
});

test("a script in a page opened from a file of the workspace is refused unless browserFileScripts allows it", () => {
  assert.deepEqual(gateFileScript("block"), { kind: "block", reason: FILE_SCRIPTS_OFF });
  assert.deepEqual(gateFileScript(undefined), { kind: "block", reason: FILE_SCRIPTS_OFF });
  assert.deepEqual(gateFileScript("allow"), { kind: "allow" });
  assert.equal(FILE_SCRIPTS_OFF, "Not done: scripts don't run in a page opened from a file of the workspace in this harness; read it with browser_snapshot or browser_find, act on it with browser_click or browser_type, or put the script in the file itself and open the file again.");
});

test("browserFileScripts is block where the feature is not mounted, and an agent's own value wins", () => {
  assert.equal(DEFAULT_OPTIONS.browserFileScripts, "block");
  assert.equal(browserOptions({}, { id: "a" }, {}).fileScripts, "block");
  const definition = { agentOptions: { qa: { "browser-agent-policy": { browserFileScripts: "allow" } } } };
  assert.equal(browserOptions(definition, { id: "qa" }, {}).fileScripts, "allow");
  assert.equal(browserOptions(definition, { id: "dev" }, {}).fileScripts, "block");
});

test("every preset blocks scripts in a file's page, and the option is set per agent", () => {
  const option = feature.options.find((item) => item.id === "browserFileScripts");
  assert.deepEqual(option.choices.map((choice) => choice.id), ["block", "allow"]);
  assert.equal(option.perAgent, true);
  assert.deepEqual(option.presets, { littlewhale: "block", deepseek: "block", kilo: "block", unsloth: "block" });
});

test("reading the history follows browserHistory", () => {
  assert.deepEqual(gateHistory("allow", "whales"), { kind: "allow" });
  assert.equal(gateHistory("block", "").kind, "block");
  assert.equal(gateHistory("ask", "whales").ask, "history");
});

test("the texts the model reads after a decline, a block, or nobody to ask", () => {
  assert.equal(declinedText("open", "x.org"), "The user declined opening a page on x.org. Do something else, or ask them.");
  assert.equal(declinedText("click", ""), "The user declined that click on this page. Do something else, or ask them.");
  assert.equal(blockedText("the website policy blocks x.org"), "Not done: the website policy blocks x.org.");
  assert.match(unansweredText("open", "x.org"), /^Not done: opening a page on x.org needs the user's approval/);
});

test("local origins normalize to scheme, host, and port, and a URL is named only on its exact origin", () => {
  assert.equal(normalizeOrigin("localhost:3000"), "http://localhost:3000");
  assert.equal(normalizeOrigin("https://127.0.0.1:8443/path"), "https://127.0.0.1:8443");
  assert.equal(normalizeOrigin("ftp://x"), null);
  assert.ok(namedOrigin("http://localhost:3000/a", ["http://localhost:3000"]));
  assert.ok(!namedOrigin("http://localhost:3001/a", ["http://localhost:3000"]));
});

test("an agent's options take the feature's, the agent's own over them, and network-egress's website policy", () => {
  const definition = { agentOptions: { b: { "browser-agent-policy": { browserAgent: "off" } } } };
  const options = { "browser-agent-policy": { browserAgent: "visible", browserPermissions: [], browserHistory: "allow", browserLocalOrigins: ["localhost:3000"] }, "network-egress": { websiteBlockedDomains: ["Bad.COM"], shellNetwork: "deny" } };
  const own = browserOptions(definition, { id: "a" }, options);
  assert.deepEqual(own, { mode: "visible", rules: [], history: "allow", localOrigins: ["http://localhost:3000"], fileScripts: "block", policy: { allowedDomains: [], blockedDomains: ["bad.com"] }, networkDenied: true });
  assert.equal(browserOptions(definition, { id: "b" }, options).mode, "off");
  assert.equal(browserOptions({}, { id: "a" }, {}).mode, "headless");
  assert.equal(browserRefusal({ mode: "off", networkDenied: false }), "the harness gives it no browser (browserAgent is off)");
  assert.equal(browserRefusal({ mode: "headless", networkDenied: true }), "its network is denied (network-egress's shellNetwork is deny)");
  assert.equal(browserRefusal({ mode: "headless", networkDenied: false }), null);
});
