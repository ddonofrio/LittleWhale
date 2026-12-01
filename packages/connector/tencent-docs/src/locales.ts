/** The Plugins page text that names Tencent Docs; the shared account copy comes from the account surfaces' dictionary. */
import type { McpAccountCopy } from '@deepseek-ai/dsh-mcp-account'

/** The languages the Web app ships. */
type ShippedText = Readonly<Record<'en', string>>

/** Tencent Docs' account text in the shipped language. */
export const COPY: McpAccountCopy<ShippedText> = {
  title: {
    en: 'Tencent Docs account',
  },
  connect: {
    en: 'Connect Tencent Docs',
  },
  activation: {
    title: {
      en: 'Connect your Tencent Docs account',
    },
    body: {
      en: 'The Tencent Docs plugin is on. Connect your Tencent Docs account to use it in conversations.',
    },
  },
  detail: {
    disconnected: {
      en: 'Connect your Tencent Docs account to read and edit the Tencent Docs you can access, right from a conversation.',
    },
    waitingBrowser: {
      en: 'The Tencent Docs authorization page is open. Confirm in Tencent Docs, then come back here to see the result.',
    },
    authorizing: {
      en: 'Finishing authorization with Tencent Docs.',
    },
    connecting: {
      en: 'Connecting to Tencent Docs.',
    },
    connected: {
      en: 'Ask the agent to use Tencent Docs directly in a conversation.',
    },
    rejected: {
      en: 'Tencent Docs no longer accepts the current authorization. Connect again.',
    },
    scope: {
      en: 'The current authorization lacks required permissions. Confirm them in Tencent Docs when you connect again.',
    },
  },
  signOut: {
    title: {
      en: 'Sign out of Tencent Docs?',
    },
    body: {
      en: 'This deletes the Tencent Docs authorization DSH saved, so conversations can no longer use Tencent Docs.',
    },
  },
  notice: {
    connected: {
      en: 'Tencent Docs connected',
    },
    signedOut: {
      en: 'Signed out of Tencent Docs',
    },
  },
}
