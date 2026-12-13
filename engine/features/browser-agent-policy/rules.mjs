// What the browser an agent drives may do on its own, what it asks the user about first, and what it never does, as
// plain functions: the per-site rules (which kind of action allows, asks, or blocks on which site), the gate before
// opening a page, the gate before acting on an element of a page, and the texts the model reads when the user
// declines or a rule blocks. A page can be written to talk the model into anything, so the rules hold whatever the
// model says it wants. The browser family (tools/browser) asks these functions and applies their answers; this
// module reads no page and starts nothing.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8):
// studio/frontend/src/features/browser/agent/gate.ts (`hostOfUrl`, `siteOfUrl`, `policyBlocks`, `navigationBlocks`,
// `mentioned` with its word lists, `gateNavigation`, `gateElement` with its patterns, `describe`) and permissions.ts
// (`normalizeSitePattern`, `patternMatches`, `ruleFor`). Studio's rule has one `actions` switch for sign-ins, form
// sends, and consequential clicks; here each of them, and unlabelled clicks and scripts, has its own allow, ask, or
// block, and a rule for the site `*` replaces Studio's defaults.
import { normalizeList } from "../network-egress/rule.mjs";

/** What a rule does with one kind of action. */
export const ACTIONS = ["allow", "ask", "block"];

/** The kinds of action a site rule decides: opening a page, signing in, sending a form, a click that buys, sends, or
 *  deletes, a click on something without a label, and running a script. */
export const KINDS = ["open", "signIn", "submit", "click", "unlabelled", "script"];

/** How an agent's browser runs: not at all, without a window, or in a window the user can watch. */
export const BROWSER_MODES = ["off", "headless", "visible"];

/** Studio's defaults: every kind asks (permissions.ts `DEFAULT_RULE`). */
export const DEFAULT_RULE = Object.freeze({ open: "ask", signIn: "ask", submit: "ask", click: "ask", unlabelled: "ask", script: "ask" });

/** The most site rules a harness keeps (permissions.ts `MAX_SITE_RULES`). */
export const MAX_SITE_RULES = 200;

/** The pattern of the rule that applies to every site: it replaces the defaults. */
export const EVERY_SITE = "*";

/** The values the options take when the feature is not mounted: the `littlewhale` preset's. */
export const DEFAULT_OPTIONS = Object.freeze({ browserAgent: "headless", browserPermissions: [], browserHistory: "ask", browserLocalOrigins: [], browserFileScripts: "block" });

/** Whether browser_evaluate runs in a page opened from a file of the workspace: refused, or run without asking. */
export const FILE_SCRIPT_ACTIONS = ["block", "allow"];

/**
 * A page's host as a rule compares it: lowercase, without a final dot or a leading `www.` (gate.ts `hostOfUrl`).
 * @param {string} url
 * @returns {string}  "" when it is not a URL
 */
