/**
 * Gate for the English-only UI copy decision: English is the only shipped
 * locale, so first-party package sources declare and register `en`
 * dictionaries only, and the English copy stays free of translation-service
 * artifacts (zero-width spaces, byte-order marks).
 *
 * The sweep reads every workspace package's `src` through the TypeScript AST
 * and never executes package code. It flags:
 * - exported dictionaries named for another language (`zh`, `jaSettings`, `settingsDe` …);
 * - single-locale registrations for another language (`register(ns, 'zh', …)`);
 * - object-form registrations carrying another language (`register(ns, { en, zh })`);
 * - inline localized maps pairing `en` with another language (`{ en: '…', zh: '…' }`).
 */

import type { Dirent } from 'node:fs'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

import { hasInvisibleLocaleCharacters } from './shipped-locales.ts'

const root = fileURLToPath(new URL('..', import.meta.url))

/** Language ids that used to ship and must not come back as first-party dictionaries. */
const FORMER_LOCALES = ['zh', 'ja', 'es', 'fr', 'de', 'ru', 'pt', 'ko', 'it'] as const

/** Repo-relative path with `/` separators. */
function relative(file: string): string {
  return file.slice(root.length).replaceAll('\\', '/')
}

/**
 * Directory entries, treating only a genuinely absent directory as empty, so
 * an I/O failure cannot silently narrow the sweep.
 */
function readEntries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

function walk(dir: string, out: string[]): void {
  for (const entry of readEntries(dir)) {
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.tsx?$/u.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(full)
  }
}

/** Every TypeScript source file under each workspace package's `src`. */
function sourceFiles(): string[] {
  const files: string[] = []
  const packagesRoot = resolve(root, 'packages')
  for (const group of readEntries(packagesRoot).filter(entry => entry.isDirectory())) {
    for (const pkg of readEntries(resolve(packagesRoot, group.name)).filter(entry => entry.isDirectory())) {
      walk(resolve(packagesRoot, group.name, pkg.name, 'src'), files)
    }
  }
  return files.sort()
}

/** Look through `satisfies`/`as`/parenthesized wrappers. */
function unwrap(node: ts.Expression | undefined): ts.Expression | undefined {
  let current = node
  while (current !== undefined
    && (ts.isSatisfiesExpression(current) || ts.isAsExpression(current) || ts.isParenthesizedExpression(current))) {
    current = current.expression
  }
  return current
}

/** Property names of an object literal, including shorthand properties. */
function propertyNames(literal: ts.ObjectLiteralExpression): string[] {
  return literal.properties.flatMap((property) => {
    if (ts.isShorthandPropertyAssignment(property)) return [property.name.text]
    if (ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))) {
      return [property.name.text]
    }
    return []
  })
}

/** The former locale a dictionary export name declares (`zh`, `zhSettings`, `settingsZh`), if any. */
function formerLocaleOf(name: string): string | undefined {
  for (const locale of FORMER_LOCALES) {
    const suffix = locale[0]!.toUpperCase() + locale[1]!
    if (name === locale) return locale
    if (name.startsWith(locale) && /[A-Z]/u.test(name[2] ?? '')) return locale
    if (name.endsWith(suffix) && name.length > 2) return locale
  }
  return undefined
}

/** Former-locale problems and English-copy hygiene problems in one source file. */
function problemsIn(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  const rel = relative(file)
  const problems: string[] = []
  const declaresEnglish = /\ben\b|\ben[A-Z]|En\b/u.test(text)
  if (declaresEnglish && hasInvisibleLocaleCharacters(text)) problems.push(`${rel}: invisible locale character`)
  if (!/\b(?:zh|ja|es|fr|de|ru|pt|ko|it)\b|\b(?:zh|ja|es|fr|de|ru|pt|ko|it)[A-Z]|(?:Zh|Ja|Es|Fr|De|Ru|Pt|Ko|It)\b/u.test(text)) return problems
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ESNext, true)
  const site = (node: ts.Node): string => `${rel}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`

  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    if (statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword) !== true) continue
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) continue
      const literal = unwrap(declaration.initializer)
      if (literal === undefined || !ts.isObjectLiteralExpression(literal)) continue
      const locale = formerLocaleOf(declaration.name.text)
      if (locale !== undefined) problems.push(`${site(declaration)}: exports ${locale} dictionary ${declaration.name.text}`)
    }
  }

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : undefined
      if (name === 'register' && node.arguments.length >= 2) {
        const tag = node.arguments[1]
        if (tag !== undefined && ts.isStringLiteral(tag) && FORMER_LOCALES.some(id => id === tag.text.toLowerCase().split('-')[0])) {
          problems.push(`${site(node)}: registers a ${tag.text} dictionary`)
        }
      }
    }
    if (ts.isObjectLiteralExpression(node)) {
      const names = propertyNames(node)
      if (names.includes('en')) {
        const former = names.filter(key => FORMER_LOCALES.some(id => id === key))
        if (former.length > 0) problems.push(`${site(node)}: localized map or registration carries ${former.join(', ')} beside en`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return problems
}

describe('shipped locale dictionaries', () => {
  it('declares and registers English dictionaries only, without invisible characters', () => {
    const files = sourceFiles()
    // Guard the discovery itself: a narrowed sweep would pass while checking nothing.
    expect(files.length).toBeGreaterThan(500)
    expect(files.flatMap(problemsIn)).toEqual([])
  })

  it('recognizes the dictionary shapes it guards', () => {
    expect(['zh', 'zhSettings', 'settingsZh', 'ja', 'commonDe'].map(formerLocaleOf)).toEqual(['zh', 'zh', 'zh', 'ja', 'de'])
    expect(['en', 'enSettings', 'settingsEn', 'zhang', 'item', 'mode', 'Italic'].map(formerLocaleOf))
      .toEqual([undefined, undefined, undefined, undefined, undefined, undefined, undefined])
  })
})
