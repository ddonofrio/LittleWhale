// Where the tools that reach the network may go, as plain functions: the website policy of the web tools (allowed and
// blocked domains, subdomains matching, blocked winning, a non-empty allow list exclusive), the addresses no tool
// and no shell may reach (cloud metadata services; under `public-only` also loopback, private, link-local, and
// reserved addresses), the host allowlist of a shell's proxy, the variables that send a shell's programs through the
// proxy, and the texts the model reads. proxy.mjs serves the proxy; plugin.mjs applies the rest.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/inference/web_access_policy.py
// (`normalize_domain`, `hostname_allowed`, `check_url_access`, `website_policy_prompt`, `scope_search_query`, and
// their texts) and sandbox_egress.py (`refused_address`, `proxy_environment`, `write_empty_rc_files`, `NO_PROXY`).
// The metadata hosts are the provider-connections feature's.
import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { METADATA_HOSTS } from "../provider-connections/rule.mjs";

/** Web tools that name no address but reach the web: their queries are scoped, not checked (`scopeSearchQuery`). */
export const SEARCH_TOOLS = ["web_search"];

/** The choices of `shellNetwork`. */
export const SHELL_NETWORKS = ["allow", "public-only", "allowlist", "deny"];

/** The most domains a website list holds (`_MAX_DOMAINS_PER_LIST`). */
export const MAX_DOMAINS = 100;

/** How many `site:` terms a scoped search carries (`_SITE_FILTER_LIMIT`): engines stop honouring more. */
export const SITE_FILTER_LIMIT = 8;

/** Hosts a shell's programs reach without the proxy (`NO_PROXY`): on macOS Seatbelt refuses them anyway. */
export const NO_PROXY = "localhost,127.0.0.1,::1";

const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * A domain as the policy compares it: lowercase, without a final dot, punycode for an international name, an IP
 * address in its canonical form (`normalize_domain`).
 * @param {unknown} value
 * @returns {string}
 * @throws {Error} a sentence naming the domain when it is not one
 */
