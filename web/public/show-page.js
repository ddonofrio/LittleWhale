// How the Web draws a page a harness showed (the `render_html` tool's `show` event): only in an iframe with
// `sandbox="allow-scripts"` from `srcdoc`, never with `allow-same-origin`, so the page runs in an opaque origin with no
// access to the Web, its storage, or its cookies. A page whose code does not reach the network gets none: a content
// security policy put at the head of its document lets it load nothing from an address, send no form, and run only
// its own inline code; the frame's `csp` attribute asks the same of any document it navigates to. Shared by the
// browser and the tests.

/** The policy of a page without network access: inline code and styles, data and blob URLs, nothing else. */
export const OFFLINE_POLICY = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; frame-src 'none'; worker-src blob: data:; base-uri 'none'";

/**
 * A page's document with the offline policy first in its head, so it holds before anything of the page loads.
 * @param {string} html
 * @returns {string}
 */
export function offlineDocument(html) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${OFFLINE_POLICY}">`;
  const text = String(html ?? "");
  const head = /<head(\s[^>]*)?>/i.exec(text);
  if (head) return `${text.slice(0, head.index + head[0].length)}${meta}${text.slice(head.index + head[0].length)}`;
  const doctype = /^\s*<!doctype[^>]*>/i.exec(text);
  const at = doctype ? doctype[0].length : 0;
  return `${text.slice(0, at)}<head>${meta}</head>${text.slice(at)}`;
}

/**
 * The attributes of the frame a page is drawn in: always sandboxed with scripts only, its document the page itself;
 * offline unless the page reaches the network.
 * @param {string} html
 * @param {boolean} network
 * @returns {{ sandbox: string, srcdoc: string, csp: string | null, referrerpolicy: string }}
 */
export function pageFrame(html, network) {
  return { sandbox: "allow-scripts", srcdoc: network ? String(html ?? "") : offlineDocument(html), csp: network ? null : OFFLINE_POLICY, referrerpolicy: "no-referrer" };
}
