/**
 * Placeholder occupant of the runtime's built-in 'root' slot. The Web shell
 * renders 'root' and requires one registration; this plugin supplies it
 * until the rebuilt presentation layer registers its own application frame.
 * @module @deepseek-ai/dsh-client-ui-placeholder/client
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { Placeholder, type PlaceholderInjected } from './Placeholder.tsx'
import { en } from './locales.ts'

/** Required services: slot registration and the locale dictionary. */
export const inject = ['slots', 'locale']

/** @param ctx - client plugin context carrying slots and locale. */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.locale.register('placeholder', { en }))
  const t = ctx.locale.bind('placeholder')
  ctx.effect(() => ctx.slots.register({
    name: 'root',
    inject: (): PlaceholderInjected => ({ title: t('title'), body: t('body') }),
  }, Placeholder), 'ui-placeholder: root registration')
}
