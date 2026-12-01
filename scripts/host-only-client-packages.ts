/**
 * Packages under packages/client/ that keep only their Host half after the Web
 * presentation layer was removed. The rebuilt Web UI supplies their browser
 * halves again; until then the client-package gates treat them as ordinary
 * Host packages.
 */
export const HOST_ONLY_CLIENT_GROUP_PACKAGES: ReadonlySet<string> = new Set([
  '@deepseek-ai/dsh-client-remote-connection',
  '@deepseek-ai/dsh-client-ui-connector-account',
  '@deepseek-ai/dsh-client-ui-deliverables',
  '@deepseek-ai/dsh-client-ui-plugin-manager',
  '@deepseek-ai/dsh-client-ui-trajectory',
])
