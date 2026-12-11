// What `present` asks the client to show: a pure function from `present`'s result to the files it presented, each
// with its description. plugin.mjs builds the `show` event from them (runtime/shown-files.mjs) and sends it.

/**
 * The files a successful `present` call presented, or an empty list.
 * @param {{ files?: { path: string, description?: string }[] } | undefined} value
 * @returns {{ path: string, description: string | null }[]}
 */
export function filesOfPresent(value) {
  return (value?.files ?? [])
    .filter((file) => typeof file?.path === "string" && file.path)
    .map((file) => ({ path: file.path, description: typeof file.description === "string" ? file.description : null }));
}
