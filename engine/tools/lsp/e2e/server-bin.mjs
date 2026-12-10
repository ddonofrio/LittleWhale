// The lsp family's tests put the word server on the PATH as `typescript-language-server`, in a folder of its own,
// before the engine starts, so the family finds it as it would find the real program.
import { chmod, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("./word-server.mjs", import.meta.url));

/**
 * Put the word server on the PATH under `name` for the rest of the test file; resolves with a function that takes
 * it off again.
 * @param {string} [name]
 */
export async function serverOnPath(name = "typescript-language-server") {
  const bin = await mkdtemp(join(tmpdir(), "lw-lsp-bin-"));
  await chmod(SERVER, 0o755);
  await symlink(SERVER, join(bin, name));
  const before = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${before}`;
  return async () => {
    process.env.PATH = before;
    await rm(bin, { recursive: true, force: true });
  };
}
