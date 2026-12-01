/** Placeholder copy owned by this plugin. */
export const en = {
  title: 'LittleWhale',
  body: 'The web interface is being rebuilt. The Host, its API, and the agent are running.',
} satisfies Record<string, string>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Placeholder page shown while the presentation layer is rebuilt. */
    placeholder: keyof typeof en
  }
}
