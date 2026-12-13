// How pull requests are named: the slug made from a title, the branch `<branchPrefix><number>-<slug>`, and the
// record's file name `<NNNN>-<slug>`. The model never chooses a branch, so every pull request is named the same way,
// and a name holds only lower-case letters, digits, and dashes after the prefix, which git cannot read as an option.
// It also says whether a branch prefix from the options can start a branch name. Pure: it runs no git.

/** The longest a slug may be, so a branch name and a file name stay readable. */
export const SLUG_LENGTH = 50;

/** The slug of a title that holds no letter or digit of a-z and 0-9. */
export const EMPTY_SLUG = "change";

/** The digits a record's number is padded to. */
export const NUMBER_DIGITS = 4;

/**
 * The slug of a title: lower case, every run of characters other than a-z and 0-9 one dash, at most `SLUG_LENGTH`
 * characters, with no dash at either end.
 * @param {string} title
 * @returns {string}
 */
export function slugOf(title) {
  const slug = String(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, SLUG_LENGTH).replace(/-+$/, "");
  return slug || EMPTY_SLUG;
}

/**
 * A pull request's branch.
 * @param {string} prefix  the branchPrefix option, already checked with `prefixProblem`
 * @param {number} number
 * @param {string} title
 * @returns {string}
 */
export function branchName(prefix, number, title) {
  return `${prefix}${number}-${slugOf(title)}`;
}

/**
 * A record's file name without its extension: the number padded to four digits, a dash, and the slug.
 * @param {number} number
 * @param {string} title
 * @returns {string}
 */
export function recordName(number, title) {
  return `${String(number).padStart(NUMBER_DIGITS, "0")}-${slugOf(title)}`;
}

/**
 * Why a branch prefix cannot start a branch name (git check-ref-format's rules for the part a prefix holds), or null.
 * @param {string} prefix
 * @returns {string | null}
 */
export function prefixProblem(prefix) {
  const text = String(prefix);
  if (!text) return null;
  const bad =
    !/^[A-Za-z0-9._/-]+$/.test(text) ||
    text.startsWith("-") ||
    text.startsWith("/") ||
    text.includes("//") ||
    text.includes("..") ||
    text.split("/").some((part, index, parts) => part.startsWith(".") || (index < parts.length - 1 && part.endsWith(".lock")));
  return bad ? `The branchPrefix option ${JSON.stringify(text)} cannot start a branch name: use letters, digits, ".", "_", "-", and "/" between parts, such as improve/.` : null;
}
