import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '../src/client/index.ts'

/** Synthetic pseudo-locales standing in for language packs. */
const PSEUDO = 'en-XA'
const PSEUDO_REGION = 'en-XA-x1'

function make() {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  return { ctx, locale: new LocaleRuntime(ctx) }
}

describe('package text resolution', () => {
  it('keeps strings verbatim without common lookup or interpolation', () => {
    const { ctx, locale } = make()
    ctx.effect(() => locale.register('common', 'en', { retry: 'Try again' }), 'test: common dictionary')

    expect(locale.resolveText('retry')).toBe('retry')
    expect(locale.resolveText('Hello, {name}')).toBe('Hello, {name}')
    expect(locale.resolveText('')).toBe('')
    expect(locale.resolveText({ en: 'retry' })).toBe('retry')
  })

  it('resolves English by default and ignores map entries for unregistered languages', () => {
    const { locale } = make()
    const snapshot = locale.getSnapshot()
    expect(locale.resolveText({ en: 'Tools', 'en-xa': '[!! Tools !!]' })).toBe('Tools')
    expect(locale.resolveText({ en: '' })).toBe('')
    expect(locale.getSnapshot()).toBe(snapshot)
    expect(snapshot.locales.map(item => item.id)).toEqual(['en'])
  })

  it('resolves the active language-pack field without registering map languages', () => {
    const { ctx, locale } = make()
    ctx.effect(() => locale.addLanguage({ id: PSEUDO, label: '[!! English !!]', fallback: 'en' }), 'test: pseudo-locale')
    locale.setLocale(PSEUDO)
    const title = { en: 'Tools', 'en-xa': '[!! Tools !!]' }

    expect(locale.resolveText(title)).toBe('[!! Tools !!]')
    expect(locale.resolveText({ en: 'English description' })).toBe('English description')
    expect(locale.resolveText({ en: 'Fallback', 'en-xa': '' })).toBe('')

    locale.setLocale('en')
    expect(locale.resolveText(title)).toBe('Tools')
  })

  it('walks registered regional fallbacks using lowercase map keys', () => {
    const { ctx, locale } = make()
    ctx.effect(() => locale.addLanguage({ id: PSEUDO, label: '[!! English !!]', fallback: 'en' }), 'test: pseudo-locale')
    ctx.effect(() => locale.addLanguage({ id: PSEUDO_REGION, label: '[!! English 1 !!]', fallback: PSEUDO }), 'test: regional pseudo-locale')
    locale.setLocale('EN-xa-X1')

    expect(locale.resolveText({ en: 'Tools', 'en-xa': '[!! Tools !!]', 'en-xa-x1': '[!! Tools 1 !!]' })).toBe('[!! Tools 1 !!]')
    expect(locale.resolveText({ en: 'Tools', 'en-xa': '[!! Tools !!]' })).toBe('[!! Tools !!]')
    expect(locale.resolveText({ en: 'Tools' })).toBe('Tools')
  })

  it('uses English across an unloaded fallback and follows its replacement', () => {
    const { ctx, locale } = make()
    const removeParent = locale.addLanguage({ id: PSEUDO, label: '[!! English !!]', fallback: 'en' })
    ctx.effect(() => removeParent, 'test: pseudo-locale')
    ctx.effect(() => locale.addLanguage({ id: PSEUDO_REGION, label: '[!! English 1 !!]', fallback: PSEUDO }), 'test: regional pseudo-locale')
    locale.setLocale(PSEUDO_REGION)
    const text = { en: 'Tools', 'en-xa': '[!! Tools !!]' }

    expect(locale.resolveText(text)).toBe('[!! Tools !!]')
    removeParent()
    expect(locale.resolveText(text)).toBe('Tools')
    ctx.effect(() => locale.addLanguage({ id: PSEUDO, label: '[!! English !!]', fallback: 'en' }), 'test: replacement pseudo-locale')
    expect(locale.resolveText(text)).toBe('[!! Tools !!]')
  })
})
