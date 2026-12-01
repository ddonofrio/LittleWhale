/** Composer context-occupancy meter: a ring and percentage below the card fed by the
 * `contextPressure` projection, with a click-open panel of the heuristic
 * `contextBreakdown` composition (system prompt, tools, conversation).
 * Renders nothing until a provider reports both pressure and a route
 * capacity. */

import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { COMPACTION_THRESHOLD_FIELD, DEFAULT_COMPACTION_THRESHOLD_PERCENT, type ConversationSettings } from '../../submission-settings.ts'
import { createPortal } from 'react-dom'
import type { UseProjection } from '@deepseek-ai/dsh-api-session-controller/client'
// Type-only: the `contextPressure` / `contextBreakdown` projection key merges.
import type {} from '@deepseek-ai/dsh-token-meter/client'
import { Tooltip, useDismissOnOutsidePointer } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComposerBarProps } from '../contract/slots.ts'
import { contextOccupancy } from '../context-occupancy.ts'
import css from './ContextMeter.module.css'

/** Ring geometry: 14px viewBox, 2px stroke. */
const RADIUS = 5.5
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

/**
 * Marker the localized occupancy sentence is split on, so the panel headline
 * keeps the reading in its own tone while each locale still owns the word
 * order (`45% of context used`).
 */
const READING_SLOT = '\u0000'

/** Panel legend rows, in bar-segment order; each color class carries the shared swatch/segment tint. */
const ROWS = [
  { key: 'systemTokens', label: 'context.system', color: css.colorSystem },
  { key: 'toolsTokens', label: 'context.tools', color: css.colorTools },
  { key: 'messageTokens', label: 'context.messages', color: css.colorMessages },
] as const

/**
 * Format a token count for the compact context panel.
 * @param value - token count.
 * @param t - Conversation locale seat with shared compact-number templates.
 * @returns Compact localized count using K or M when needed.
 */
function formatTokens(value: number, t: ComposerBarProps['t']): string {
  const scaled = (candidate: number): string => candidate >= 100
    ? String(Math.round(candidate))
    : String(Math.round(candidate * 10) / 10)
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return t('number.thousand', { value: scaled(value / 1_000) })
  return t('number.million', { value: scaled(value / 1_000_000) })
}

