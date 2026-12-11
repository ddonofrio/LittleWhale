// What the page agent answered, checked before anything acts on it: the page agent shares the page's world, so a
// page can answer in its place, and its errors reach the model outside the untrusted-content fence. Only the page
// agent's own error sentences pass; every field is bounded. Plain functions; the plugin calls them on each answer.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8):
// studio/frontend/src/features/browser/agent/executor.ts (`AGENT_ERRORS`, `agentError`, `checkedAnswer`, `str`, `num`).

/** The page agent's own error messages (page-agent.js); nothing else reaches the model as an error. */
export const AGENT_ERRORS = [
  /^r\d{1,9} is covered by an overlay; snapshot to find its close button, or scroll first\.$/,
  /^r\d{1,9} is not a text field\.$/,
  /^r\d{1,9} is disabled or read-only\.$/,
  /^r\d{1,9} takes a value like (2026-03-14|09:30|2026-03-14T09:30|2026-03|2026-W11|a number such as 42)\.$/,
  /^r\d{1,9} is a radio button; select another option in its group instead\.$/,
  /^r\d{1,9} is a (checkbox|radio|switch); value must be "true", "false" or its own label\. Pick the ref of the option to choose\.$/,
  /^that key does nothing in this field; click or type instead\.$/,
  /^r\d{1,9} has no such option; snapshot it to see its options\.$/,
  /^r\d{1,9} is not a dropdown or checkbox; click it, then click the option\.$/,
  /^r\d{1,9} is no longer on the page; call browser_snapshot for fresh refs\.$/,
  /^this page has too many elements to number; use browser_find\.$/,
  /^the page's own script failed during that action; take a fresh snapshot\.$/,
  /^that point is outside the visible page; take a screenshot to see what is there\.$/,
  /^that point is inside an embedded frame, which the browser tools can't reach\.$/,
  /^the script's page went away before it finished; take a snapshot\.$/,
  /^the page changed under that point; take a screenshot to see it again\.$/,
  /^the page changed while the user was asked, so the script did not run; take a snapshot\.$/,
  /^unknown command$/,
];

/** Said in place of an answer the page gave that the page agent would not (executor.ts `agentError`). */
export const UNRECOGNISED = "the page gave an answer the panel doesn't recognise.";

/**
 * The error the model may read, or the unrecognised sentence (executor.ts `agentError`).
 * @param {unknown} value
 * @returns {string | undefined}
 */
export function agentError(value) {
  if (value === undefined) return undefined;
  const text = typeof value === "string" ? value : "";
  return AGENT_ERRORS.some((pattern) => pattern.test(text)) ? text : UNRECOGNISED;
}

const str = (value, max) => (typeof value === "string" && value.length <= max ? value : undefined);
const num = (value) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);

/**
 * A page agent's answer with every field checked and bounded, or null when it is not one (executor.ts `checkedAnswer`).
 * @param {unknown} value
 * @returns {object | null}
 */
export function checkedAnswer(value) {
  if (!value || typeof value !== "object") return null;
  const raw = /** @type {Record<string, any>} */ (value);
  if (typeof raw.ok !== "boolean") return null;
  const info = raw.info && typeof raw.info === "object" ? raw.info : null;
  return {
    ok: raw.ok,
    error: agentError(raw.error),
    text: typeof raw.text === "string" ? raw.text.slice(0, 200_000) : undefined,
    links: Array.isArray(raw.links) ? raw.links.filter((link) => typeof link === "string" && link.length <= 8192).slice(0, 400) : [],
    note: str(raw.note, 1000),
    navigate: str(raw.navigate, 8192),
    quietMs: typeof raw.quietMs === "number" ? raw.quietMs : undefined,
    x: num(raw.x),
    y: num(raw.y),
    width: num(raw.width),
    height: num(raw.height),
    pending: raw.pending === true,
    hit: str(raw.hit, 16),
    sig: str(raw.sig, 20_000),
    doc: str(raw.doc, 16),
    scrollX: num(raw.scrollX),
    scrollY: num(raw.scrollY),
    scrolls: num(raw.scrolls),
    title: typeof raw.title === "string" ? raw.title.slice(0, 300) : undefined,
    info: info
      ? {
          role: String(info.role ?? "").slice(0, 40),
          name: String(info.name ?? "").slice(0, 200),
          tag: String(info.tag ?? "").slice(0, 40),
          type: String(info.type ?? "").slice(0, 40),
          href: String(info.href ?? "").slice(0, 8192),
          autocomplete: String(info.autocomplete ?? "").slice(0, 200),
          formMethod: String(info.formMethod ?? "").slice(0, 10),
          formAction: String(info.formAction ?? "").slice(0, 8192),
          formHasPassword: info.formHasPassword === true,
          formPasswordFilled: info.formPasswordFilled === true,
          submits: info.submits === true,
          ...(typeof info.option === "string" ? { option: info.option.slice(0, 200) } : {}),
          ...(typeof info.submitter === "string" ? { submitter: info.submitter.slice(0, 200) } : {}),
        }
      : undefined,
  };
}
