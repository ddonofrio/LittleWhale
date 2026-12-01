---
description: "Localization for the web GUI: English typed namespace dictionaries, the framework translation seat, and the language-pack extension point, for plugin authors."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-locale

## Summary

Use `dsh-client-locale` to put web GUI copy behind typed dictionaries. English is the only shipped locale: every first-party namespace registers an `en` dictionary, and UI code translates through the public locale API or the framework-injected `t` seat instead of hardcoding text. The package ships no language selector. Client plugins may still add a language pack; a stored `locale.preference` naming a language that no plugin registers is ignored and the UI stays in English.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Use it wherever the web GUI needs product copy: plugin authors register their own dictionaries and translate through the locale service. Nothing needs configuration to mount — the package activates with the client tree, sets `<html lang="en">`, and registers the shared `common` vocabulary.

### Registering a dictionary

Call `ctx.locale.register(ns, { en })` with a namespace merged into `LocaleNamespaceMap`; the compiler checks every key against the namespace's typed key union, which the English dictionary defines (`export type MyKey = keyof typeof en`). Additional locale ids are optional, and their dictionaries are checked against the same namespace keys. Consumers translate through `ctx.locale.bind(ns)` or the framework-injected `t` seat. A dictionary registered after the UI is already mounted is picked up without a remount. Keep named placeholders (`{name}`), slash commands, and API field names verbatim; `pnpm run check:i18n` checks first-party English resources and rejects zero-width spaces (U+200B) and byte-order marks (U+FEFF) in locale resources.

### Resolving package text

Use `ctx.locale.resolveText(text)` for [`LocalizedText`](../../util/package-manifest/README.md), such as installed plugin titles and descriptions. Literal strings are returned unchanged. Translation maps use lowercase language ids, require an `en` entry, and follow the active language's declared fallback chain (just `en` without a language pack). They do not consult or register namespace dictionaries.

### Registering a language pack

An external client plugin registers the language definition and each translated namespace as owned effects; definitions and dictionaries may register in either order:

```js
export const inject = ['locale']

export function apply(ctx) {
  ctx.effect(
    () => ctx.locale.addLanguage({ id: 'it', label: 'Italiano', fallback: 'en' }),
    'my-locale: language',
  )
  ctx.effect(
    () => ctx.locale.register('common', 'it', {
      cancel: 'Annulla',
      close: 'Chiudi',
    }),
    'my-locale: common dictionary',
  )
}
```

An external id is a non-empty ASCII BCP 47-style tag. Its fallback must already be registered, and the chain must terminate at `en`; unknown targets, duplicate ids, and cycles fail at registration. Lookup walks the fallback chain in the requested namespace, repeats it in `common`, then displays the key. The pack selects its language with `ctx.locale.setLocale(id)`, which persists `locale.preference` through the Host settings service; there is no shipped selector UI. Unloading a definition returns an active selection to English while keeping the stored id, so the language comes back when the pack loads again.

### What the Host half does

The Host half registers the `locale` settings namespace (`locale.preference`, stored in `$DSH_HOME/cordis.patch.yml`) under the shared [settings scope policy](../ui-settings/README.md). It has no generated settings page.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains how the locale service is built; observable behavior is covered in [Use this package](#use-this-package).

### Design concept

One `LocaleRuntime` owns the preference and the dictionary registry, and is itself the slot system's `LocaleFace`: `getSnapshot`/`subscribe` back the framework-injected `t` seat through `ctx.slots.installLocale`. The immutable snapshot carries the active locale, the registered locales, and a monotonic revision; dictionary registration and locale switches both advance the revision, but only a switch emits the `locale/change` event. Product-authored Client UI text must enter through these typed dictionaries or an already-localized primitive prop; `verify-client-ui-i18n` enforces that source ownership ([decision](../../../docs/decisions/architecture/2026-08-23-locale-owned-client-ui-copy.md)).

### Preference resolution

The active locale is `FALLBACK_LOCALE` (`en`) unless an explicit preference names a registered language. The Host settings scope delivers the stored preference after plugin activation and the runtime adopts it live; an unregistered id stays stored but inactive until its definition registers. There is no browser or OS language detection. `setLocale` is the only write entry; it persists even when the id already matches the active locale.

### Dictionary lookup

Document language synchronization writes `<html lang>` (the active id, normally `en`) only when its value changes; dictionary-only revisions leave the attribute untouched.

The typed object form requires a complete English dictionary. The per-locale form lets language packs register each namespace independently. For each key, lookup walks the active language's declared fallback chain in the requested namespace, repeats that chain in `common`, then displays the key itself. Bound translate functions retain stable identity per namespace so they can ride inject surfaces without breaking memoization.

### Source map

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | `LocaleRuntime`, dictionary registry, document language, `locale/change` event |
| [`src/index.ts`](src/index.ts) | Node half: registers the `locale` settings namespace |
| [`src/locale-settings.ts`](src/locale-settings.ts) | `LOCALE_IDS` and the durable schema for `locale.preference` |
| [`src/locales/`](src/locales/) | The English `common` dictionary, which defines `CommonKey` |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

Read these when the locale contract is not enough: the slot face it implements, the settings surface it rides, and the persistence decision behind the preference.

- [Client slot system](../ui-slots/README.md) — the slot model and the `LocaleFace` seat this package implements.
- [Settings group map](../../settings/README.md) — the settings service that stores the preference.
- [Client group map](../README.md) — the browser half this package belongs to.

-----

<a id="model-experience"></a>
## Model Experience

None, as the locale service is a browser-side UI plugin layer that registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define where localization is incomplete or frozen at registration time. They are current package constraints, not a task backlog.

- **English only** — no other locale ships and there is no selector; non-English copy exists only through third-party language packs.
- **Registry-held text reads its translation once** — copy captured at registration time outside the slot render path (e.g. the `/model` command description in the command registry) keeps the language it was registered under until re-registration; slot-rendered copy follows switches live.
- **Language packs own language-specific behavior** — the registry supplies selection, persistence, key fallback, and `<html lang>`; it does not add plural rules or bidirectional layout.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
