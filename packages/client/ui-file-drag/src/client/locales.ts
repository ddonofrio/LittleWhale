/** File drag failure copy owned by the transfer plugin. */
export const en = { failed: 'Drag failed. Try again.' } satisfies Record<string, string>

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** File transfer failure feedback. */
    fileDrag: keyof typeof en
  }
}
