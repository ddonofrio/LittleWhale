/**
 * Browser-side locale registry. English is the only shipped locale; the
 * typed dictionary machinery stays so every UI string goes through `t()`, and
 * language-pack plugins may still contribute further locales through
 * {@link LocaleRuntime.addLanguage}. Bound translation functions retain
 * stable identity for injected consumers.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'
import {
  type LocaleDictOf, type LocaleNamespaceMap, type Translate, type TranslateNS,
} from '@deepseek-ai/dsh-client-ui-slots'
// Type-only: the ctx.configForms Context merge.
// Cross-plugin collaboration goes through the service, never a value import
// (client bundle purity gate).
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: pulls the SlotRegistry service merge (ctx.slots).
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import {
  LOCALE_ID_PATTERN, LOCALE_PREFERENCE_FIELD, LOCALE_SETTINGS_NAMESPACE,
  type BuiltInLocaleId, type LocaleId, type LocaleSettings,
} from '../locale-settings.ts'
import { en, type CommonKey } from '../locales/index.ts'

export type { CommonKey } from '../locales/index.ts'
export type { BuiltInLocaleId, LocaleId, LocaleSettings } from '../locale-settings.ts'

// The translate currency lives in ui-slots (the render machinery synthesizes
// the seat); re-exported here so dictionary owners import one package.
// TranslateNS<'model'> is the namespace-addressed developer-facing form.
export type { Translate, TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Shared cross-feature vocabulary, consulted by the lookup chain after the entry's own namespace misses. */
    common: CommonKey
  }
}

/** Locale dictionary: flat key to template string ({name} placeholders). */
export type LocaleDict = Record<string, string>

/** Input accepted when a language-pack plugin adds a selectable language. */
export interface LanguageRegistration {
  /** Stable BCP 47-style id stored as the locale preference. */
  id: LocaleId
  /** Display name written in the represented language. */
  label: string
  /** Registered language consulted when this language lacks a dictionary key. */
  fallback: LocaleId
}

/** One normalized locale published in snapshots. */
export interface LocaleDefinition {
  /** Stable id persisted by {@link LocaleRuntime.setLocale}. */
  readonly id: LocaleId
  /** Display name written in the represented language. */
  readonly label: string
  /** Next language in the per-key fallback chain; absent only for English. */
  readonly fallback?: LocaleId
}

/** Immutable locale state published on every change. */
export interface LocaleSnapshot {
  /** Active locale id (`en` unless a language pack is selected). */
  active: LocaleId
  /** Registered locales in registration order (English first). */
  locales: readonly LocaleDefinition[]
  /** Monotonic change counter (registry or active changes). */
  revision: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    locale: LocaleRuntime
  }
  interface Events {
    /**
     * The active locale switched. Dictionary registrations do NOT emit this
     * event (listeners may re-register slots in response, and boot registers
     * one namespace per package); continuous render refresh rides the
     * LocaleFace revision instead.
     * @param snapshot - Current immutable locale snapshot.
     * @mode emit
     */
    'locale/change'(snapshot: LocaleSnapshot): void
  }
}

/**
 * English is both the locale the UI opens in and the dictionary consulted
 * after the active locale misses a key: it is the only shipped locale and the
 * terminus of every language pack's fallback chain.
 */
export const FALLBACK_LOCALE: BuiltInLocaleId = 'en'

/** Shared namespace for shell-level texts. */
export const COMMON_NS = 'common'

/** The shipped locale definition. */
const BUILT_IN_LOCALES: readonly LocaleDefinition[] = Object.freeze([
  Object.freeze({ id: FALLBACK_LOCALE, label: 'English' }),
])

/** Case-insensitive key for BCP 47-style ids. */
function localeKey(value: string): string {
  return value.toLowerCase()
}