export function hostOfUrl(url) {
  try {
    // "evil.com." is evil.com to DNS, so it meets evil.com's rules.
    return new URL(url).hostname.toLowerCase().replace(/\.+$/, "").replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * What an approval covers: the host plus a non-default port; http and https defaults are one site (gate.ts `siteOfUrl`).
 * @param {string} url
 * @returns {string}
 */
export function siteOfUrl(url) {
  const host = hostOfUrl(url);
  try {
    const { port } = new URL(url);
    return host && port ? `${host}:${port}` : host;
  } catch {
    return "";
  }
}

const HOST_RE = /^(\*\.)?([a-z0-9-]+\.)*[a-z0-9-]+$/;

/**
 * A site pattern as rules key it: "https://www.Example.com/a" is "example.com"; "*.example.com" stays a subdomain
 * pattern; "*" is every site (permissions.ts `normalizeSitePattern`).
 * @param {string} input
 * @returns {string | null}  null when it is not a host
 */
export function normalizeSitePattern(input) {
  let value = String(input ?? "").trim().toLowerCase();
  if (value === EVERY_SITE) return EVERY_SITE;
  if (!value) return null;
  const wildcard = value.startsWith("*.");
  if (wildcard) value = value.slice(2);
  try {
    value = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(value) ? value : `https://${value}`).hostname;
  } catch {
    return null;
  }
  value = value.replace(/^www\./, "").replace(/\.$/, "");
  if (value.startsWith("[")) return null;
  const pattern = wildcard ? `*.${value}` : value;
  return value.includes(".") && value.length <= 253 && HOST_RE.test(pattern) ? pattern : null;
}

/**
 * Whether a pattern covers a host: "example.com" the site and its subdomains, "*.example.com" only the subdomains,
 * "*" every host (permissions.ts `patternMatches`).
 * @param {string} pattern
 * @param {string} host
 * @returns {boolean}
 */
export function patternMatches(pattern, host) {
  if (!host) return false;
  if (pattern === EVERY_SITE) return true;
  if (pattern.startsWith("*.")) return host.endsWith(pattern.slice(1));
  return host === pattern || host.endsWith(`.${pattern}`);
}

/**
 * @typedef {{ open: string, signIn: string, submit: string, click: string, unlabelled: string, script: string }} SiteRule
 * @typedef {{ defaults: SiteRule, sites: Record<string, SiteRule> }} Permissions
 */

/**
 * The permissions the `browserPermissions` option's rules give: Studio's defaults with the `*` rule over them, and a
 * rule for each other site pattern. A rule whose site is not a host is left out; a later rule for the same pattern
 * replaces an earlier one.
 * @param {{ site: string }[]} rules
 * @returns {Permissions}
 */
export function permissionsOf(rules = []) {
  let defaults = { ...DEFAULT_RULE };
  const sites = {};
  for (const rule of rules.slice(0, MAX_SITE_RULES)) {
    const pattern = normalizeSitePattern(rule?.site);
    if (!pattern) continue;
    const own = Object.fromEntries(KINDS.map((kind) => [kind, ACTIONS.includes(rule[kind]) ? rule[kind] : DEFAULT_RULE[kind]]));
    if (pattern === EVERY_SITE) defaults = own;
    else sites[pattern] = own;
  }
  return { defaults, sites };
}

// Longer is narrower. On a tie ("example.com" and "*.example.com" on a subdomain) the wildcard wins, so the result
// doesn't depend on the order the rules were given in.
const specificity = (pattern) => pattern.replace("*.", "").length * 2 + (pattern.startsWith("*.") ? 1 : 0);

/**
 * The most specific site rule for a URL, else the defaults; `site` is the pattern that applied (permissions.ts `ruleFor`).
 * @param {string} url
 * @param {Permissions} permissions
 * @returns {{ rule: SiteRule, site: string | null }}
 */
export function ruleFor(url, permissions) {
  const host = hostOfUrl(url);
  let best = null;
  for (const pattern of Object.keys(permissions.sites)) {
    if (patternMatches(pattern, host) && (!best || specificity(pattern) > specificity(best))) best = pattern;
  }
  return best ? { rule: permissions.sites[best], site: best } : { rule: permissions.defaults, site: null };
}

/**
 * @typedef {{ allowedDomains: string[], blockedDomains: string[] }} SitePolicy  the website policy (network-egress's
 *   `websiteAllowedDomains` and `websiteBlockedDomains`)
 */

// As web_access_policy._matches_domain: whole hostnames, so www.example.com covers only itself.
const matches = (host, domain) => {
  const bare = domain.toLowerCase().replace(/^\*?\./, "").replace(/\.+$/, "");
  return host === bare || host.endsWith(`.${bare}`);
};

function policyHost(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return "";
  }
}

/**
 * Why the website policy keeps the agent off a URL, or null (gate.ts `policyBlocks`).
 * @param {string} url
 * @param {SitePolicy} policy
 * @returns {string | null}
 */
export function policyBlocks(url, policy) {
  const host = policyHost(url);
  if (!host) return "that is not a web address";
  if (policy.blockedDomains.some((domain) => matches(host, domain))) return `the website policy blocks ${host}`;
  if (policy.allowedDomains.length && !policy.allowedDomains.some((domain) => matches(host, domain))) {
    return `the website policy only allows ${policy.allowedDomains.join(", ")}`;
  }
  return null;
}

/**
 * The website policy, then the site rules: why the agent may not be on a URL, or null (gate.ts `navigationBlocks`).
 * @param {string} url
 * @param {SitePolicy} policy
 * @param {Permissions} permissions
 * @returns {string | null}
 */
