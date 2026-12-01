// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { stubConfigForm, type StubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import type { LocaleSettings, LocaleSnapshot } from '@deepseek-ai/dsh-client-locale/client'
import { en } from '../src/locales/en.ts'
import { FALLBACK_LOCALE, LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'

/**
 * Synthetic pseudo-locales: generic mechanism specs that need a second
 * language use these instead of a real one (English is the only shipped locale).
 */
const PSEUDO = 'en-XA'
const PSEUDO_REGION = 'en-XA-x1'
const PSEUDO_OTHER = 'en-XB'
const pseudo = (text: string): string => `[!! ${text} !!]`
const addPseudo = (svc: LocaleRuntime, id = PSEUDO, fallback = 'en'): (() => void) =>
  svc.addLanguage({ id, label: pseudo(id), fallback })

const make = (host?: StubConfigForm<LocaleSettings>): {
  ctx: Context
  svc: LocaleRuntime
  events: LocaleSnapshot[]
} => {
  const ctx = new Context()
  const events: LocaleSnapshot[] = []
  ctx.on('locale/change', (snapshot) => { events.push(snapshot) })
  return { ctx, svc: new LocaleRuntime(ctx, host?.scope), events }
}

describe('LocaleRuntime', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('starts with exactly the shipped English locale', () => {
    const { svc } = make()
    expect(FALLBACK_LOCALE).toBe('en')
    expect(svc.getLocale().active).toBe('en')
    expect(svc.getLocale().locales).toEqual([{ id: 'en', label: 'English' }])
  })

  it('ignores the browser language: no detection, English opens', () => {
    vi.stubGlobal('navigator', { languages: [PSEUDO, PSEUDO_OTHER], language: PSEUDO })
    const { svc } = make()
    expect(svc.getLocale().active).toBe('en')
    addPseudo(svc)
    expect(svc.getLocale().active).toBe('en')
  })

  it('checks additional dictionaries against the declared namespace and requires the English baseline', () => {
    const { svc } = make()
    addPseudo(svc)
    const pseudoCommon = Object.fromEntries(
      Object.entries(en).map(([key, value]) => [key, pseudo(value)]),
    ) as Record<keyof typeof en, string>
    const dispose = svc.register('common', { en, [PSEUDO]: pseudoCommon })
    svc.setLocale(PSEUDO)
    expect(svc.bind('common')('cancel')).toBe('[!! Cancel !!]')
    dispose()
    expect(svc.bind('common')('cancel')).toBe('cancel')
    if (false) {
      // @ts-expect-error additional locales require the declared namespace's keys
      svc.register('common', { en, [PSEUDO]: { other: 'x' } })
      // @ts-expect-error the English baseline cannot omit a namespace key
      svc.register('common', { en: {} })
      // @ts-expect-error additional locales do not replace the English baseline
      svc.register('common', { [PSEUDO]: pseudoCommon })
    }
  })

  it('translates through the active-locale -> en -> key chain', () => {
    const { svc } = make()
    addPseudo(svc)
    svc.register('ns', PSEUDO, { hello: pseudo('Hello') })
    svc.register('ns', 'en', { hello: 'Hello', onlyEn: 'English only' })
    const t = svc.bind('ns')
    expect(t('hello')).toBe('Hello')
    svc.setLocale(PSEUDO)
    expect(t('hello')).toBe('[!! Hello !!]')
    // The active locale misses this key; the en fallback supplies it.
    expect(t('onlyEn')).toBe('English only')
    svc.setLocale('en')
    expect(t('missing.key')).toBe('missing.key')
  })

  it('falls through to the common vocabulary after the namespace misses', () => {
    const { svc } = make()
    // The shipped common dictionary is registered by apply; the bench registers
    // it directly to pin the production chain: ns -> common -> key.
    svc.register('common', 'en', { retry: 'Retry' })
    svc.register('ns', 'en', { own: 'Own' })
    const t = svc.bind('ns')
    expect(t('retry')).toBe('Retry')
    expect(t('own')).toBe('Own')
    // common itself must not recurse: a miss inside common echoes the key.
    // (Wide-string ns hits the untyped bind overload — the typed one rejects
    // unknown keys at compile time, which is the point of the typed registry contract.)
    expect(svc.bind('common' as string)('nope')).toBe('nope')
  })

  it('interpolates {name} params and leaves unknown placeholders intact', () => {
    const { svc } = make()
    svc.register('ns', 'en', { greet: 'Hello, {name}! Attempt {n}', partial: '{known} and {unknown}' })
    const t = svc.bind('ns')
    expect(t('greet', { name: 'World', n: 2 })).toBe('Hello, World! Attempt 2')
    expect(t('partial', { known: 'A' })).toBe('A and {unknown}')
  })

  it('bind returns a stable per-namespace function identity', () => {
    const { svc } = make()
    expect(svc.bind('a')).toBe(svc.bind('a'))
    expect(svc.bind('a')).not.toBe(svc.bind('b'))
  })

  it('rejects duplicate (ns, locale) and disposer only removes its own dict', () => {
    const { svc } = make()
    const dispose = svc.register('ns', 'en', { k: 'v1' })
    expect(() => svc.register('ns', 'EN', { k: 'v2' })).toThrow('already has locale')
    dispose()
    const t = svc.bind('ns')
    expect(t('k')).toBe('k')
    svc.register('ns', 'en', { k: 'v2' })
    expect(t('k')).toBe('v2')
    dispose()
    expect(t('k')).toBe('v2')
  })

  it('serves the LocaleFace: snapshot revision moves on switch and registration, subscribers fire, unsubscribe stops them', () => {
    const { svc } = make()
    addPseudo(svc)
    const seen: number[] = []
    const off = svc.subscribe(() => { seen.push(svc.getSnapshot().revision) })
    expect(svc.getSnapshot()).toBe(svc.getLocale())
    const r0 = svc.getSnapshot().revision
    svc.register('ns', 'en', { k: 'v' })
    expect(svc.getSnapshot().revision).toBe(r0 + 1)
    svc.setLocale(PSEUDO)
    expect(seen).toEqual([r0 + 1, r0 + 2])
    off()
    svc.setLocale('en')
    expect(seen).toHaveLength(2)
  })

  it('isolates a throwing subscriber: the rest still see the new revision', () => {
    const { svc } = make()
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const seen: number[] = []
      svc.subscribe(() => { throw new Error('boom') })
      svc.subscribe(() => { seen.push(svc.getSnapshot().revision) })
      svc.register('ns', 'en', { k: 'v' })
      expect(seen).toEqual([1])
      expect(spy).toHaveBeenCalledOnce()
    } finally {
      spy.mockRestore()
    }
  })

  it('register disposer republishes (mounted outlets drop the dead dictionary)', () => {
    const { svc } = make()
    const dispose = svc.register('ns', 'en', { k: 'v' })
    const before = svc.getSnapshot().revision
    dispose()
    expect(svc.getSnapshot().revision).toBe(before + 1)
    // Second run hits the idempotent arm: nothing removed, no republish.
    dispose()
    expect(svc.getSnapshot().revision).toBe(before + 1)
  })

  it('setLocale writes through the scope and republishes only on a real change', () => {
    const host = stubConfigForm<LocaleSettings>()
    const { svc, events } = make(host)
    addPseudo(svc)
    svc.setLocale(PSEUDO)
    expect(svc.getLocale().active).toBe(PSEUDO)
    expect(host.set).toHaveBeenCalledWith('preference', PSEUDO)
    expect(events).toHaveLength(1)
    expect(events[0]).toBe(svc.getLocale())
    // Re-selecting the active locale publishes nothing (no subscriber churn)
    // but still writes.
    svc.setLocale(PSEUDO)
    expect(events).toHaveLength(1)
    expect(host.set).toHaveBeenCalledTimes(2)
  })

  it('persists an explicit pick of the English default', () => {
    const host = stubConfigForm<LocaleSettings>()
    const { svc, events } = make(host)
    expect(host.set).not.toHaveBeenCalled()
    svc.setLocale('en')
    expect(host.set).toHaveBeenCalledWith('preference', 'en')
    expect(events).toHaveLength(0)
  })

  it('setLocale without a host scope stays process-local', () => {
    const { svc, events } = make()
    addPseudo(svc)
    svc.setLocale(PSEUDO)
    expect(svc.getLocale().active).toBe(PSEUDO)
    expect(events).toHaveLength(1)
  })

  it('throws on unknown locale ids', () => {
    const { svc } = make()
    expect(() => { svc.setLocale(PSEUDO_OTHER) }).toThrow('not registered')
  })

  it('registers an external locale for selection, translation, persistence, and reversible disposal', () => {
    const host = stubConfigForm<LocaleSettings>()
    const { svc, events } = make(host)
    svc.register('ns', 'en', { hello: 'Hello' })
    svc.register('ns', 'EN-xa', { hello: pseudo('Hello') })
    const dispose = svc.addLanguage({ id: PSEUDO, label: pseudo('English'), fallback: 'EN' })
    expect(svc.getLocale().locales).toContainEqual({ id: PSEUDO, label: pseudo('English'), fallback: 'en' })

    svc.setLocale('EN-xa')
    expect(svc.getLocale().active).toBe(PSEUDO)
    expect(svc.bind('ns')('hello')).toBe('[!! Hello !!]')
    expect(host.set).toHaveBeenCalledWith('preference', PSEUDO)

    dispose()
    expect(svc.getLocale().active).toBe('en')
    expect(svc.getLocale().locales.map(locale => locale.id)).toEqual(['en'])
    expect(svc.bind('ns')('hello')).toBe('Hello')
    const revision = svc.getLocale().revision
    dispose()
    expect(svc.getLocale().revision).toBe(revision)
    expect(events.map(snapshot => snapshot.active)).toEqual([PSEUDO, 'en'])
  })

  it('uses fallback copy until a language dictionary registers later', () => {
    const { svc } = make()
    svc.register('ns', 'en', { hello: 'Hello' })
    addPseudo(svc)
    svc.setLocale(PSEUDO)
    expect(svc.bind('ns')('hello')).toBe('Hello')

    const revision = svc.getLocale().revision
    svc.register('ns', PSEUDO, { hello: pseudo('Hello') })
    expect(svc.getLocale().revision).toBe(revision + 1)
    expect(svc.bind('ns')('hello')).toBe('[!! Hello !!]')
  })

  it('rejects duplicate and malformed locale definitions', () => {
    const { svc } = make()
    expect(() => svc.addLanguage({ id: 'EN', label: 'Other English', fallback: 'en' }))
      .toThrow('already registered')
    expect(() => svc.addLanguage({ id: 'bad locale', label: 'Bad', fallback: 'en' }))
      .toThrow('not a BCP 47-style tag')
    expect(() => svc.addLanguage({ id: '123', label: 'Numeric', fallback: 'en' }))
      .toThrow('not a BCP 47-style tag')
    expect(() => svc.addLanguage({ id: PSEUDO, label: '   ', fallback: 'en' }))
      .toThrow('label must not be empty')
    expect(() => svc.addLanguage({ id: PSEUDO, label: pseudo('English'), fallback: 'bad tag' }))
      .toThrow('locale fallback')
    expect(() => svc.addLanguage({ id: PSEUDO, label: pseudo('English'), fallback: PSEUDO_OTHER }))
      .toThrow('not registered')
  })

  it('rejects malformed locale ids before dictionary registration', () => {
    const { svc } = make()
    expect(() => svc.register('ns', 'bad locale', { hello: 'Bad' }))
      .toThrow('not a BCP 47-style tag')
    expect(() => svc.register('ns', '123', { hello: 'Numeric' }))
      .toThrow('not a BCP 47-style tag')
    expect(svc.bind('ns')('hello')).toBe('hello')
  })

  it('walks each language fallback recursively for every dictionary key', () => {
    const { svc } = make()
    svc.register('ns', 'en', { base: 'English', shared: 'English shared' })
    svc.register('ns', PSEUDO, { shared: pseudo('shared') })
    svc.register('ns', PSEUDO_REGION, { local: pseudo('local') })
    svc.register('common', 'en', { commonBase: 'Common English' })
    svc.register('common', PSEUDO, { commonShared: pseudo('common') })
    addPseudo(svc)
    addPseudo(svc, PSEUDO_REGION, PSEUDO)
    svc.setLocale(PSEUDO_REGION)
    const t = svc.bind('ns')
    expect(t('local')).toBe('[!! local !!]')
    expect(t('shared')).toBe('[!! shared !!]')
    expect(t('base')).toBe('English')
    expect(t('commonShared')).toBe('[!! common !!]')
    expect(t('commonBase')).toBe('Common English')
  })

  it('rejects a fallback cycle exposed by re-registering an unloaded language', () => {
    const { svc } = make()
    svc.register('ns', 'en', { base: 'English' })
    const removeParent = addPseudo(svc)
    addPseudo(svc, PSEUDO_REGION, PSEUDO)
    svc.setLocale(PSEUDO_REGION)
    removeParent()
    expect(svc.bind('ns')('base')).toBe('English')
    expect(() => addPseudo(svc, PSEUDO_OTHER, PSEUDO_REGION))
      .toThrow(`locale fallback "${PSEUDO}" is not registered`)
    expect(() => addPseudo(svc, PSEUDO, PSEUDO_REGION))
      .toThrow('fallback cycle')
    expect(svc.getLocale().locales.map(locale => locale.id)).toEqual(['en', PSEUDO_REGION])
  })

  it('adopts a saved external locale when its definition registers later', () => {
    const host = stubConfigForm<LocaleSettings>()
    const { svc, events } = make(host)
    host.publish({ status: 'ready', value: { preference: PSEUDO }, revision: 1, writable: true })
    expect(svc.getLocale().active).toBe('en')

    addPseudo(svc)
    expect(svc.getLocale().active).toBe(PSEUDO)
    expect(events.map(snapshot => snapshot.active)).toEqual([PSEUDO])
    expect(host.set).not.toHaveBeenCalled()
  })

  it('falls back to English for a stored preference no language registers, without a migration error or write', () => {
    const host = stubConfigForm<LocaleSettings>()
    const { svc, events } = make(host)
    host.publish({ status: 'ready', value: { preference: 'zh' }, revision: 1, writable: true })
    expect(svc.getLocale().active).toBe('en')
    expect(events).toHaveLength(0)
    expect(host.set).not.toHaveBeenCalled()
  })

  it('adopts a Host preference without writing it back; an absent preference returns to English', () => {
    const host = stubConfigForm<LocaleSettings>()
    const { svc, events } = make(host)
    addPseudo(svc)
    host.publish({ status: 'ready', value: { preference: PSEUDO }, revision: 1, writable: true })
    expect(svc.getLocale().active).toBe(PSEUDO)
    expect(events).toHaveLength(1)
    expect(host.set).not.toHaveBeenCalled()
    host.publish({ value: { preference: PSEUDO }, revision: 2 })
    expect(events).toHaveLength(1)
    host.publish({ value: {}, revision: 3 })
    expect(svc.getLocale().active).toBe('en')
  })

  it('adopts a section already standing at construction and releases its subscription on dispose', async () => {
    const host = stubConfigForm<LocaleSettings>()
    host.publish({ status: 'ready', value: { preference: 'en' }, revision: 1, writable: true })
    const { ctx, svc } = make(host)
    expect(svc.getLocale().active).toBe('en')
    expect(host.listenerCount()).toBe(1)
    await ctx.fiber.dispose()
    expect(host.listenerCount()).toBe(0)
  })

  it('runs outside a browser (node boots)', () => {
    vi.stubGlobal('window', undefined)
    const { svc } = make()
    expect(svc.getLocale().active).toBe('en')
    addPseudo(svc)
    svc.setLocale(PSEUDO)
    expect(svc.getLocale().active).toBe(PSEUDO)
  })
})
