/** Retired `/en/` URLs forward to the same page at the English site root. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { docsPages, type DocsPage } from '../docs.ts'
import { emitLegacyLocaleRedirects, legacyLocaleRedirectHtml, legacyLocaleRedirects } from '../redirects.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function outDir(): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-doc-redirects-'))
  roots.push(root)
  return root
}

const pages: DocsPage[] = [
  { source: 'docs/home.md', route: 'index.md', label: 'Home', sidebar: null, section: 'Home', order: 0 },
  { source: 'docs/quickstart.md', route: 'guide/quickstart.md', label: 'Quickstart', sidebar: 'guide', section: 'Guide', order: 1 },
  { source: 'docs/architecture.md', route: 'reference/index.md', label: 'Architecture', sidebar: 'reference', section: 'Concepts', order: 0 },
]

/** Run a redirect page's script against a stand-in `location`. */
function followScript(html: string, search: string, hash: string): string | undefined {
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1]
  if (script === undefined) throw new Error('Redirect page carries no script.')
  const replace = vi.fn<(url: string) => void>()
  // The implied-eval ban targets accidental string execution, not the
  // generated page's own script under test.
  // oxlint-disable-next-line typescript/no-implied-eval
  const run = new Function('location', script) as (location: { search: string; hash: string; replace: (url: string) => void }) => void
  run({ search, hash, replace })
  return replace.mock.calls[0]?.[0]
}

describe('legacy locale redirects', () => {
  it('maps every retired route, the home included, onto its root equivalent under the base', () => {
    expect(legacyLocaleRedirects('/deepseek-harness/', pages)).toEqual([
      { file: 'en/index.html', target: '/deepseek-harness/' },
      { file: 'en/guide/quickstart.html', target: '/deepseek-harness/guide/quickstart' },
      { file: 'en/reference/index.html', target: '/deepseek-harness/reference/' },
    ])
    expect(legacyLocaleRedirects('/', pages).map(redirect => redirect.target)).toEqual(['/', '/guide/quickstart', '/reference/'])
  })

  it('covers every published page without landing on a published route', () => {
    const redirects = legacyLocaleRedirects('/')
    expect(redirects).toHaveLength(docsPages.length)
    const files = new Set(redirects.map(redirect => redirect.file))
    expect(files.size).toBe(redirects.length)
    for (const page of docsPages) {
      expect(files, page.route).toContain(`en/${page.route.replace(/\.md$/, '.html')}`)
      expect(files, page.route).not.toContain(page.route.replace(/\.md$/, '.html'))
    }
  })

  it('refuses two pages emitting one redirect', () => {
    expect(() => legacyLocaleRedirects('/', [...pages, { ...pages[1]!, source: 'docs/other.md' }]))
      .toThrow('two pages emit redirect "en/guide/quickstart.html"')
  })

  it('forwards with the query and fragment and falls back without JavaScript', () => {
    const html = legacyLocaleRedirectHtml('/deepseek-harness/guide/quickstart')
    expect(html).toContain('<meta http-equiv="refresh" content="0; url=/deepseek-harness/guide/quickstart">')
    expect(html).toContain('<link rel="canonical" href="/deepseek-harness/guide/quickstart">')
    expect(html).toContain('<meta name="robots" content="noindex">')
    expect(html).toContain('<a href="/deepseek-harness/guide/quickstart">')
    expect(html.indexOf('<script>')).toBeLessThan(html.indexOf('http-equiv="refresh"'))
    expect(followScript(html, '?from=nav', '#install')).toBe('/deepseek-harness/guide/quickstart?from=nav#install')
    expect(followScript(html, '', '')).toBe('/deepseek-harness/guide/quickstart')
  })

  it('escapes a target that could break out of its attribute or script', () => {
    const html = legacyLocaleRedirectHtml('/a"b</script><x>')
    expect(html).not.toContain('</script><x>')
    expect(html).toContain('href="/a&quot;b&lt;/script&gt;&lt;x&gt;"')
    expect(followScript(html, '', '#h')).toBe('/a"b</script><x>#h')
  })

  it('writes one redirect page per route into the build output', () => {
    const out = outDir()
    emitLegacyLocaleRedirects(out, '/x/', pages)
    expect(readFileSync(join(out, 'en/index.html'), 'utf8')).toBe(legacyLocaleRedirectHtml('/x/'))
    expect(readFileSync(join(out, 'en/guide/quickstart.html'), 'utf8')).toBe(legacyLocaleRedirectHtml('/x/guide/quickstart'))
    expect(readFileSync(join(out, 'en/reference/index.html'), 'utf8')).toBe(legacyLocaleRedirectHtml('/x/reference/'))
  })

  it('refuses to overwrite a file the build already produced and writes nothing', () => {
    const out = outDir()
    mkdirSync(join(out, 'en/reference'), { recursive: true })
    writeFileSync(join(out, 'en/reference/index.html'), 'built page\n')
    expect(() => {
      emitLegacyLocaleRedirects(out, '/', pages)
    }).toThrow('would overwrite an existing build file')
    expect(readFileSync(join(out, 'en/reference/index.html'), 'utf8')).toBe('built page\n')
    expect(existsSync(join(out, 'en/index.html'))).toBe(false)
  })
})