export function navigationBlocks(url, policy, permissions) {
  const blocked = policyBlocks(url, policy);
  if (blocked) return blocked;
  const { rule, site } = ruleFor(url, permissions);
  if (rule.open !== "block") return null;
  return site ? `the user blocked ${site} in the agent's site permissions` : "the user only lets the agent open the sites they allowed in Settings";
}

/** Hosts that give anyone a subdomain (from the public suffix list's private section; gate.ts `SHARED_HOSTS`). */
const SHARED_HOSTS = [
  "github.io", "gitlab.io", "pages.dev", "workers.dev", "vercel.app", "netlify.app", "herokuapp.com",
  "web.app", "firebaseapp.com", "appspot.com", "azurewebsites.net", "cloudfront.net", "amazonaws.com",
  "blogspot.com", "wordpress.com", "tumblr.com", "substack.com", "notion.site", "glitch.me", "repl.co",
  "onrender.com", "fly.dev", "ngrok.io", "ngrok-free.app", "trycloudflare.com", "surge.sh", "neocities.org",
  "hf.space", "streamlit.app", "deno.dev", "googleusercontent.com", "sharepoint.com", "myshopify.com",
];

const NAMED_TLDS = new Set(["com", "org", "net", "edu", "gov"]);

// Words of a request, not a site's name: "summarize my notes" must not approve a made-up notes.com.
const ORDINARY_WORDS = new Set(
  (
    "about account accounts address after again also answer answers article articles back before best blog book books " +
    "browse browser business button calendar call cart chat check cheap click close code compare contact content copy " +
    "data date deal deals delete details docs document documents does done down download draft email emails enter " +
    "every file files fill find first flight flights form forms free from give have help here home hotel hotels image " +
    "images info into item items jobs just know last latest link links list login look mail make maps menu message " +
    "messages money more most movie movies music name need news next note notes online only open order orders over " +
    "page pages paper people photo photos please post posts price prices product products read recipe recipes report " +
    "results review reviews same save search send show shop sign site sites some sport sports start stock stocks stop " +
    "store summarize summary table take tell text than that them then there these they this time today travel type " +
    "update video videos view want watch weather website week what when where which with word work write your"
  ).split(" "),
);

/**
 * Whether the user's words name a host: the host itself, or for a two-label host on a big generic TLD its name as a
 * word of its own (gate.ts `mentioned`).
 * @param {string} host  a site, as siteOfUrl gives it
 * @param {string} text  the user's message
 * @returns {boolean}
 */
export function mentioned(host, text) {
  const lower = String(text ?? "").toLowerCase();
  // example.com in "look at example.com", as a whole name (not e.com inside it).
  const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // A dot after it only as the sentence's end: example.com.evil.test names another host.
  if (new RegExp(`(^|[^a-z0-9.-])(www\\.)?${escaped}($|[^a-z0-9.-]|\\.(?![a-z0-9-]))`).test(lower)) return true;
  // The site's name ("search wikipedia" for wikipedia.org), but not on a shared host, where each subdomain is
  // someone else's: "github" must not approve collector.github.io.
  if (SHARED_HOSTS.some((suffix) => host.endsWith(`.${suffix}`))) return false;
  const labels = host.split(".");
  // Only the site itself: a brand's subdomains can carry anyone's data.
  if (labels.length !== 2) return false;
  const [name, tld] = labels;
  if (!NAMED_TLDS.has(tld ?? "")) return false;
  // A word of its own, not a label inside some other hostname.
  const word = name?.replace(/[^a-z0-9-]/g, "");
  if (!word || word.length < 4 || ORDINARY_WORDS.has(word)) return false;
  return new RegExp(`(^|[^a-z0-9.-])${word}($|[^a-z0-9.-]|\\.(?![a-z0-9-]))`).test(lower);
}

/**
 * A gate's answer. `allow` may be `linked`: allowed only because the page links there, so its site is not approved
 * for addresses the model makes up. `ask` carries the question: its kind, the site, a label, a detail, and the
 * prompt the user reads.
 * @typedef {{ kind: "allow", linked?: true } | { kind: "ask", ask: string, host: string, name: string, detail: string, prompt: string } | { kind: "block", reason: string }} Gate
 */

const ALLOW = Object.freeze({ kind: "allow" });
const LINKED = Object.freeze({ kind: "allow", linked: true });

