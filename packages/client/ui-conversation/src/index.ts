/** Browser conversation preferences. */
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-compaction'

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { ConversationConfig } from './types.ts'
import { ConversationSettingsFields } from './submission-settings.ts'

export {
  BUSY_ENTER_BEHAVIORS, BUSY_ENTER_FIELD, CONVERSATION_SETTINGS_NAMESPACE,
  DEFAULT_BUSY_ENTER_BEHAVIOR, type BusyEnterBehavior, type ConversationSettings,
} from './submission-settings.ts'

/** Live preferences; the browser receives every field through its synced Config. */
export type Config = ConversationConfig

/** Live preferences projected to the browser. */
export const Config = z.object({
  busyEnter: ConversationSettingsFields.busyEnter.volatile(),
  compactionThresholdPercent: ConversationSettingsFields.compactionThresholdPercent.volatile(),
  maxConcurrentFileUploads: z.natural().min(1).default(2).volatile(),
})

/** Register browser conversation preferences.
 * @param ctx Plugin context used for optional settings presentation.
 * @param config Live preferences for the profile.
 */
export function apply(ctx: Context, config: Config): void {
  ctx.provide('compactionThresholdPercent', () => config.compactionThresholdPercent.get())
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
}
