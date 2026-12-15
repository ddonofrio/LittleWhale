// The rule for a `grep` call that found nothing, as plain functions: whether a result found nothing, the ripgrep
// arguments that list the files the call would search, and the sentence the model reads when there were none. A
// search that ran over no file has succeeded, and says so in words that tell the agent what is true of the folder.
// It runs no process: plugin.mjs runs the listing and replaces the result.

/**
 * The exit status of `rg --files` when it lists no file: ripgrep's "no match" status. 0 means it listed one at
 * least, and 2 an error (a path that does not exist or cannot be read).
 */
export const NO_FILE_STATUS = 1;

/** The error code DeepSeek Harness's `tool-fs-search` gives a ripgrep run that ended with an error status it does not classify. */
export const SEARCH_FAILED = "SEARCH_FAILED";

/** What the sentences add about the files ripgrep skips by default, so the agent does not take the folder for empty. */
const SKIPPED = "(hidden and git-ignored files are skipped)";

/**
 * The ripgrep arguments that list the files a grep call would search: the same filter and the same path, in the same
 * forms `tool-fs-search` gives them, so an empty listing means the search had no file to read. An empty `include` is
 * no filter, as `tool-fs-search` takes it.
 * @param {{ pattern: string, path?: string, include?: string }} args  the call's arguments
 * @returns {string[]}
 */
export function listingArgs(args) {
  const out = ["--files"];
  if (args.include) out.push(`--glob=${args.include}`);
  if (args.path !== undefined) out.push("--", args.path);
  return out;
}

/**
 * Whether a grep result found nothing: no match, or a search ripgrep ended with an error status `tool-fs-search` does
 * not classify, which is also how it ends when no file was left to search. A pattern ripgrep rejected, a stopped
 * search, and invalid arguments carry other codes and are not this case.
 * @param {{ isError: boolean, value?: { matches?: unknown[] }, error?: { info?: { code?: string } } }} result
 * @returns {boolean}
 */
export function foundNothing(result) {
  if (result.isError) return result.error?.info?.code === SEARCH_FAILED;
  return Array.isArray(result.value?.matches) && result.value.matches.length === 0;
}

/**
 * The answer to a grep call that had no file to search, sent as its result. With a filter it names the filter as the
 * agent wrote it; it names the path when one was given, else "the folder".
 * @param {{ pattern: string, path?: string, include?: string }} args  the call's arguments
 * @returns {string}
 */
export function noFileText(args) {
  const where = args.path ?? "the folder";
  if (args.include) return `No file in ${where} matches the filter "${args.include}", so nothing was searched ${SKIPPED}.`;
  return `There is no file to search in ${where} ${SKIPPED}.`;
}
