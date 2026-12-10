// The lsp family: `lsp`, which asks a language server where a symbol is defined, referenced, or implemented, and
// what it is, on DeepSeek Harness's own `tool-lsp`, over its `lsp` registry and `lsp-stdio` provider, mounted in
// the agent's preset inside a group that holds the family's own registry. The servers are programs the machine
// must have: the family knows the common ones (SERVERS), offers the tool only when one of them is on the PATH, and
// mounts only those it found.
import { dshPluginURL } from "../../runtime/dsh.mjs";

/**
 * The language servers the family knows: the program, its arguments, and the files it reads, by extension and
 * LSP language id.
 */
export const SERVERS = {
  typescript: {
    command: "typescript-language-server",
    args: ["--stdio"],
    extensionToLanguage: { ".ts": "typescript", ".tsx": "typescriptreact", ".mts": "typescript", ".cts": "typescript", ".js": "javascript", ".jsx": "javascriptreact", ".mjs": "javascript", ".cjs": "javascript" },
  },
  python: { command: "pyright-langserver", args: ["--stdio"], extensionToLanguage: { ".py": "python", ".pyi": "python" } },
  go: { command: "gopls", args: [], extensionToLanguage: { ".go": "go" } },
  rust: { command: "rust-analyzer", args: [], extensionToLanguage: { ".rs": "rust" } },
  c: { command: "clangd", args: [], extensionToLanguage: { ".c": "c", ".h": "c", ".cc": "cpp", ".cpp": "cpp", ".cxx": "cpp", ".hpp": "cpp", ".hh": "cpp" } },
};

/** The group's id in an agent's preset. */
export const GROUP_ID = "lw-lsp";

/**
 * The `lsp-stdio` servers of the known ones whose program is on the PATH.
 * @param {(name: string) => boolean} binaries
 * @returns {Record<string, { command: string, args: string[], extensionToLanguage: Record<string, string> }>}
 */
export function foundServers(binaries) {
  return Object.fromEntries(Object.entries(SERVERS).filter(([, server]) => binaries(server.command)).map(([id, server]) => [id, structuredClone(server)]));
}

/**
 * The rows of an agent's preset for `lsp`.
 * @param {{ binaries: (name: string) => boolean, vendor?: string }} input
 * @returns {object[]}
 */
export function lspRows({ binaries, vendor }) {
  return [
    {
      id: GROUP_ID,
      name: "cordis:group",
      group: true,
      isolate: { lsp: true },
      config: [
        { id: "lw-lsp-registry", name: dshPluginURL("lsp/lsp", vendor) },
        { id: "lw-lsp-servers", name: dshPluginURL("lsp/lsp-stdio", vendor), config: { servers: foundServers(binaries) } },
        { id: "lw-tool-lsp", name: dshPluginURL("lsp/tool-lsp", vendor) },
      ],
    },
  ];
}

export default {
  id: "lsp",
  title: "Language servers",
  tools: [
    {
      id: "lsp", paths: ["file_path"], readOnly: true,
      needs: { binary: Object.values(SERVERS).map((server) => server.command) },
      classes: [
        { id: "valid", on: "scripted" },
        { id: "operations", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        { id: "failure", on: "scripted" },
        { id: "boundary", on: "scripted" },
        { id: "unavailable", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
  ],
  /**
   * The rows of one agent's preset for `lsp`.
   * @param {{ binaries?: (name: string) => boolean, vendor?: string }} input
   */
  compile({ binaries = () => true, vendor }) {
    return { preset: lspRows({ binaries, vendor }), surface: { lsp: { from: "lsp" } } };
  },
};
