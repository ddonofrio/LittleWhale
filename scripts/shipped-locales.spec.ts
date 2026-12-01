import { readFileSync } from 'node:fs'
import * as desktop from '../apps/desktop/src/locale.ts'
import { readInstallerLocales } from '../apps/desktop/scripts/installer-locales.mjs'
/** English is the only shipped locale across the Client catalog, the Desktop shell and the installer. */
import { expect, it } from 'vitest'
import { SHIPPED_LOCALE_IDS, hasInvisibleLocaleCharacters } from './shipped-locales.ts'

it('ships English only', () => {
  expect(SHIPPED_LOCALE_IDS).toEqual(['en'])
})

it.each(['​', '﻿'])('rejects an invisible translation character', (character) => {
  expect(hasInvisibleLocaleCharacters(`text${character}text`)).toBe(true)
  expect(hasInvisibleLocaleCharacters('normal text')).toBe(false)
})

it('matches the Desktop dictionary and installer resources to the shipped catalog', () => {
  const dictionaries = Object.keys(desktop).filter(name => /^[a-z]{2}$/u.test(name)).sort()
  expect(dictionaries).toEqual([...SHIPPED_LOCALE_IDS])
  expect(desktop.DESKTOP_LOCALE.id).toBe('en')
  expect(readInstallerLocales().map(locale => locale.id)).toEqual(['en_US'])
})

it('rejects invisible characters in the Desktop locale source', () => {
  expect(hasInvisibleLocaleCharacters(readFileSync(new URL('../apps/desktop/src/locale.ts', import.meta.url), 'utf8'))).toBe(false)
})
