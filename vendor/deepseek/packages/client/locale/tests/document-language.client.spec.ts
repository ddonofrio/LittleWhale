// @vitest-environment jsdom
/**
 * `<html lang>` tracks the active locale: `en` for the shipped product, the
 * language-pack id while one is selected. Assistive technology and browser
 * features read this attribute, so a stale value misreports the document
 * language rather than merely looking untidy.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { apply as settingsApply, inject as settingsInject } from '@deepseek-ai/dsh-client-ui-settings/client'
import { TestRemote } from '@deepseek-ai/dsh-client-test-runtime'
import { apply, inject } from '@deepseek-ai/dsh-client-locale/client'
import type { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { LOCALE_SETTINGS_NAMESPACE, LocaleSettingsSchema } from '../src/locale-settings.ts'

/** Synthetic pseudo-locale standing in for a language pack. */
const PSEUDO = 'en-XA'

/** Boot the plugin over a stub Host settings document. */
async function bench(preference?: string) {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  let stored = preference
  let revision = 0
  const namespace = () => ({
    ns: LOCALE_SETTINGS_NAMESPACE,
    schema: LocaleSettingsSchema.toJSON(),
    value: stored === undefined ? {} : { preference: stored },
    autoGenerate: true, applies: 'live' as const,
    secrets: [],
    revision,
  })
  const describeRpc = vi.fn(async () => ({
    ok: true as const,
    value: { writable: true, hasDocument: true, namespaces: [namespace()] },
  }))
  const mutate = vi.fn(async (_ns: string, ops: { value: string }[]) => {
    stored = ops[0]!.value
    revision += 1
    return { ok: true as const, value: namespace() }
  })
  // The settings transport and the forwarded-event port the plugin injects.
  new TestRemote(ctx, { settings: { describe: describeRpc, mutate } })
  await ctx.plugin({ inject: [...settingsInject], apply: settingsApply }).await()
  await ctx.plugin({ inject: [...inject], apply }).await()
  return { ctx, locale: ctx.get('locale') as LocaleRuntime, describeRpc }
}

const langOf = (): string => document.documentElement.lang

describe('document language', () => {
  beforeEach(() => {
    // The plugin must not depend on the served markup's value.
    document.documentElement.lang = 'en-XB'
  })

  it('states English at activation, not the value the markup shipped', async () => {
    const { locale } = await bench()
    expect(locale.getLocale().active).toBe('en')
    expect(langOf()).toBe('en')
  })

  it('stays English for a stored preference naming an unregistered language', async () => {
    const { locale, describeRpc } = await bench('zh')
    await vi.waitFor(() => { expect(describeRpc).toHaveBeenCalled() })
    expect(locale.getLocale().active).toBe('en')
    expect(langOf()).toBe('en')
  })

  it('follows a language-pack switch in both directions', async () => {
    const { locale } = await bench()
    locale.addLanguage({ id: PSEUDO, label: '[!! English !!]', fallback: 'en' })
    locale.setLocale(PSEUDO)
    expect(langOf()).toBe(PSEUDO)
    locale.setLocale('en')
    expect(langOf()).toBe('en')
  })

  it('does not rewrite the document language for catalog changes with the same active locale', async () => {
    const { locale } = await bench()
    const observer = new MutationObserver(() => {})
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
    try {
      const remove = locale.addLanguage({ id: PSEUDO, label: '[!! English !!]', fallback: 'en' })
      expect(observer.takeRecords()).toHaveLength(0)
      remove()
      expect(observer.takeRecords()).toHaveLength(0)
      locale.register('ns', 'en', { k: 'v' })
      expect(observer.takeRecords()).toHaveLength(0)
      expect(langOf()).toBe('en')
    } finally {
      observer.disconnect()
    }
  })
})