/** Occupancy bar and the profile-wide threshold marker in the meter panel. */
function ContextBar({ preferences, segments, t }: {
  preferences: ConfigForm<ConversationSettings> | undefined
  segments: readonly { key: string; color: string | undefined; width: number }[]
  t: ComposerBarProps['t']
}) {
  const snapshot = useSyncExternalStore(
    listener => preferences?.subscribe(listener) ?? (() => {}),
    () => preferences?.getSnapshot(),
  )
  const saved = snapshot?.value?.compactionThresholdPercent
  const [draft, setDraft] = useState<number>()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const slider = useRef<HTMLInputElement>(null)
  const writable = snapshot?.status === 'ready' && snapshot.writable
  const threshold = draft ?? saved ?? DEFAULT_COMPACTION_THRESHOLD_PERCENT
  const showThreshold = saved !== undefined
  const dirty = draft !== undefined && draft !== saved

  async function save(): Promise<void> {
    if (preferences === undefined || draft === undefined) return
    setSaving(true)
    setFailed(false)
    try {
      if (await preferences.set(COMPACTION_THRESHOLD_FIELD, draft)) {
        slider.current?.focus()
        setDraft(undefined)
      } else {
        setFailed(true)
      }
    } catch (error) {
      console.error('[ui-conversation] compaction threshold write failed:', error)
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className={css.barShell}>
        <div className={css.bar} aria-hidden>
          {segments.map(segment => (
            <div
              key={segment.key}
              className={segment.color === undefined ? css.segment : `${css.segment} ${segment.color}`}
              style={{ width: `${segment.width}%` }}
            />
          ))}
        </div>
        {showThreshold && (
          <input
            ref={slider}
            className={css.threshold}
            type="range"
            min={1}
            max={100}
            value={threshold}
            aria-label={t('context.compactionThreshold')}
            aria-valuetext={`${threshold}%`}
            disabled={!writable}
            onChange={(event) => {
              if (saving) return
              const value = event.currentTarget.valueAsNumber
              setDraft(value === saved ? undefined : value)
              setFailed(false)
            }}
          />
        )}
      </div>
      {showThreshold && (
        <div className={css.thresholdRow}>
          <span>{t('context.compactionThreshold')}</span>
          <span className={css.thresholdValue}>{`${threshold}%`}</span>
          {dirty && (
            <button className={css.apply} type="button" disabled={saving || !writable} onClick={() => { void save() }}>
              {t('context.applyThreshold')}
            </button>
          )}
        </div>
      )}
      {failed && <div className={css.saveError} role="alert">{t('context.thresholdSaveFailed')}</div>}
    </>
  )
}

export interface ContextMeterProps {
  useProjection: UseProjection
  /** Profile settings used to read and save the automatic compaction threshold. */
  preferences?: ConfigForm<ConversationSettings> | undefined
  /** The owning bar's locale seat, passed down as a plain prop. */
  t: ComposerBarProps['t']
}

export function ContextMeter({ useProjection, preferences, t }: ContextMeterProps) {
  const pressure = useProjection('contextPressure')
  const breakdown = useProjection('contextBreakdown')
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLSpanElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const context = contextOccupancy(pressure)
  const available = context !== null
  const anchorName = `--dsh-context-${useId().replaceAll(':', '')}`
  useDismissOnOutsidePointer(rootRef, open && available, setOpen, panelRef)

  // A model switch can temporarily remove capacity while this component stays
  // mounted. Close the now-unavailable panel instead of preserving stale UI.
  useEffect(() => {
    if (!available && open) setOpen(false)
  }, [available, open])

  useEffect(() => {
    if (!open || !available) return
    panelRef.current?.focus()
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [available, open])

  if (context === null) return null
  const percent = context.percent
  const fillPercent = Math.min(100, context.usedTokens / context.contextWindow * 100)
  const reading = `${percent}%`
  const [headBefore = '', headAfter = ''] = t('context.aria', { percent: READING_SLOT })
    .split(READING_SLOT)
    .map(part => part.trim())

  // The fill follows the measured occupancy; the heuristic
  // breakdown only proportions its colored parts. A zero-width part is dropped
  // instead of rendered: `.segment`'s min-width keeps a hairline part visible,
  // which at 0% occupancy would draw a filled bar over an empty context.
  const breakdownTotal = breakdown === undefined
    ? 0
    : breakdown.systemTokens + breakdown.toolsTokens + breakdown.messageTokens
  const parts = breakdown === undefined || breakdownTotal === 0
    ? [{ key: 'total', color: undefined, width: fillPercent }]
    : ROWS.map(row => ({ key: row.key, color: row.color, width: fillPercent * breakdown[row.key] / breakdownTotal }))
  const segments = parts.filter(part => part.width > 0)

  return (
    <span ref={rootRef} style={{ anchorName }} className={css.root}>
      <Tooltip label={t('context.aria', { percent: reading })} side="top" delayMs={200} disabled={open} portal>
        <button
          ref={triggerRef}
          type="button"
          className={css.trigger}
          aria-label={t('context.aria', { percent: reading })}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => { setOpen(!open) }}
        >
          <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden>
            <circle className={css.track} cx="7" cy="7" r={RADIUS} />
            <circle
              className={css.fill}
              cx="7"
              cy="7"
              r={RADIUS}
              strokeDasharray={`${CIRCUMFERENCE * percent / 100} ${CIRCUMFERENCE}`}
              transform="rotate(-90 7 7)"
            />
          </svg>
          <span>{reading}</span>
        </button>
      </Tooltip>
      {open && createPortal(
        <div
          ref={panelRef}
          className={css.panel}
          style={{ positionAnchor: anchorName }}
          role="dialog"
          tabIndex={-1}
          aria-label={t('context.used')}
        >
          <div className={css.header}>
            {/* Empty sides collapse through `.headline:empty` so the locale that
                needs no leading (or trailing) text spends no header gap. */}
            <span className={css.headline}>{headBefore}</span>
            <span className={css.percent}>{reading}</span>
            <span className={css.headline}>{headAfter}</span>
            {/* `~`: usedTokens prefers projectedTokens, whose surface delta is
                heuristically repriced on top of the provider-anchored sample. */}
            <span className={css.figures}>
              {`~${formatTokens(context.usedTokens, t)} / ${formatTokens(context.contextWindow, t)}`}
            </span>
          </div>
          <ContextBar preferences={preferences} segments={segments} t={t} />
          {breakdown !== undefined && (
            <dl className={css.rows}>
              {ROWS.map(row => (
                <div key={row.key} className={css.row}>
                  <dt>
                    <span className={`${css.swatch} ${row.color}`} aria-hidden />
                    {t(row.label)}
                  </dt>
                  <dd>{`~${formatTokens(breakdown[row.key], t)}`}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>,
        document.body,
      )}
    </span>
  )
}