/**
 * The gate before opening a URL: new sites need the user's OK unless the user named them or the page linked them,
 * else a hijacked page could leak what the agent read (gate.ts `gateNavigation`).
 * @param {string} url
 * @param {{ policy: SitePolicy, permissions: Permissions, currentUrl: string, knownHosts: Set<string>, pageLinks: Set<string>, userText: string }} context
 * @returns {Gate}
 */
export function gateNavigation(url, context) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { kind: "block", reason: "that is not a web address" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return { kind: "block", reason: "only http and https pages can be opened" };
  const blocked = navigationBlocks(url, context.policy, context.permissions);
  if (blocked) return { kind: "block", reason: blocked };
  const host = siteOfUrl(url);
  const ask = { kind: "ask", ask: "open", host, name: "", prompt: `Open ${host}?`, detail: parsed.href };
  const { rule, site } = ruleFor(url, context.permissions);
  if (rule.open === "allow") return ALLOW;
  if (site) {
    const here = hostOfUrl(context.currentUrl);
    return patternMatches(site, here) ? ALLOW : ask;
  }
  if (context.knownHosts.has(host) || mentioned(host, context.userText)) return ALLOW;
  if (context.pageLinks.has(parsed.href)) return LINKED;
  return ask;
}

// Fields whose contents are the user's to type: the agent never fills them.
const SECRET_AUTOCOMPLETE = /\b(current-password|new-password|one-time-code|cc-[a-z-]+)\b/;
const SECRET_NAME = /\b(password|passcode|card ?number|cvc|cvv|security code|ssn|social security)\b/i;

// What a button does when its words say it spends, sends, publishes, signs in or deletes.
const CONSEQUENTIAL =
  /\b(buy|purchase|order|checkout|check out|pay|payment|donate|subscribe|send|post|publish|tweet|reply|comment|share|delete|remove|erase|transfer|book|reserve|sign ?up|register|log ?in|sign ?in|authori[sz]e|allow|accept|agree|confirm|install|unsubscribe|cancel)\b/i;

const CONSEQUENTIAL_LINK = /\b(buy|purchase|order now|checkout|check out|pay|donate|delete|unsubscribe|subscribe)\b/i;

// Localized verbs: whole words if spaced; substrings in CJK text.
const SPACED_WORDS = [
  "comprar", "compra", "pagar", "pague", "eliminar", "borrar", "excluir", "apagar", "enviar", "transferir", "suscribirse", "assinar", "confirmar", "publicar", "finalizar compra",
  "acheter", "payer", "commander", "supprimer", "envoyer", "virement", "transférer", "s'abonner", "confirmer", "publier", "se connecter", "s'inscrire",
  "kaufen", "bezahlen", "bestellen", "löschen", "entfernen", "senden", "überweisen", "abonnieren", "bestätigen", "veröffentlichen", "anmelden", "registrieren",
  "acquista", "paga", "ordina", "elimina", "invia", "trasferisci", "iscriviti", "abbonati", "conferma", "pubblica", "accedi",
  "köp", "betala", "beställ", "radera", "ta bort", "skicka", "överför", "prenumerera", "bekräfta", "publicera", "logga in",
  "купить", "оплатить", "заказать", "удалить", "отправить", "перевести", "подписаться", "подтвердить", "опубликовать", "войти",
  "شراء", "ادفع", "دفع", "حذف", "إرسال", "تحويل", "اشتراك", "تأكيد", "نشر",
  "קנה", "רכישה", "תשלום", "מחק", "שלח", "העבר", "הירשם", "אשר", "פרסם", "התחבר",
  "खरीदें", "भुगतान", "हटाएं", "भेजें", "सदस्यता", "पुष्टि", "प्रकाशित",
];
const UNSPACED_WORDS = [
  "购买", "支付", "付款", "下单", "删除", "发送", "转账", "订阅", "确认", "发布", "登录", "注册",
  "購入", "支払", "注文", "削除", "送信", "送金", "振込", "購読", "投稿", "ログイン",
  "구매", "결제", "주문", "삭제", "전송", "송금", "이체", "구독", "게시", "로그인",
];
const LOCALIZED = new RegExp(`(?<![\\p{L}\\p{M}])(?:${SPACED_WORDS.join("|")})(?![\\p{L}\\p{M}])|${UNSPACED_WORDS.join("|")}`, "iu");

