/** The root occupant: one centered notice, styled inline so it depends on no theme. */
import type { ReactElement } from 'react'

/** Localized copy the plugin resolves at registration. */
export interface PlaceholderInjected {
  readonly title: string
  readonly body: string
}

const PAGE = {
  minHeight: '100vh',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '12px',
  fontFamily: 'system-ui, sans-serif',
} as const

/**
 * Render the placeholder notice.
 * @param props - the localized copy from the inject face.
 * @returns the notice element.
 */
export function Placeholder(props: PlaceholderInjected): ReactElement {
  return (
    <main style={PAGE} data-testid="ui-placeholder">
      <h1 style={{ margin: 0 }}>{props.title}</h1>
      <p style={{ margin: 0 }}>{props.body}</p>
    </main>
  )
}