/** Validate and detach a language-pack contribution from its mutable input. */
function normalizeLanguage(input: LanguageRegistration): Readonly<LanguageRegistration> {
  if (!LOCALE_ID_PATTERN.test(input.id)) {
    throw new Error(`locale id "${input.id}" is not a BCP 47-style tag`)
  }
  if (input.label.trim() === '') throw new Error('locale label must not be empty')
  if (!LOCALE_ID_PATTERN.test(input.fallback)) {
    throw new Error(`locale fallback "${input.fallback}" is not a BCP 47-style tag`)
  }
  return Object.freeze({ id: input.id, label: input.label, fallback: input.fallback })
}

/**
 * Point `<html lang>` at the active locale (`en` unless a language pack is
 * selected), keeping the served document in sync with locale snapshot changes.
 * @param snapshot - current locale state.
 */
function syncDocumentLanguage(snapshot: LocaleSnapshot): void {
  // Non-browser runs (node boots of the client tree) have no document.
  if (typeof document === 'undefined') return
  if (document.documentElement.lang !== snapshot.active) document.documentElement.lang = snapshot.active
}

/**
 * Dictionary registry plus locale preference. Lookup walks the active
 * language's declared fallback chain in the entry namespace, then repeats it
 * in the shared common namespace before showing the key itself. With no
 * language pack installed the chain is just `en`. Reads go through
 * {@link getLocale}; preferences change only through {@link setLocale},
 * while language packs extend the catalog through {@link addLanguage}.
 * A stored preference naming an unregistered locale is kept but not
 * applied: the UI stays in English. Continuous sync uses the
 * `locale/change` event or the LocaleFace getSnapshot/subscribe pair
 * installed through `ctx.slots.installLocale`.
 */
export class LocaleRuntime {
  private dicts = new Map<string, Map<string, LocaleDict>>()
  private bound = new Map<string, Translate>()
  private catalog = new Map<string, LocaleDefinition>()
  private fallbackChains = new Map<string, readonly LocaleId[]>()
  private snapshot: LocaleSnapshot
  private listeners = new Set<() => void>()
  private readonly ctx: ClientContext
  private readonly host: ConfigForm<LocaleSettings> | undefined
  /** Last explicit selection, including one awaiting an external registration. */
  private preference: LocaleId | undefined

  /**
   * @param ctx - owning context (change events are emitted on it; the scope
   * listener is released through ctx.effect on dispose).
   * @param host - durable preference scope owned by the providing plugin;
   * absent compositions (standalone dictionary registries) stay process-local.
   */
  constructor(ctx: ClientContext, host?: ConfigForm<LocaleSettings>) {
    this.ctx = ctx
    this.host = host
    for (const locale of BUILT_IN_LOCALES) this.catalog.set(localeKey(locale.id), locale)
    this.snapshot = Object.freeze({ active: this.resolveActive(), locales: this.localeList(), revision: 0 })
    if (host !== undefined) {
      ctx.effect(() => host.subscribe(() => { this.adopt(host) }), 'locale: settings scope adoption')
      this.adopt(host)
    }
  }

  /**
   * Read the current immutable locale snapshot.
   * @returns the current snapshot (stable reference until the next change).
   */
  getLocale(): LocaleSnapshot {
    return this.snapshot
  }

  /**
   * Resolve package text through the active language's declared fallback chain.
   * Plain strings stay verbatim; maps do not consult registered dictionaries.
   * @param text - package text whose locale keys are lowercase and include English.
   * @returns the first available translation, including an empty string.
   */
  resolveText(text: LocalizedText): string {
    if (typeof text === 'string') return text
    return this.fallbackChain(this.snapshot.active).reduceRight(
      (resolved, locale) => text[localeKey(locale)] ?? resolved,
      text.en,
    )
  }

  /**
   * LocaleFace getSnapshot: the current snapshot (carries `revision`; stable
   * reference between changes, uSES-safe).
   * @returns the current snapshot.
   */
  getSnapshot(): LocaleSnapshot {
    return this.snapshot
  }

