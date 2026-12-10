// What the client is asked to show when an agent presents files: a pure function from `present`'s result to the
// data of a `show` event. plugin.mjs sends it.

/**
 * The `show` event's data for a successful `present` call, or null when there is nothing to show.
 * @param {{ session?: string, value?: { turn?: number, files?: { path: string, description?: string }[] } }} input
 * @returns {{ what: "file", session: string | null, turn: number | null, files: { path: string, description?: string }[] } | null}
 */
export function showOfPresent({ session, value }) {
  const files = (value?.files ?? []).filter((file) => typeof file?.path === "string" && file.path);
  if (!files.length) return null;
  return {
    what: "file",
    session: session ?? null,
    turn: Number.isInteger(value?.turn) ? value.turn : null,
    files: files.map((file) => (file.description ? { path: file.path, description: file.description } : { path: file.path })),
  };
}