export function normalizeDomain(value) {
  let domain = String(value ?? "").trim().toLowerCase();
  if (!domain) throw new Error("Website domains cannot be empty");
  if ([...domain].some((ch) => ch.charCodeAt(0) < 32) || /[\\/@?#]/.test(domain)) throw new Error(`Invalid website domain: ${JSON.stringify(value)}`);
  if (domain.startsWith("[") !== domain.endsWith("]")) throw new Error(`Invalid website domain: ${JSON.stringify(value)}`);
  if (domain.startsWith("[")) domain = domain.slice(1, -1);
  domain = domain.replace(/\.+$/, "");
  if (isIP(domain)) return isIP(domain) === 6 ? new URL(`http://[${domain}]/`).hostname.slice(1, -1) : domain;
  if (domain.includes(":")) throw new Error("Website limits must contain domains without schemes or ports");
  const parts = domain.split(".");
  if (parts.length <= 4 && parts.every((part) => /^(?:0x[0-9a-f]+|[0-9]+)$/.test(part))) throw new Error("Non-canonical numeric IP hostnames are not allowed");
  const ascii = domainToASCII(domain);
  if (!ascii || ascii.length > 253 || !ascii.split(".").every((label) => DOMAIN_LABEL.test(label))) throw new Error(`Invalid website domain: ${JSON.stringify(value)}`);
  return ascii;
}

/**
 * A website list, normalized, each domain once; a domain that is not one is left out.
 * @param {string[]} list
 * @returns {string[]}
 */
export function normalizeList(list = []) {
  const out = [];
  for (const entry of list) {
    try {
      const domain = normalizeDomain(entry);
      if (!out.includes(domain)) out.push(domain);
    } catch {
      // Refused when the definition is checked; a runtime list holds only valid entries.
    }
  }
  return out;
}

/** Whether a host is a domain or one of its subdomains (`_matches_domain`). */
const matchesDomain = (host, domain) => host === domain || host.endsWith(`.${domain}`);

/**
 * Whether a host may be reached under a website policy: a blocked domain refuses it; a non-empty allow list admits
 * only its domains (`hostname_allowed`).
 * @param {string} hostname
 * @param {{ allowed: string[], blocked: string[] }} policy  normalized
 * @returns {boolean}
 */
export function hostnameAllowed(hostname, { allowed, blocked }) {
  let host;
  try {
    host = normalizeDomain(hostname);
  } catch {
    return false;
  }
  if (blocked.some((domain) => matchesDomain(host, domain))) return false;
  return !allowed.length || allowed.some((domain) => matchesDomain(host, domain));
}

/**
 * Whether an address is a cloud metadata service, as the gateway refuses it for providers, including its IPv6-mapped
 * form and the link-local block AWS and others answer on.
 * @param {string} host
 * @returns {boolean}
 */
export function isMetadataHost(host) {
  const bare = String(host).toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "").split("%")[0];
  if (METADATA_HOSTS.includes(bare) || METADATA_HOSTS.includes(`[${bare}]`)) return true;
  const v4 = ipv4Of(bare);
  return v4 !== null && (v4[0] === 169 && v4[1] === 254 || v4.join(".") === "100.100.100.200");
}

/**
 * The four bytes of an IPv4 address, or of the IPv4 address an IPv6 one maps or translates (`::ffff:a.b.c.d`,
 * `64:ff9b::a.b.c.d`), or null.
 * @param {string} address
 * @returns {number[] | null}
 */
export function ipv4Of(address) {
  if (isIP(address) === 4) return address.split(".").map(Number);
  if (isIP(address) !== 6) return null;
  const expanded = new URL(`http://[${address}]/`).hostname.slice(1, -1);
  const mapped = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(expanded);
  if (!mapped) return null;
  const high = parseInt(mapped[1], 16);
  const low = parseInt(mapped[2], 16);
  return [high >> 8, high & 255, low >> 8, low & 255];
}

/**
 * Whether a resolved address is one a `public-only` launch may not reach: loopback, private, link-local,
 * unspecified, multicast, reserved, carrier-grade NAT, this-network, local-use NAT64, or a metadata service
 * (`refused_address`, with the private ranges the unified feature adds).
 * @param {string} address
 * @returns {boolean}
 */
export function isNonPublicAddress(address) {
  const bare = String(address).split("%")[0];
  if (isMetadataHost(bare)) return true;
  const v4 = ipv4Of(bare);
  if (v4) {
    const [a, b] = v4;
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (isIP(bare) !== 6) return true;
  const ip = new URL(`http://[${bare}]/`).hostname.slice(1, -1);
  return ip === "::" || ip === "::1" || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip) || /^ff/.test(ip) || /^64:ff9b:1:/.test(ip);
}

/**
 * Whether a host matches one of a shell's allowed hosts: a glob where `*` is any run of characters (`*.github.com`),
 * or a domain that also admits its subdomains.
 * @param {string} host
 * @param {string[]} allowedHosts
 * @returns {boolean}
 */
export function hostAllowed(host, allowedHosts) {
  const name = String(host).toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  return allowedHosts.some((entry) => {
    const pattern = String(entry).toLowerCase().trim();
    if (!pattern.includes("*")) return matchesDomain(name, pattern);
    return new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`).test(name);
  });
}

/**
 * Why the proxy refuses a connection to a host, given the addresses it resolves to, or null when it may go.
 * @param {{ host: string, addresses: string[], mode: string, allowedHosts: string[] }} input
 * @returns {string | null}  the reason, in Unsloth Studio's words
 */
export function proxyRefusal({ host, addresses, mode, allowedHosts }) {
  if (!host || isMetadataHost(host)) return `${host || "an empty host"} is a cloud-metadata host`;
  if (mode === "deny") return "this agent may not reach the network";
  const metadata = addresses.find(isMetadataHost);
  if (metadata) return `${host} resolves to ${metadata}, a cloud-metadata, link-local or loopback address`;
  if (mode === "allowlist") return hostAllowed(host, allowedHosts) ? null : `${host} is not on this agent's list of allowed hosts`;
  const local = addresses.find(isNonPublicAddress);
  return local ? `${host} resolves to ${local}, a cloud-metadata, private, link-local or loopback address` : null;
}

/**
 * Why a web tool may not fetch a URL, in Unsloth Studio's words, or null when it may (`check_url_access`, with
 * metadata services refused).
 * @param {string} url
 * @param {{ allowed: string[], blocked: string[] }} policy  normalized
 * @returns {string | null}
 */
export function urlRefusal(url, policy) {
  if (typeof url !== "string" || !url.trim()) return "Blocked: URL is empty.";
  const candidate = url.trim();
  if ([...candidate].some((ch) => /\s/.test(ch) || ch.charCodeAt(0) < 32) || candidate.includes("\\")) return "Blocked: URL contains invalid characters.";
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return "Blocked: URL has an invalid hostname or port.";
  }
  if (!["http:", "https:"].includes(parsed.protocol)) return "Blocked: only http/https URLs are allowed.";
  const authority = candidate.slice(candidate.indexOf("//") + 2).split(/[/?#]/)[0];
  if (parsed.username || parsed.password || authority.includes("@") || authority.includes("%")) return "Blocked: URL credentials or encoded hostnames are not allowed.";
  let hostname;
  try {
    hostname = normalizeDomain(parsed.hostname);
  } catch {
    return "Blocked: URL has an invalid hostname or port.";
  }
  if (isMetadataHost(hostname)) return `Blocked: ${hostname} is a cloud-metadata host.`;
  if (!hostnameAllowed(hostname, policy)) return `Blocked: website access policy disallows ${hostname}.`;
  return null;
}

/**
 * The system prompt's lines about the website policy, or "" when both lists are empty (`website_policy_prompt`).
 * @param {{ allowed: string[], blocked: string[] }} policy  normalized
 * @returns {string}
 */
export function websitePolicyPrompt({ allowed, blocked }) {
  if (!allowed.length && !blocked.length) return "";
  const lines = ["Website access limits are enforced by the application."];
  if (allowed.length) lines.push(`Only search or fetch these domains and their subdomains: ${allowed.join(", ")}. Do not propose, cite, or attempt any other website.`);
  if (blocked.length) lines.push(`Never search or fetch these domains or their subdomains: ${blocked.join(", ")}.`);
  lines.push("Blocked search results are unavailable; do not try to work around these limits.");
  return lines.join("\n");
}

/** The CRC-32 of a text, as zlib computes it, for the rotation of `site:` terms. */
function crc32(text) {
  let crc = ~0;
  for (const byte of new TextEncoder().encode(text)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (~crc) >>> 0;
}

/**
 * A search query scoped to the allowed domains, at most eight of them, the window rotating by the query so every
 * domain stays reachable (`scope_search_query`).
 * @param {string} query
 * @param {string[]} allowed  normalized
 * @returns {string}
 */
export function scopeSearchQuery(query, allowed) {
  if (!allowed.length) return query;
  let window = allowed;
  if (allowed.length > SITE_FILTER_LIMIT) {
    const offset = crc32(query) % allowed.length;
    window = [...allowed, ...allowed].slice(offset, offset + SITE_FILTER_LIMIT);
  }
  return `${query} (${window.map((domain) => `site:${domain}`).join(" OR ")})`;
}

/**
 * The variables that send a launch's programs through the proxy, with an empty `.curlrc` and a `wgetrc` that reads
 * no `.netrc` in `rcFolder` (`proxy_environment`).
 * @param {string} url  the proxy's address
 * @param {string} rcFolder
 * @returns {Record<string, string>}
 */
export function proxyEnvironment(url, rcFolder) {
  const env = {};
  for (const name of ["http_proxy", "https_proxy", "all_proxy", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"]) env[name] = url;
  const wgetrc = `${rcFolder}/wgetrc`;
  return { ...env, no_proxy: NO_PROXY, NO_PROXY, CURL_HOME: rcFolder, WGETRC: wgetrc, SYSTEM_WGETRC: wgetrc };
}

/** The files `proxyEnvironment` names (`write_empty_rc_files`). */
export const RC_FILES = { ".curlrc": "", wgetrc: "netrc = off\n" };
