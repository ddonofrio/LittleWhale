/** Metadata checks reject incomplete English resources through the same checker used by CI. */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { localeMetadataProblems } from './verify-locale-metadata.ts'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

function fixture(en: unknown = { meta: { title: 'Name {name}', description: 'English description.' } }): string {
  const root = mkdtempSync(join(tmpdir(), 'dsh-locale-meta-'))
  roots.push(root)
  const directory = join(root, 'packages/demo/plugin/locale')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'en.json'), JSON.stringify(en))
  return root
}

it('accepts complete English metadata', () => {
  expect(localeMetadataProblems(fixture())).toEqual([])
})

it('rejects empty English fields', () => {
  expect(localeMetadataProblems(fixture({ meta: { title: '', description: 'Description.' } })).join('\n')).toContain('expected non-empty text')
})

it.each(['zh', 'ja', 'en-XA'])('rejects a non-English %s resource beside en.json', (language) => {
  const root = fixture()
  writeFileSync(join(root, `packages/demo/plugin/locale/${language}.json`), JSON.stringify({ meta: { title: 'Name {name}' } }))
  expect(localeMetadataProblems(root).join('\n')).toContain(`${language}.json: English is the only shipped locale`)
})

it('checks referenced detail documents', () => {
  const root = fixture({ meta: { title: 'Name {name}', detail: 'docs/DETAIL.md' } })
  expect(localeMetadataProblems(root).join('\n')).toContain('missing detail resource')
  mkdirSync(join(root, 'packages/demo/plugin/docs'))
  writeFileSync(join(root, 'packages/demo/plugin/docs/DETAIL.md'), '# Detail\n')
  expect(localeMetadataProblems(root)).toEqual([])
})

it('does not mistake package.json in the locale service package for a translation', () => {
  const root = fixture()
  const directory = join(root, 'packages/client/locale')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'package.json'), '{"name":"locale"}')
  mkdirSync(join(directory, 'src'))
  writeFileSync(join(directory, 'src/index.ts'), 'export {}')
  mkdirSync(join(directory, 'locale'))
  writeFileSync(join(directory, 'locale/en.json'), JSON.stringify({ meta: { title: 'locale' } }))
  expect(localeMetadataProblems(root)).toEqual([])
})

it('rejects an empty discovery', () => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-locale-empty-'))
  roots.push(root)
  expect(localeMetadataProblems(root)).toEqual(['no package locale metadata found'])
})

it('rejects loadable plugins without any locale directory', () => {
  const root = fixture()
  const directory = join(root, 'packages/demo/new-plugin')
  mkdirSync(join(directory, 'src'), { recursive: true })
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-new-plugin' }))
  writeFileSync(join(directory, 'src/index.ts'), 'export function apply() {}')
  expect(localeMetadataProblems(root).join('\n')).toContain('new-plugin/locale')
})

it('checks nested subpath locale resources and package-relative detail files', () => {
  const root = fixture()
  const directory = join(root, 'packages/demo/plugin/locale/tools')
  mkdirSync(directory)
  writeFileSync(join(directory, 'en.json'), JSON.stringify({ meta: { title: 'Tools', detail: 'docs/TOOLS.md' } }))
  expect(localeMetadataProblems(root).join('\n')).toContain('locale/tools')
  mkdirSync(join(root, 'packages/demo/plugin/docs'))
  writeFileSync(join(root, 'packages/demo/plugin/docs/TOOLS.md'), '# Tools\n')
  expect(localeMetadataProblems(root)).toEqual([])
  writeFileSync(join(directory, 'zh.json'), JSON.stringify({ meta: { title: 'Tools', detail: 'docs/TOOLS.md' } }))
  expect(localeMetadataProblems(root).join('\n')).toContain('locale/tools/zh.json')
})

it.each(['../../other/README.md', 'docs\\DETAIL.md', 'docs/DETAIL.txt', '/README.md'])('rejects runtime-invalid detail path %s', (detail) => {
  const root = fixture({ meta: { title: 'Name {name}', description: 'Description.', detail } })
  expect(localeMetadataProblems(root).join('\n')).toMatch(/must (?:be a relative path|name a Markdown file)/u)
})

it('requires sentence punctuation for English descriptions', () => {
  const root = fixture({ meta: { title: 'Name {name}', description: 'Description' } })
  expect(localeMetadataProblems(root).join('\n')).toContain('sentence punctuation')
  writeFileSync(join(root, 'packages/demo/plugin/locale/en.json'), JSON.stringify({ meta: { title: 'Name {name}', description: 'English description.' } }))
  expect(localeMetadataProblems(root)).toEqual([])
})

it('excludes packages formally classified as test helpers', () => {
  const root = fixture()
  const directory = join(root, 'packages/test-support/llm-replay')
  mkdirSync(join(directory, 'src'), { recursive: true })
  writeFileSync(join(directory, 'src/index.ts'), 'export function apply() {}')
  writeFileSync(join(directory, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-llm-replay' }))
  expect(localeMetadataProblems(root)).toEqual([])
})

it.each(['​', '﻿', String.raw`​`, String.raw`﻿`])('rejects invisible characters in JSON resources', (character) => {
  const root = fixture()
  const file = join(root, 'packages/demo/plugin/locale/en.json')
  writeFileSync(file, readFileSync(file, 'utf8').replace('English description.', `English${character} description.`))
  expect(localeMetadataProblems(root).join('\n')).toContain('invisible locale character')
})
