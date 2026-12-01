/** Locale-owned copy the connector account surfaces share; each registrant's own text arrives from the Host. */
import type {} from '@deepseek-ai/dsh-client-ui-slots'

/** Dictionary namespace of the shared account copy. */
export const NS = 'connectorAccount'

/** English dictionary and key source. */
export const en = {
  close: 'Close',
  'action.cancel': 'Cancel',
  'activation.later': 'Later',
  'failure.details': 'Diagnostic: {details}',
  'notice.action-failed': 'The action did not finish. Try again.',
}

/** Every key the shared account surfaces translate. */
export type ConnectorAccountKey = keyof typeof en

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    connectorAccount: ConnectorAccountKey
  }
}