/** Refused whatever the rules say: the agent never uploads files (gate.ts). */
export const UPLOAD_REASON = "uploading files is not something the browser agent can do; ask the user to do it";

/** Refused whatever the rules say: the agent never fills password or payment fields (gate.ts, with "browser panel"
 *  as "browser" since the engine's browser has no panel). */
export const SECRET_REASON = "that is a password or payment field; ask the user to fill it in themselves in the browser";

/**
 * Why a rule blocks an action of a kind on a site, as the `Not done: …` sentence ends. LittleWhale's own: Studio's
 * rules can only allow or ask about these.
 * @param {string} kind
 * @param {string} host
 * @param {string} [label]
 * @returns {string}
 */
export function blockedReason(kind, host, label = "") {
  switch (kind) {
    case "signIn":
      return `the user does not let the agent sign in on ${host}`;
    case "submit":
      return `the user does not let the agent send forms on ${host}`;
    case "click":
      return `the user does not let the agent click “${clip(label)}” on ${host}`;
    case "unlabelled":
      return `the user does not let the agent click unlabelled parts of ${host}`;
    default:
      return `the user does not let the agent do that on ${host}`;
  }
}

/**
 * A rule's value as a gate: allow, the question, or a block.
 * @param {string} value  allow, ask, or block
 * @param {Gate & { kind: "ask" }} ask
 * @param {string} reason
 * @returns {Gate}
 */
function byRule(value, ask, reason) {
  if (value === "allow") return ALLOW;
  if (value === "block") return { kind: "block", reason };
  return ask;
}

/**
 * What an element is, as the page agent describes it (page-agent.js `describe`).
 * @typedef {{ role: string, name: string, tag: string, type: string, href: string, autocomplete: string, formMethod: string,
 *   formAction: string, formHasPassword: boolean, formPasswordFilled?: boolean, option?: string, submitter?: string, submits: boolean }} ElementInfo
 */

/**
 * The gate before acting on an element: uploads and secret fields are refused; sending a form to a site the policy
 * blocks is refused; a sign-in, a form send, and a click whose words buy, send, or delete follow their rule
 * (gate.ts `gateElement`). `submit`: the action will submit the element's form (Enter in a field).
 * @param {"click" | "type" | "select" | "submit"} action
 * @param {ElementInfo} info
 * @param {string} pageUrl
 * @param {SitePolicy} policy
 * @param {Permissions} permissions
 * @returns {Gate}
 */
export function gateElement(action, info, pageUrl, policy, permissions) {
  const host = siteOfUrl(pageUrl) || "this site";
  if (info.role === "file-input" || info.type === "file") return { kind: "block", reason: UPLOAD_REASON };
  const secret =
    info.role === "password" ||
    info.type === "password" ||
    SECRET_AUTOCOMPLETE.test(info.autocomplete) ||
    (info.tag !== "a" && info.tag !== "button" && SECRET_NAME.test(info.name));
  if (action === "type" && secret) return { kind: "block", reason: SECRET_REASON };
  const submits = action === "submit" || (action === "click" && info.submits);
  if (submits && info.formAction) {
    const blocked = navigationBlocks(info.formAction, policy, permissions);
    if (blocked) return { kind: "block", reason: blocked };
  }
  const { rule } = ruleFor(pageUrl, permissions);
  // Only a filled password makes it a sign-in; with the field empty, it still asks as any form send.
  if (submits && info.formHasPassword && info.formPasswordFilled) {
    return byRule(rule.signIn, { kind: "ask", ask: "signIn", host, name: "", prompt: `Sign in on ${host}?`, detail: describe(info) }, blockedReason("signIn", host));
  }
  if (submits && (info.formHasPassword || info.formMethod === "post")) {
    return byRule(rule.submit, { kind: "ask", ask: "submit", host, name: "", prompt: `Submit this form on ${host}?`, detail: describe(info) }, blockedReason("submit", host));
  }
  // Links count fewer verbs; Enter in a field counts the form's default button as a click.
  const label = action === "submit" && info.submitter ? info.submitter : info.name;
  const consequential = (info.role === "link" ? CONSEQUENTIAL_LINK : CONSEQUENTIAL).test(label) || LOCALIZED.test(label);
  // Checkbox, radio, switch: click by name; select: by chosen option, as pages act on change.
  const clicks = action === "click" || submits || action === "select";
  if (clicks && consequential) {
    return byRule(rule.click, { kind: "ask", ask: "click", host, name: clip(label), prompt: `Click “${clip(label)}” on ${host}?`, detail: describe(info) }, blockedReason("click", host, label));
  }
  return ALLOW;
}

