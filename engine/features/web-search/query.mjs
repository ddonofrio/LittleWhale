// Cleaning a search query before it leaves, as plain functions: a query loses credentials (Authorization headers,
// `*_key`/`*_token`/`password` assignments, bearer and well-known API tokens) and personal data (emails, phone
// numbers, US social security numbers, labelled private ids, non-public IP addresses, payment card numbers that
// pass the Luhn check), and is at most 500 characters. The search backend cleans every query; a research run
// cleans its plan's and its decisions' queries with it too.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/research/redaction.py
// (`_sanitize_public_query`, `_redact_public_query`, `_luhn_valid`, and their patterns). Studio's
// Authorization-header grammar (every registered scheme, HAR and header-array forms, coalesced members) is reduced
// here to one `Authorization: <scheme> <credentials>` pattern whose credential values are also removed wherever else
// the query echoes them, URL-encoded or not.
import { isIP } from "node:net";
import { isNonPublicAddress } from "../network-egress/rule.mjs";

/** The longest query sent, in characters (`_sanitize_public_query`). */
export const MAX_QUERY_CHARS = 500;

/** Raised, and not sent, when a query holds nothing public (`_sanitize_public_query`'s ValueError). */
export const PRIVATE_QUERY_ERROR = "Research query contained only private or credential-like data";

/** Authorization schemes of the IANA registry and vendors (`_REGISTERED_AUTH_SCHEMES`). */
const REGISTERED_AUTH_SCHEMES = ["aws4-hmac-sha256", "basic", "bearer", "concealed", "digest", "dpop", "gnap", "hawk", "hoba", "negotiate", "ntlm", "privatetoken", "scram-sha-1", "scram-sha-256", "sharedkey", "sharedkeylite", "token", "vapid"];

/** Text after "Authorization:" that reads as a credential, not prose (`_CREDENTIAL_SHAPE`). */
const CREDENTIAL_SHAPE = /^(?=.{4})(?:.*(?:[\d+/=]|[a-z][A-Z]|[A-Z]{2})|.{16})/s;