  /**
   * LocaleFace subscribe: notified on every snapshot change (locale switch
   * or dictionary registration — registrations bump the revision so already
   * rendered outlets pick up late-arriving dictionaries and locale definitions).
   * @param fn - change callback.
   * @returns unsubscribe.
   */
  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }

  /**
   * Switch the active locale — the only user preference write entry. The
   * shipped UI has no language selector; this serves language packs and
   * tests exercising a pseudo-locale.
   *
   * The durable write happens even when the id already matches the active
   * locale, because the active value may be the English default that nothing
   * has stored yet. Only the render notification is conditional: republishing
   * an unchanged locale would churn every subscriber for nothing.
   * @param id - a registered locale id; unknown ids throw.
   */
  setLocale(id: string): void {
    const match = this.catalog.get(localeKey(id))
    if (match === undefined) throw new Error(`locale "${id}" is not registered`)
    this.preference = match.id
    if (this.snapshot.active !== match.id) this.publish(match.id, true)
    void this.host?.set(LOCALE_PREFERENCE_FIELD, match.id)
  }

  /**
   * Add one selectable language to the shared catalog. Its fallback must
   * already be registered, and following fallback definitions must terminate
   * at English. Dictionaries may register before or after this definition.
   * Registration rechecks an unresolved Host preference. The caller owns the
   * returned disposer; removing an active language falls back to English
   * without clearing the stored id.
   * @param input - stable id, self-described label, and fallback language id.
   * @returns idempotent disposer removing this exact definition.
   * @throws when fields are malformed, the id is occupied, or the fallback
   * target is unknown or creates a cycle.
   */
  addLanguage(input: LanguageRegistration): () => void {
    const candidate = normalizeLanguage(input)
    const key = localeKey(candidate.id)
    if (this.catalog.has(key)) throw new Error(`locale "${candidate.id}" is already registered`)
    const fallback = this.catalog.get(localeKey(candidate.fallback))
    if (fallback === undefined) {
      throw new Error(`locale fallback "${candidate.fallback}" is not registered`)
    }
    const language = Object.freeze({ ...candidate, fallback: fallback.id })
    this.catalog.set(key, language)
    try {
      this.assertFallbackChain(language.id)
    } catch (error) {
      this.catalog.delete(key)
      throw error
    }
    this.publishCatalog()
    return () => {
      if (this.catalog.get(key) !== language) return
      this.catalog.delete(key)
      this.publishCatalog()
    }
  }

  /**
   * Adopt the scope's accepted durable selection without writing it back; an
   * absent or unregistered selection resolves to English.
   * @param host - the constructor-narrowed scope driving this adoption.
   */
  private adopt(host: ConfigForm<LocaleSettings>): void {
    const section = host.getSnapshot().value
    if (section === undefined) return
    this.preference = section.preference
    const target = this.resolveActive()
    if (this.snapshot.active === target) return
    this.publish(target, true)
  }

  /** Recompute the active locale and publish the current catalog. */
  private publishCatalog(): void {
    this.fallbackChains.clear()
    const locales = this.localeList()
    const active = this.resolveActive()
    this.publish(active, active !== this.snapshot.active, locales)
  }

  /** Resolve an explicit preference only while its definition is available. */
  private resolveActive(): LocaleId {
    if (this.preference === undefined) return FALLBACK_LOCALE
    return this.catalog.get(localeKey(this.preference))?.id ?? FALLBACK_LOCALE
  }

  /** Snapshot the catalog in registration order. */
  private localeList(): readonly LocaleDefinition[] {
    return Object.freeze([...this.catalog.values()])
  }

  /** Fail a new definition whose complete fallback path does not reach English. */
  private assertFallbackChain(start: LocaleId): void {
    const seen = new Set<string>()
    let current = this.catalog.get(localeKey(start))
    while (current !== undefined) {
      const key = localeKey(current.id)
      if (seen.has(key)) throw new Error(`locale fallback cycle includes "${current.id}"`)
      seen.add(key)
      if (key === localeKey(FALLBACK_LOCALE)) return
      /* v8 ignore next -- English is the only built-in terminal and every
       * language accepted by addLanguage has a required fallback. */
      if (current.fallback === undefined) {
        throw new Error(`locale "${current.id}" fallback chain does not reach "${FALLBACK_LOCALE}"`)
      }
      const next = this.catalog.get(localeKey(current.fallback))
      if (next === undefined) {
        throw new Error(`locale fallback "${current.fallback}" is not registered`)
      }
      current = next
    }
  }

  /** Resolve a lookup chain, falling directly to English across an unload gap. */
  private fallbackChain(start: LocaleId): readonly LocaleId[] {
    const startKey = localeKey(start)
    const cached = this.fallbackChains.get(startKey)
    if (cached !== undefined) return cached
    const chain: LocaleId[] = []
    const seen = new Set<string>()
    let current = this.catalog.get(startKey)
    while (current !== undefined && !seen.has(localeKey(current.id))) {
      const key = localeKey(current.id)
      seen.add(key)
      chain.push(current.id)
      current = current.fallback === undefined
        ? undefined
        : this.catalog.get(localeKey(current.fallback))
    }
    if (!seen.has(localeKey(FALLBACK_LOCALE))) chain.push(FALLBACK_LOCALE)
    const resolved = Object.freeze(chain)
    this.fallbackChains.set(startKey, resolved)
    return resolved
  }

  /**
   * Register a declared namespace's dictionaries in one call — the typed
   * form: each dictionary is checked against the namespace's
   * {@link LocaleNamespaceMap} key union (a missing or extra key is a
   * compile error), and the English baseline is required. Duplicate
   * (ns, locale) throws (single occupant; a namespace's texts have one
   * owner). Registration bumps the revision so mounted outlets pick up
   * late-arriving dictionaries.
   * @param ns - a namespace merged into LocaleNamespaceMap.
   * @param dicts - the complete English dictionary plus optional dictionaries for additional locale ids.
   * @returns disposer removing every locale registered by this call (idempotent).
   */
  register<N extends Extract<keyof LocaleNamespaceMap, string>>(
    ns: N,
    dicts: Record<BuiltInLocaleId, LocaleDictOf<N>> & Record<LocaleId, LocaleDictOf<N>>,
  ): () => void
  /**
   * Single-locale untyped form for language-pack contributions and namespaces
   * outside the merge table.
   * @param ns - namespace.
   * @param locale - locale tag.
   * @param dict - dictionary.
   * @returns disposer (idempotent).
   * @throws when locale is not a BCP 47-style tag.
   */
  register(ns: string, locale: string, dict: LocaleDict): () => void
  register(ns: string, localeOrDicts: string | Record<string, LocaleDict>, dict?: LocaleDict): () => void {
    const pairs: [string, LocaleDict][] = typeof localeOrDicts === 'string'
      // Overload guarantees dict on the single-locale arm.
      ? [[localeOrDicts, dict as LocaleDict]]
      : Object.entries(localeOrDicts)
    for (const [locale] of pairs) {
      if (!LOCALE_ID_PATTERN.test(locale)) {
        throw new Error(`locale id "${locale}" is not a BCP 47-style tag`)
      }
    }
    let locales = this.dicts.get(ns)
    if (!locales) {
      locales = new Map()
      this.dicts.set(ns, locales)
    }
    for (const [locale] of pairs) {
      if (locales.has(localeKey(locale))) {
        throw new Error(`locale namespace "${ns}" already has locale "${locale}"`)
      }
    }
    for (const [locale, entries] of pairs) locales.set(localeKey(locale), entries)
    this.publish(this.snapshot.active, false)
    return () => {
      const owner = this.dicts.get(ns)
      /* v8 ignore next -- defensive: a namespace's locales map is created on
       * first register and never removed, so the disposer always finds it. */
      if (!owner) return
      let removed = false
      for (const [locale, entries] of pairs) {
        const key = localeKey(locale)
        if (owner.get(key) === entries) {
          owner.delete(key)
          removed = true
        }
      }
      if (removed) this.publish(this.snapshot.active, false)
    }
  }

  /**
   * Bind a declared namespace to a translate function typed to its
   * dictionary key union (plus the shared common vocabulary) — the same key
   * domain the framework-injected `t` seat carries. The returned reference
   * is stable per namespace (repeat binds return the same function), so it
   * can ride inject surfaces without breaking memoization.
   * @param ns - a namespace merged into LocaleNamespaceMap.
   * @returns the typed translate function (reads the active locale at call time).
   */
  bind<N extends Extract<keyof LocaleNamespaceMap, string>>(ns: N): TranslateNS<N>
  /**
   * Untyped form for namespaces outside the merge table (dynamic
   * composition, tests).
   * @param ns - namespace.
   * @returns the translate function.
   */
  bind(ns: string): Translate
  bind(ns: string): Translate {
    let t = this.bound.get(ns)
    if (!t) {
      t = (key, params) => this.translate(ns, key, params)
      this.bound.set(ns, t)
      return t
    }
    return t
  }

  private translate(ns: string, key: string, params?: Record<string, unknown>): string {
    const chain = this.fallbackChain(this.snapshot.active)
    const template = this.lookup(ns, key, chain)
      ?? (ns !== COMMON_NS ? this.lookup(COMMON_NS, key, chain) : undefined)
      ?? key
    if (!params) return template
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      name in params ? String(params[name]) : match)
  }

  private lookup(ns: string, key: string, chain: readonly LocaleId[]): string | undefined {
    const locales = this.dicts.get(ns)
    for (const locale of chain) {
      const value = locales?.get(localeKey(locale))?.[key]
      if (value !== undefined) return value
    }
    return undefined
  }

  /**
   * Advance the snapshot revision and notify LocaleFace subscribers (render
   * refresh). Only an active-locale switch additionally emits
   * `locale/change` — dictionary registrations stay off the event so
   * registration-heavy boot cannot storm event listeners (which may
   * re-register slots in response).
   */
  private publish(
    active: LocaleId,
    localeChanged: boolean,
    locales: readonly LocaleDefinition[] = this.snapshot.locales,
  ): void {
    this.snapshot = Object.freeze({
      active,
      locales,
      revision: this.snapshot.revision + 1,
    })
    if (localeChanged) this.ctx.emit('locale/change', this.snapshot)
    for (const fn of [...this.listeners]) {
      try {
        fn()
      } catch (error) {
        // One throwing subscriber must not strand the rest on a stale
        // revision (outlets would keep the previous language).
        console.error('locale subscriber crashed:', error)
      }
    }
  }
}

/** Required services: slot registration plus the settings transport. */
export const inject = ['slots', 'remote', 'configForms']

/**
 * Client plugin body: provide the locale service with the English common
 * dictionary, install it as the render machinery's LocaleFace, and keep
 * `<html lang>` in sync with the active locale.
 * @param ctx - client cordis context.
 */
export function apply(ctx: ClientContext): void {
  const host = ctx.configForms.get<LocaleSettings>(LOCALE_SETTINGS_NAMESPACE)
  const locale = new LocaleRuntime(ctx, host)
  ctx.effect(() => locale.register(COMMON_NS, { en }), 'locale: common dictionary')
  ctx.provide('locale', locale)
  // The service IS the LocaleFace (bind + getSnapshot/subscribe): install it
  // so the render machinery can synthesize the `t` standard seat.
  ctx.slots.installLocale(locale)
  const sync = (): void => { syncDocumentLanguage(locale.getSnapshot()) }
  ctx.effect(() => locale.subscribe(sync), 'locale: document language synchronization')
  // State the resolved language once at activation rather than waiting for
  // the first change.
  sync()
}