/**
 * The gate before a click or drag on a point whose element has no role, name, or link (a canvas): it may be a Buy
 * button nothing can read, so it asks once per site per session (executor.ts `opaqueGate`).
 * @param {ElementInfo} info
 * @param {string} pageUrl
 * @param {Permissions} permissions
 * @param {Set<string>} opaqueHosts  sites the user already answered for in this session
 * @returns {Gate | null}  null when the element is labelled, or the site was answered for
 */
export function gateUnlabelled(info, pageUrl, permissions, opaqueHosts) {
  if (info.role !== "element" || info.name.trim() || info.href) return null;
  const host = siteOfUrl(pageUrl);
  if (!host || opaqueHosts.has(host)) return null;
  const { rule } = ruleFor(pageUrl, permissions);
  if (rule.unlabelled === "allow") return null;
  return byRule(rule.unlabelled, { kind: "ask", ask: "pointer", host, name: "", detail: info.tag, prompt: `Click unlabelled parts of ${host}?` }, blockedReason("unlabelled", host));
}

/** Sent when scripts are blocked on a page (executor.ts `SCRIPTS_OFF`). */
export const SCRIPTS_OFF = "The user doesn't let the agent run scripts on pages.";

/** Sent when a script is refused in a page opened from a file of the workspace (`browserFileScripts` is block).
 *  LittleWhale's own: Studio's file tabs are previews where scripts never run. */
export const FILE_SCRIPTS_OFF = "Not done: scripts don't run in a page opened from a file of the workspace in this harness; read it with browser_snapshot or browser_find, act on it with browser_click or browser_type, or put the script in the file itself and open the file again.";

/**
 * The gate before running a script in a page opened from a file of the workspace: the page is the agent's own work,
 * so no site rule applies and nobody is asked; `browserFileScripts` alone decides.
 * @param {string | undefined} fileScripts  `allow` or `block`
 * @returns {Gate}
 */
export function gateFileScript(fileScripts) {
  return fileScripts === "allow" ? ALLOW : { kind: "block", reason: FILE_SCRIPTS_OFF };
}

/**
 * The gate before running a script on a page: a script bypasses every other rule, so it is shown verbatim and asked
 * about every time unless its site's rule allows scripts; a page with no host asks even then (permissions.ts
 * `scriptRunsWithoutAsking`).
 * @param {string} pageUrl
 * @param {Permissions} permissions
 * @param {string} script
 * @returns {Gate}
 */
export function gateScript(pageUrl, permissions, script) {
  const host = siteOfUrl(pageUrl);
  const { rule } = ruleFor(pageUrl, permissions);
  if (rule.script === "block") return { kind: "block", reason: SCRIPTS_OFF };
  if (rule.script === "allow" && hostOfUrl(pageUrl)) return ALLOW;
  return { kind: "ask", ask: "script", host, name: "", detail: script, prompt: `Run this script on ${host || "this page"}?` };
}

/** Sent when the agent may not read the browser's history (executor.ts `readHistory`). */
export const HISTORY_OFF = "The user doesn't let the agent read their browsing history.";

/** Sent when the user declines to share the history (executor.ts `readHistory`). */
export const HISTORY_DECLINED = "The user declined to share their browsing history. Do something else, or ask them.";

/**
 * The gate before reading the browser's history, by `browserHistory`.
 * @param {string} access  allow, ask, or block
 * @param {string} query
 * @returns {Gate}
 */
export function gateHistory(access, query) {
  if (access === "allow") return ALLOW;
  if (access === "block") return { kind: "block", reason: HISTORY_OFF };
  return { kind: "ask", ask: "history", host: "", name: query, detail: query, prompt: query ? `Share the browser's history of pages matching “${clip(query)}”?` : "Share the browser's history?" };
}

