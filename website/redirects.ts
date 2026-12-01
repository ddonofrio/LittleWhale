/**
 * Static redirects from the retired `/en/` route tree to the English site root.
 *
 * The site once served Chinese at `/` and English under `/en/`. English now
 * owns the root, and GitHub Pages offers no server-side redirect rules, so the
 * build writes one small HTML page per retired route that forwards the reader,
 * keeping any query and fragment, to the same page at the root.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { docsPages, routeLink, type DocsPage } from './docs.ts'

/** Route prefix of the retired English tree, without slashes. */
const LEGACY_LOCALE_PREFIX = 'en'

/** One redirect page the build emits. */
export interface LegacyLocaleRedirect {
  /** Output-relative HTML file served at the retired URL. */
  file: string
  /** Site-absolute URL, including the base, the reader lands on. */
  target: string
}

/**
 * HTML file VitePress emits for a route under `cleanUrls`, relative to the output root.
 *
 * @param route - Manifest route, including its `.md` suffix.
 * @returns `index.html` for index routes and `<stem>.html` for every other route.
 */
function builtHtmlFile(route: string): string {
  return route.replace(/\.md$/, '.html')
}

/**
 * Every redirect page that keeps a retired `/en/` URL working.
 *
 * @param base - Site base path, carrying leading and trailing slashes.
 * @param pages - Published pages, defaulting to the publication manifest.
 * @returns One redirect per page, the `/en/` home included, in manifest order.
 * @throws When two pages would emit the same redirect file.
 */
export function legacyLocaleRedirects(base: string, pages: readonly DocsPage[] = docsPages): LegacyLocaleRedirect[] {
  const seen = new Set<string>()
  return pages.map((page) => {
    const file = `${LEGACY_LOCALE_PREFIX}/${builtHtmlFile(page.route)}`
    if (seen.has(file)) throw new Error(`website/redirects: two pages emit redirect ${JSON.stringify(file)}.`)
    seen.add(file)
    return { file, target: `${base}${routeLink(page.route).slice(1)}` }
  })
}

function escapeAttribute(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

/**
 * The HTML document of one redirect page.
 *
 * The script runs first and carries the query and fragment, which a refresh
 * cannot; the refresh and the link remain for readers without JavaScript.
 *
 * @param target - Site-absolute URL the page forwards to.
 * @returns A complete, self-contained HTML document.
 */
export function legacyLocaleRedirectHtml(target: string): string {
  const href = escapeAttribute(target)
  // `<` is escaped so no target can close the script element early.
  const script = JSON.stringify(target).replaceAll('<', '\\u003c')
  return [
    '<!DOCTYPE html>',
    '<html lang="en-US">',
    '<head>',
    '<meta charset="utf-8">',
    '<title>Redirecting…</title>',
    '<meta name="robots" content="noindex">',
    `<link rel="canonical" href="${href}">`,
    `<script>location.replace(${script} + location.search + location.hash)</script>`,
    `<meta http-equiv="refresh" content="0; url=${href}">`,
    '</head>',
    '<body>',
    `<p>This page has moved to <a href="${href}">${href}</a>.</p>`,
    '</body>',
    '</html>',
    '',
  ].join('\n')
}

/**
 * Write every retired-route redirect into a built site.
 *
 * @param outDir - Build output directory to emit into.
 * @param base - Site base path, carrying leading and trailing slashes.
 * @param pages - Published pages, defaulting to the publication manifest.
 * @throws When a redirect would overwrite a file the build already produced.
 */
export function emitLegacyLocaleRedirects(outDir: string, base: string, pages: readonly DocsPage[] = docsPages): void {
  const redirects = legacyLocaleRedirects(base, pages)
  for (const { file } of redirects) {
    if (existsSync(resolve(outDir, file))) {
      throw new Error(`website/redirects: redirect ${JSON.stringify(file)} would overwrite an existing build file.`)
    }
  }
  for (const { file, target } of redirects) {
    const output = resolve(outDir, file)
    mkdirSync(dirname(output), { recursive: true })
    writeFileSync(output, legacyLocaleRedirectHtml(target))
  }
}
