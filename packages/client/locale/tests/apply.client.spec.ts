/** locale apply wiring: service + English common dictionary provision,
 * Host preference adoption (English fallback for unregistered ids), and
 * language-pack registration through a synthetic pseudo-locale. */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { apply as settingsApply, inject as settingsInject } from '@deepseek-ai/dsh-client-ui-settings/client'
import { TestRemote } from '@deepseek-ai/dsh-client-test-runtime'
import { apply, inject } from '@deepseek-ai/dsh-client-locale/client'
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { LOCALE_SETTINGS_NAMESPACE, LocaleSettingsSchema } from '../src/locale-settings.ts'

/** Synthetic pseudo-locale exercising the language-pack path without a real language. */
const PSEUDO = 'en-XA'

async function bench(preference?: string) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  let revision = 0
  const namespace = () => ({
    ns: LOCALE_SETTINGS_NAMESPACE,
    schema: LocaleSettingsSchema.toJSON(),
    value: preference === undefined ? {} : { preference },
    autoGenerate: true, applies: 'live' as const,
    secrets: [],
    revision,
  })
  const describe = vi.fn(async () => ({
    ok: true as const,
    value: { writable: true, hasDocument: true, namespaces: [namespace()] },
  }))
  const mutate = vi.fn(async (_ns: string, ops: { value: string }[]) => {
    preference = ops[0]!.value
    revision += 1
    return { ok: true as const, value: namespace() }
  })
  const events = new TestRemote(ctx, { settings: { describe, mutate } })
  await ctx.plugin({ inject: [...settingsInject], apply: settingsApply }).await()
  return {
    ctx, describe, mutate, events,
    setHostPreference: (next: string | undefined) => { preference = next; revision += 1 },
  }
}

describe('locale apply', () => {
  it('declares the slot service', () => {
    expect(inject).toEqual(['slots', 'remote', 'configForms'])
  })

  it('provides the service with the English common dictionary and registers no settings row', async () => {
    const b = await bench()
    onTestFinished(() => b.ctx.fiber.dispose())
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const locale = b.ctx.get('locale') as LocaleRuntime
    expect(locale.getLocale().active).toBe('en')
    expect(locale.getLocale().locales).toEqual([{ id: 'en', label: 'English' }])
    // The English common seat is occupied; no other shipped locale exists.
    expect(() => locale.register('common', 'en', {})).toThrow('already has locale')
    expect(locale.bind('common')('cancel')).toBe('Cancel')
    const slots = b.ctx.get('slots') as SlotRegistry
    expect(slots.entries('settings.general.item')).toHaveLength(0)
  })

  it('keeps English for a stored preference naming an unregistered language, without rewriting it', async () => {
    const b = await bench('zh')
    onTestFinished(() => b.ctx.fiber.dispose())
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const locale = b.ctx.get('locale') as LocaleRuntime
    await vi.waitFor(() => { expect(b.describe).toHaveBeenCalled() })
    expect(locale.getLocale().active).toBe('en')
    expect(locale.bind('common')('cancel')).toBe('Cancel')
    expect(b.mutate).not.toHaveBeenCalled()
  })

  it('restores a language-pack preference from the Host and returns to English when the pack unloads', async () => {
    const b = await bench(PSEUDO)
    onTestFinished(() => b.ctx.fiber.dispose())
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const locale = b.ctx.get('locale') as LocaleRuntime
    await vi.waitFor(() => { expect(b.describe).toHaveBeenCalled() })
    expect(locale.getLocale().active).toBe('en')

    const languagePack = b.ctx.plugin({
      inject: ['locale'],
      apply: (packCtx) => {
        packCtx.effect(
          () => packCtx.locale.addLanguage({ id: PSEUDO, label: '[!! English !!]', fallback: 'en' }),
          'test language pack registration',
        )
        packCtx.effect(
          () => packCtx.locale.register('common', PSEUDO, { cancel: '[!! Cancel !!]' }),
          'test language pack dictionary',
        )
      },
    })
    await languagePack.await()
    await vi.waitFor(() => { expect(locale.getLocale().active).toBe(PSEUDO) })
    expect(locale.bind('common')('cancel')).toBe('[!! Cancel !!]')
    // Keys the pack omits fall back to English.
    expect(locale.bind('common')('close')).toBe('Close')

    await languagePack.dispose()
    expect(locale.getLocale().active).toBe('en')
    expect(locale.getLocale().locales.map(option => option.id)).toEqual(['en'])
    expect(locale.bind('common')('cancel')).toBe('Cancel')
    expect(b.mutate).not.toHaveBeenCalled()
  })

  it('persists an explicit language-pack selection through the Host', async () => {
    const b = await bench()
    onTestFinished(() => b.ctx.fiber.dispose())
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const locale = b.ctx.get('locale') as LocaleRuntime
    locale.addLanguage({ id: PSEUDO, label: '[!! English !!]', fallback: 'en' })
    locale.setLocale(PSEUDO)
    await vi.waitFor(() => { expect(b.mutate).toHaveBeenCalledOnce() })
    expect(b.mutate.mock.calls.at(-1)?.[1]).toEqual([{ op: 'set', path: ['preference'], value: PSEUDO }])
  })

  it('loads and refreshes the explicit Host preference after nonblocking activation', async () => {
    const b = await bench()
    onTestFinished(() => b.ctx.fiber.dispose())
    await b.ctx.plugin({ inject: [...inject], apply }).await()
    const locale = b.ctx.get('locale') as LocaleRuntime
    locale.addLanguage({ id: PSEUDO, label: '[!! English !!]', fallback: 'en' })
    // The shared mirror read once at bench time; a Host-side change reaches it
    // through the document invalidation, exactly as production announces one.
    b.setHostPreference(PSEUDO)
    b.events.emit('settings/document-updated', [LOCALE_SETTINGS_NAMESPACE, 0])
    await vi.waitFor(() => { expect(locale.getLocale().active).toBe(PSEUDO) })
    // A cleared preference returns to English.
    b.setHostPreference(undefined)
    b.events.emit('settings/document-updated', [LOCALE_SETTINGS_NAMESPACE, 0])
    await vi.waitFor(() => { expect(locale.getLocale().active).toBe('en') })
    expect(b.mutate).not.toHaveBeenCalled()
  })

  it('teardown withdraws the service', async () => {
    const b = await bench()
    onTestFinished(() => b.ctx.fiber.dispose())
    const fiber = b.ctx.plugin({ inject: [...inject], apply })
    await fiber.await()
    expect(b.ctx.get('locale')).toBeDefined()
    await fiber.dispose()
    expect(b.ctx.get('locale')).toBeUndefined()
  })
})
