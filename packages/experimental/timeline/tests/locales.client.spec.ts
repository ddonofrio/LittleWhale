// @vitest-environment jsdom
import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { describe, expect, it } from 'vitest'
import { dictionaries, en } from '../src/client/locales.ts'

describe('Timeline labels', () => {
  it('registers its dictionary without changing the language list', async () => {
    const ctx = new Context()
    const locale = new LocaleRuntime(ctx)
    try {
      const before = locale.getSnapshot().locales.map(item => item.id)
      const off = locale.register('timeline', dictionaries)
      expect(locale.getSnapshot().locales.map(item => item.id)).toEqual(before)
      expect(before).toEqual(['en'])
      expect(locale.bind('timeline')('title')).toBe(en.title)
      off()
      expect(locale.bind('timeline')('title')).toBe('title')
    } finally {
      await ctx.fiber.dispose()
    }
  })
  it('resolves English, preserves placeholders, and follows an external pseudo-locale fallback chain', async () => {
    const ctx = new Context()
    const locale = new LocaleRuntime(ctx)
    try {
      const stop = locale.register('timeline', dictionaries)
      for (const [id, dictionary] of Object.entries(dictionaries)) {
        expect(Object.keys(dictionary).sort()).toEqual(Object.keys(en).sort())
        locale.setLocale(id)
        expect(locale.bind('timeline')('title')).toBe(dictionary.title)
        expect(locale.bind('timeline')('levelSummary', { level: 2, period: '1h' })).not.toMatch(
          /\{(?:level|period)\}/u,
        )
        for (const key of ['completedWork', 'activeWork', 'pendingWork', 'blockedWork'] as const) {
          const text = locale.bind('timeline')(key, { count: 2, percent: '29.48' })
          expect(text).toContain('2')
          expect(text).toContain('29.48')
          expect(text).not.toMatch(/\{(?:count|percent)\}/u)
        }
      }
      locale.addLanguage({ id: 'en-XA', label: '[!! English !!]', fallback: 'en' })
      locale.setLocale('en-XA')
      expect(locale.bind('timeline')('title')).toBe(en.title)
      stop()
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