/** What a declined question was about, for the text the model reads (executor.ts `DECLINED`). */
export const DECLINED = {
  open: "opening a page",
  signIn: "signing in",
  submit: "sending a form",
  click: "that click",
  history: "sharing their browsing history",
  script: "running that script",
  pointer: "clicking where the page doesn't say what is there",
};

/**
 * The text the model reads when the user declined a question (executor.ts `pass`). Not the gate's prompt: it quotes
 * the page's label, and errors reach the model outside the untrusted-content fence.
 * @param {string} ask
 * @param {string} host
 * @returns {string}
 */
export function declinedText(ask, host) {
  return `The user declined ${DECLINED[ask] ?? "that"} on ${host || "this page"}. Do something else, or ask them.`;
}

/**
 * The text the model reads when a question could not be put to anyone: the run has no client that answers
 * approvals. LittleWhale's own; Studio's panel always has its user.
 * @param {string} ask
 * @param {string} host
 * @returns {string}
 */
export function unansweredText(ask, host) {
  return `Not done: ${DECLINED[ask] ?? "that"} on ${host || "this page"} needs the user's approval, and nobody can approve it in this run. Do something else, or say in your answer what you needed.`;
}

/**
 * The text the model reads when a rule blocks an action (executor.ts `pass`).
 * @param {string} reason
 * @returns {string}
 */
export function blockedText(reason) {
  return `Not done: ${reason}.`;
}

const clip = (value) => (value.length > 60 ? `${value.slice(0, 59)}…` : value);

function describe(info) {
  const what = `${info.role}${info.name ? ` “${clip(info.name)}”` : ""}`;
  if (info.formAction && (info.submits || info.formMethod === "post")) return `${what}, sending the form to ${info.formAction}`;
  return info.href ? `${what} → ${info.href}` : what;
}

/**
 * A local origin as `browserLocalOrigins` names it: scheme, host, and port; a bare `host:port` is http.
 * @param {string} value
 * @returns {string | null}  null when it is not an http(s) origin
 */
export function normalizeOrigin(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}

/**
 * Whether a URL is on an origin the user named in `browserLocalOrigins`.
 * @param {string} url
 * @param {string[]} origins  normalized
 * @returns {boolean}
 */
export function namedOrigin(url, origins) {
  try {
    return origins.includes(new URL(url).origin);
  } catch {
    return false;
  }
}

/**
 * The browser's options for one agent: this feature's, with the agent's own over them and the `littlewhale` values
 * where the feature is not mounted, and network-egress's website policy and whether its network is denied.
 * @param {{ agentOptions?: Record<string, Record<string, Record<string, unknown>>> }} definition
 * @param {{ id: string }} agent
 * @param {Record<string, Record<string, unknown>>} options  every feature's options
 * @returns {{ mode: string, rules: object[], history: string, localOrigins: string[], fileScripts: string, policy: SitePolicy, networkDenied: boolean }}
 */
export function browserOptions(definition, agent, options) {
  const own = { ...DEFAULT_OPTIONS, ...options?.["browser-agent-policy"], ...definition?.agentOptions?.[agent?.id]?.["browser-agent-policy"] };
  const egress = { ...options?.["network-egress"], ...definition?.agentOptions?.[agent?.id]?.["network-egress"] };
  return {
    mode: own.browserAgent,
    rules: [...own.browserPermissions],
    history: own.browserHistory,
    localOrigins: [...new Set(own.browserLocalOrigins.map(normalizeOrigin).filter(Boolean))],
    fileScripts: own.browserFileScripts,
    policy: { allowedDomains: normalizeList(egress.websiteAllowedDomains ?? []), blockedDomains: normalizeList(egress.websiteBlockedDomains ?? []) },
    networkDenied: egress.shellNetwork === "deny",
  };
}

/**
 * Why an agent is not offered the browser tools, as the sentence a note gives after "the tool … is not offered to
 * …: ", or null.
 * @param {{ mode: string, networkDenied: boolean }} own
 * @returns {string | null}
 */
export function browserRefusal(own) {
  if (own.mode === "off") return "the harness gives it no browser (browserAgent is off)";
  if (own.networkDenied) return "its network is denied (network-egress's shellNetwork is deny)";
  return null;
}
