// An agent's prompts, shared by the server and the browser. An agent's prompt is its prompts joined in order: a
// library prompt (`{ path }`), one section of a library prompt (`{ path, section }`), or a text of its own
// (`{ text }`). A section is the text under a Markdown heading, which lets an agent take the part of a vendored
// prompt that its project sends (prompts/README.md, "Vendored prompts"). An agent may have no prompt at all: the
// harness then gives it its own (the engine's system-prompt-assembly feature, `fallbackPrompt`). See web/README.md,
// "Agents".

const HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;

/**
 * The text under the heading `name`, up to the next heading of the same level or higher, trimmed; null when the
 * text has no such heading. Headings inside fenced code blocks are not headings.
 * @param {string} text
 * @param {string} name
 * @returns {string | null}
 */
export function promptSection(text, name) {
  const lines = text.split(/\r?\n/);
  let fenced = false;
  let start = -1;
  let level = 0;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) fenced = !fenced;
    if (fenced) continue;
    const heading = HEADING.exec(lines[i]);
    if (!heading) continue;
    if (start >= 0 && heading[1].length <= level) return lines.slice(start, i).join("\n").trim();
    if (start < 0 && heading[2] === name) {
      start = i + 1;
      level = heading[1].length;
    }
  }
  return start >= 0 ? lines.slice(start).join("\n").trim() : null;
}

/**
 * What one of an agent's prompts adds to its prompt: its own text, a library prompt's whole text, or one section
 * of it (empty when the library prompt has no such section).
 * @param {{ path?: string, section?: string, text?: string }} prompt
 * @param {string | undefined} libraryText  the library prompt's text, for a prompt with a path
 */
export function promptText(prompt, libraryText) {
  if (prompt.text !== undefined) return prompt.text;
  if (prompt.section === undefined) return libraryText ?? "";
  return promptSection(libraryText ?? "", prompt.section) ?? "";
}

/** What tells a library prompt apart among an agent's prompts: its path, and its section when it names one. */
export function promptKey(prompt) {
  return prompt.section === undefined ? prompt.path : `${prompt.path}#${prompt.section}`;
}

/** What an agent lacks to run. A prompt is not needed: a harness gives an agent without one its own. */
export function missingParts(agent) {
  return agent.models.length ? [] : ["model"];
}