/** One Authorization header: its scheme and the credentials that follow. */
const QUERY_AUTHORIZATION = /(?<![A-Za-z0-9])(?:proxy-|x-|x_|http_)?authorization(?:[ \t_-]*header(?:[ \t_-]*value)?)?["'\]]*\s*(?:=>|[:=])\s*["'“‘]?([\w!#$%&'*+.^`|~-]+)[ \t]+["'“‘]?([^\s,"'”’]+(?:[ \t]*,[ \t]*[\w-]+=[^\s,"'”’]+)*)/gi;

const QUERY_CREDENTIAL = /(?<![A-Za-z0-9])(?:api[\s_-]?key|access[\s_-]?(?:key|token)|auth[\s_-]?token|bearer[\s_-]?token|client[\s_-]?secret|private[\s_-]?key|refresh[\s_-]?token|session[\s_-]?token|authorization|password|secret|token)\s*[:=]\s*(?:"[^"]*"|'[^']*'|“[^”]*”|‘[^’]*’|[^\s,;]+)/gi;
const QUERY_NAMED_ASSIGNMENT = /(?<![A-Za-z0-9])(?<label>[A-Za-z][A-Za-z0-9_-]{0,100})\s*[:=]\s*(?<value>"[^"]*"|'[^']*'|“[^”]*”|‘[^’]*’|[^\s,;]+)/g;
const QUERY_CREDENTIAL_SUFFIXES = ["apikey", "accesskey", "accesstoken", "authtoken", "bearertoken", "clientsecret", "privatekey", "refreshtoken", "secretkey", "sessiontoken", "authorization", "password", "token"];
const QUERY_PUBLIC_ASSIGNMENT_SUFFIXES = ["designtoken", "cancellationtoken"];
const QUERY_BEARER = /\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const QUERY_EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const QUERY_PRIVATE_ID = /\b\d{3}-\d{2}-\d{4}\b/g;
const QUERY_OPAQUE_TOKEN = /\b(?:eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|hf_(?:oauth_[A-Za-z0-9._~+/=-]{20,}|[A-Za-z0-9]{20,})|glpat-[A-Za-z0-9_-]{20,}|AKIA[A-Z0-9]{16})\b/g;
const QUERY_PHONE = /(?<!\w)\+\d[\d\s().-]{7,17}\d(?!\w)|(?<!\w)\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\w)/g;
const QUERY_IPV4 = /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?![\w.])/g;
const QUERY_IPV6 = /(?<![0-9A-Fa-f:])\[?(?:[0-9A-Fa-f]{0,4}:){2,}[0-9A-Fa-f.]*(?:%[A-Za-z0-9_.-]+)?\]?(?![0-9A-Fa-f:])/g;
const QUERY_LABELED_PRIVATE_ID = /\b(?:passport|driver(?:'s)?[\s_-]?licen[cs]e|national[\s_-]?id|tax[\s_-]?id|account[\s_-]?(?:number|no))\s*[:=#-]?\s*[A-Za-z0-9][A-Za-z0-9_-]{4,24}\b/gi;
const QUERY_PAYMENT_CARD = /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g;

/**
 * Whether a run of digits is a payment card number: 13 to 19 digits that pass the Luhn check (`_luhn_valid`).
 * @param {string} candidate
 * @returns {boolean}
 */
export function luhnValid(candidate) {
  const digits = [...candidate].filter((ch) => /\d/.test(ch)).map(Number);
  if (digits.length < 13 || digits.length > 19) return false;
  const parity = digits.length % 2;
  let total = 0;
  digits.forEach((digit, index) => {
    let value = digit;
    if (index % 2 === parity) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    total += value;
  });
  return total % 10 === 0;
}

/** Whether an address is a valid IP address that is not globally reachable. */
function nonGlobal(address) {
  const bare = address.replace(/^\[|\]$/g, "").split("%")[0];
  return isIP(bare) !== 0 && isNonPublicAddress(bare);
}

/** Whether a lowercased label names a credential (`redact_named_assignment`). */
function credentialLabel(label) {
  const plain = label.toLowerCase().replace(/[^a-z0-9]/g, "");
  return QUERY_CREDENTIAL_SUFFIXES.some((suffix) => plain.endsWith(suffix)) && !QUERY_PUBLIC_ASSIGNMENT_SUFFIXES.some((suffix) => plain.endsWith(suffix));
}

/**
 * The credential values of the query's Authorization headers: those whose scheme is a registered one or whose value
 * reads as a credential rather than prose.
 * @param {string} query
 * @returns {string[]}
 */
export function authorizationValues(query) {
  const values = [];
  for (const match of query.matchAll(QUERY_AUTHORIZATION)) {
    const scheme = match[1].toLowerCase().replace(/[^a-z0-9-]/g, "");
    const credentials = match[2];
    if (REGISTERED_AUTH_SCHEMES.includes(scheme) || CREDENTIAL_SHAPE.test(credentials)) {
      values.push(credentials, ...credentials.split(/[ \t]*,[ \t]*/).map((part) => part.split("=").slice(1).join("=")).filter((part) => part.length >= 8));
    }
  }
  return values;
}

/**
 * The query's words after the plain passes (`_redact_public_query`).
 * @param {string} query
 * @returns {string[]}
 */
function redactWords(query) {
  let text = query.replace(QUERY_AUTHORIZATION, (whole, scheme, credentials) => {
    const plain = scheme.toLowerCase().replace(/[^a-z0-9-]/g, "");
    return REGISTERED_AUTH_SCHEMES.includes(plain) || CREDENTIAL_SHAPE.test(credentials) ? " " : whole;
  });
  text = text.replace(QUERY_CREDENTIAL, " ");
  text = text.replace(QUERY_NAMED_ASSIGNMENT, (whole, _label, _value, _offset, _all, groups) => (credentialLabel(groups.label) ? " " : whole));
  text = text.replace(QUERY_BEARER, " ");
  text = text.replace(QUERY_EMAIL, " ");
  text = text.replace(QUERY_PRIVATE_ID, " ");
  text = text.replace(QUERY_OPAQUE_TOKEN, " ");
  text = text.replace(QUERY_PHONE, " ");
  text = text.replace(QUERY_LABELED_PRIVATE_ID, " ");
  text = text.replace(QUERY_IPV4, (address) => (nonGlobal(address) ? " " : address));
  text = text.replace(QUERY_IPV6, (address) => (nonGlobal(address) ? " " : address));
  text = text.replace(QUERY_PAYMENT_CARD, (digits) => (luhnValid(digits) ? " " : digits));
  return text.split(/\s+/).filter(Boolean);
}

/** A string as a regular expression that matches it literally. */
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A search query with credentials and personal data removed, whitespace collapsed, edges trimmed of punctuation, and
 * at most 500 characters (`_sanitize_public_query`).
 * @param {string} query
 * @returns {string}
 * @throws {Error} PRIVATE_QUERY_ERROR when nothing alphanumeric remains
 */
export function sanitizePublicQuery(query) {
  const text = String(query ?? "");
  const found = authorizationValues(text);
  const pieces = new Set();
  const exact = new Set();
  for (const value of found) {
    const trimmed = value.replace(/[\s"'`,;:()[\]{}<>“”‘’.!?]+$/, "");
    for (const variant of new Set([value, trimmed, trimmed.replace(/=+$/, "")])) {
      if (!variant) continue;
      exact.add(variant);
      exact.add(encodeURIComponent(variant));
      exact.add(encodeURIComponent(variant).replace(/%20/g, "+"));
      for (const piece of [variant, ...variant.split(/\s+/)]) if (piece.length >= 8) pieces.add(piece);
    }
  }
  let words = redactWords(text).filter((word) => ![...pieces].some((piece) => word.includes(piece)));
  let result = words.join(" ");
  if (exact.size) {
    const echo = [...exact].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
    result = result.replace(new RegExp(`(?<![\\w.~+-])(?:${echo})(?![\\w~+-])`, "gi"), " ");
  }
  words = result.split(/\s+/).filter(Boolean);
  result = words.join(" ").replace(/^[ ,;:-]+|[ ,;:-]+$/g, "").slice(0, MAX_QUERY_CHARS);
  if (!/[\p{L}\p{N}]/u.test(result)) throw new Error(PRIVATE_QUERY_ERROR);
  return result;
}
