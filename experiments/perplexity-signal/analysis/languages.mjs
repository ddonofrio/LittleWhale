// What the analysis knows of each language of a task's file: which lines are comments, where the comment at the end of a
// line begins, the kinds of a statement, the keywords, and what a string literal looks like. `html` is the language of
// Pong, whose looks were fixed before any other language was here: its entries are bound, and not to be improved.

/** A comment line of C and its kin. A `*` begins one inside a block, with white space, a slash or nothing after it; `*slot = 1;` is code. */
const SLASHED = /^(?:\/\/|\/\*|\*(?=[\s/]|$))/;
const words = (text) => new Set(text.split(" "));
const JAVASCRIPT = words("async await break case catch class const continue default delete do else export extends false finally for function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while yield");

/** An assignment: an `=` of its own with no bracket or quote before it, other than in an index, so an argument by name is none. */
const EQUALS = /(?:(?<![=!<>])|(?<=<<|>>))=(?![=>])/;
const ASSIGNMENT = {
  test(text) {
    const at = text.search(EQUALS);
    return at > 0 && !/[("'`]/.test(text.slice(0, at).replace(/\[.*\]/, ""));
  },
};
const STEP = /\+\+|--/;
const CALL = ["call", /\(/];

/** The header of a function or method in C and its kin: a type and a name, or a name alone with a body, and its parameters. */
const HEADER = /^(?!(?:new|throw|delete)\b)(?:(?:[\w:<>,*&[\]~]+\s+)+[*&~\w:]+\s*\([^;]*\)[^;=()]*(?:\{.*)?$|[~\w:]+\s*\([^;]*\)[^;=()]*\{.*$|[^=]*\)[^;=()]*=\s*(?:default|delete)\s*;)/;
/** A function without a name, which C++ writes among the arguments of a call. */
const LAMBDA = /\[(?:[&=][^\]]*|this[^\]]*|)\]\s*[({]/;
const header = { test: (text) => HEADER.test(text) && !LAMBDA.test(text) };
/** A type, with what stands in its angle brackets, and the name of what is declared. */
const TYPED = /^(?!(?:new|throw|delete|using|package)\b)(?:[A-Za-z_][\w:]*(?:<(?:[^<>]|<[^<>]*>)*>)?(?:\[\])*[\s*&]+)+[A-Za-z_]\w*\s*(?:[=;,({:[]|$)/;
const control = (names) => new RegExp(`^\\}?\\s*(?:${names})\\b|^\\}\\W*$`);
const BRANCHES = "if|else|for|while|do|switch|case|default|return|break|continue|try|catch|finally";

/** The kinds of C and C++; `types` are the words that begin the header of a type. */
const kindsOfC = (types) => [
  ["import", /^(?:#\s*include|using)\b/],
  ["other", /^#/],
  ["control", control(`${BRANCHES}|goto`)],
  ["function", new RegExp(`^(?:typedef|template)\\b|^(?:${types})\\b[^;=()]*$`)],
  ["function", header],
  ["declaration", TYPED],
  ["assignment", ASSIGNMENT], ["assignment", STEP],
  CALL,
];

/** A string literal between two marks on one line, with what a backslash escapes. */
const inline = (mark) => String.raw`${mark}(?:\\[\s\S]|[^${mark}\\\n])*${mark}`;
const SLASHES = String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`;
/** One character, or the bytes of one, between single quotes; a digit's separator and a lifetime are none. */
const CHARACTER = String.raw`(?<!\w)(?:u8|[uULb])?'(?:\\(?:u\{[^}\n]*\}|[^\n'][^\n']*|')|[^'\\\n\x80-\xff]|[\x80-\xff]{1,4}|[^\x00-\xff])'`;
const TEMPLATE = "`(?:\\\\[\\s\\S]|[^`\\\\])*`";
/** What a scanner passes over: the named group is a string, and the rest a comment or an escape. */
const scanner = (strings, passed = SLASHES) => new RegExp(`${passed}|(?<string>${strings})`, "g");

/**
 * `comment`: a line that is one. `tail`: the comment at the end of a line, `//` or a `#` after white space. `kinds`: the
 * kind of a statement by its text, the first that fits. `strings`: see `stringsIn`. `docstring`: a string literal that is
 * a comment in all but name when it is a statement of its own; a language without one has none.
 */
export const LANGUAGES = {
  html: {
    comment: /^(\/\/|\/\*|\*|<)/, tail: "//", keywords: JAVASCRIPT,
    kinds: [
      ["listener", /addEventListener/],
      ["declaration", /^(const|let|var)\b/],
      ["function", /^function/],
      ["control", /^(if|else|\}|for|while|return|switch)/],
      ["assignment", /[^=!<>]=[^=]|\+\+|--/],
      CALL,
    ],
    // Outside the scripts, which are JavaScript, the value of an attribute.
    strings: scanner(String.raw`(?<==)(?:"[^"]*"|'[^']*')`, String.raw`<!--[\s\S]*?(?:-->|$)`),
  },
  python: {
    comment: /^#/, tail: "#", keywords: words("False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield"),
    kinds: [
      ["import", /^(?:import|from)\b/],
      ["control", /^(?:if|elif|else|for|while|return|break|continue|try|except|finally|with|async\s+(?:for|with))\b|^(?:match|case)\b.*:\s*(?:#.*)?$/],
      ["function", /^(?:async\s+def|def|class)\b/],
      ["declaration", /^(?:global|nonlocal)\b|^[A-Za-z_][\w.]*\s*:\s*[A-Za-z_][\w.]*(?:\[.*?\])?(?:\s*\|\s*\w+)*\s*(?:=(?!=)|#|$)/],
      ["assignment", ASSIGNMENT],
      CALL,
    ],
    strings: scanner(String.raw`(?:(?<!\w)[rRbBuUfF]{1,2}(?=["']))?(?:"""(?:\\[\s\S]|[^\\])*?(?:"""|$)|'''(?:\\[\s\S]|[^\\])*?(?:'''|$)|${inline('"')}|${inline("'")})`, String.raw`#[^\n]*`),
    docstring: /^[a-z]{0,2}("""|''')[\s\S]*\1$/i,
  },
  javascript: {
    comment: SLASHED, tail: "//", keywords: JAVASCRIPT,
    kinds: [
      ["import", /^import\b/],
      ["control", control(BRANCHES)],
      ["function", /^(?:export\s+(?:default\s+)?)?(?:async\s+)?(?:function|class)\b|^(?:(?:static|async|get|set)\s+)*\*?\s*[\w$#]+\s*\([^;]*\)\s*\{/],
      ["declaration", /^(?:export\s+)?(?:const|let|var)\b/],
      ["assignment", ASSIGNMENT], ["assignment", STEP],
      CALL,
    ],
    strings: scanner(`${inline('"')}|${inline("'")}|${TEMPLATE}`),
  },
  java: {
    comment: SLASHED, tail: "//", keywords: words("abstract assert boolean break byte case catch char class const continue default do double else enum extends false final finally float for goto if implements import instanceof int interface long native new null package private protected public record return short static strictfp super switch synchronized this throw throws transient true try var void volatile while yield"),
    kinds: [
      ["import", /^(?:import|package)\b/],
      ["control", control(`${BRANCHES}|synchronized`)],
      ["function", /^(?:(?:public|private|protected|static|final|abstract|sealed)\s+)*(?:class|interface|enum|record)\b/],
      ["function", header],
      ["declaration", TYPED],
      ["assignment", ASSIGNMENT], ["assignment", STEP],
      CALL,
    ],
    strings: scanner(String.raw`"""(?:\\[\s\S]|[^\\])*?(?:"""|$)|${inline('"')}|${CHARACTER}`),
  },
  c: {
    comment: SLASHED, tail: "//", keywords: words("auto break case char const continue default do double else enum extern float for goto if inline int long register restrict return short signed sizeof static struct switch typedef union unsigned void volatile while _Bool"),
    kinds: kindsOfC("struct|enum|union"),
    strings: scanner(`${inline('"')}|${CHARACTER}`),
  },
  cpp: {
    comment: SLASHED, tail: "//", keywords: words("alignas alignof auto bool break case catch char class concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do double dynamic_cast else enum explicit export extern false float for friend goto if inline int long mutable namespace new noexcept nullptr operator private protected public register reinterpret_cast requires return short signed sizeof static static_assert static_cast struct switch template this thread_local throw true try typedef typeid typename union unsigned using virtual void volatile wchar_t while"),
    kinds: kindsOfC("class|struct|enum|union|namespace"),
    strings: scanner(String.raw`(?<!\w)R"(?<fence>[^()\\\s]*)\([\s\S]*?\)\k<fence>"|${inline('"')}|${CHARACTER}`),
  },
  rust: {
    comment: SLASHED, tail: "//", keywords: words("as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while"),
    kinds: [
      ["import", /^(?:pub\s+)?(?:use|extern\s+crate)\b/],
      ["other", /^#!?\[/],
      ["control", control("if|else|for|while|loop|match|return|break|continue")],
      ["function", /^(?:pub(?:\([^)]*\))?\s+)?(?:(?:const|async|unsafe|extern(?:\s+"[^"]*")?)\s+)*(?:fn|impl|struct|enum|trait|type|mod)\b/],
      ["declaration", /^(?:pub(?:\([^)]*\))?\s+)?(?:let|const|static)\b/],
      ["assignment", ASSIGNMENT],
      CALL,
    ],
    strings: scanner(String.raw`(?<!\w)b?r(?<fence>#*)"[\s\S]*?"\k<fence>|"(?:\\[\s\S]|[^"\\])*"|${CHARACTER}`),
  },
  bash: {
    comment: /^#/, tail: "#", keywords: words("break case continue declare do done elif else esac exit export fi for function if in local readonly return select shift source then time until while"),
    kinds: [
      ["import", /^(?:source|\.)\s/],
      ["control", control("if|then|elif|else|fi|for|while|until|do|done|case|esac|select|return|break|continue")],
      ["function", /^function\s|^[\w:-]+\s*\(\)/],
      ["declaration", /^(?:local|declare|readonly|export|typeset)\b/],
      ["assignment", /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=|^let\b|^\(\(.*(?:\+\+|--|[^=!<>]=(?!=))/],
      // A command is what a shell calls.
      ["call", /^(?:[\w./$"]|\[)[^\s)]*(?:\s|$)/],
    ],
    strings: scanner(String.raw`'[^']*'|"(?:\\[\s\S]|[^"\\])*"`, String.raw`(?<![^\s])#[^\n]*|\\[\s\S]`),
  },
};

/** What is known of a language. The tests of Pong's lines give no language, or a place in a list in its stead: that is html. */
export const languageOf = (name) => LANGUAGES[name] ?? LANGUAGES.html;

/** The script elements of an HTML text, as the places `[from, to]` of what they hold. */
export const scriptsIn = (content) => [...content.matchAll(/<script\b[^>]*>([\s\S]*?)(?:<\/script|$)/gi)].map((match) => {
  const from = match.index + match[0].indexOf(">") + 1;
  return [from, from + match[1].length];
});

/** What the scanner of a language finds in a text, in order: the strings, the comments and the escapes, as `{from, to, text, string}`. */
const scanned = (text, { strings }, at = 0) => [...text.matchAll(strings)].map((match) => ({ from: at + match.index, to: at + match.index + match[0].length, text: match[0], string: match.groups.string !== undefined }));

/** Where the string literals of a text stand, as places `[from, to]`, each with its marks. */
export function stringsIn(text, language) {
  const scan = (part, known, at) => scanned(part, known, at).filter(({ string }) => string).map(({ from, to }) => [from, to]);
  if (language !== "html") return scan(text, languageOf(language));
  const scripts = scriptsIn(text);
  // The scripts are blanked, so that a place outside them stays what it is.
  const rest = scripts.reduce((left, [from, to]) => left.slice(0, from) + " ".repeat(to - from) + left.slice(to), text);
  return [...scan(rest, LANGUAGES.html), ...scripts.flatMap(([from, to]) => scan(text.slice(from, to), LANGUAGES.javascript, from))].sort((a, b) => a[0] - b[0]);
}

/**
 * Where the docstrings of a text stand, as places `[from, to]`: each string literal of the language's `docstring` form that
 * is a whole statement. Nothing but a comment shares its lines, no bracket is open before it, and the line above does not
 * go on in it.
 */
export function docstringsIn(text, language) {
  const known = languageOf(language);
  if (!known.docstring) return [];
  const places = [];
  let depth = 0;
  let last = 0;
  for (const { from, to, text: own, string } of scanned(text, known)) {
    const between = text.slice(last, from);
    for (const char of between) depth = Math.max(0, depth + ("([{".includes(char) ? 1 : ")]}".includes(char) ? -1 : 0));
    last = to;
    if (!string || depth || !known.docstring.test(own) || /\\\r?\n[ \t\f]*$/.test(between)) continue;
    const before = text.slice(text.lastIndexOf("\n", from) + 1, from);
    const after = text.slice(to).split("\n", 1)[0];
    if (/^[ \t\f]*$/.test(before) && /^[ \t\f\r]*(?:#.*)?$/s.test(after)) places.push([from, to]);
  }
  return places;
}

/** Where the free text of a file stands, as places `[from, to]`: its comments and docstrings. In HTML the comments of its scripts. */
export function freeTextIn(text, language) {
  // A scanner passes over an escape of Bash as over a comment.
  const comments = (part, known, at) => scanned(part, known, at).filter(({ text: own, string }) => !string && !own.startsWith("\\")).map(({ from, to }) => [from, to]);
  if (language === "html") return scriptsIn(text).flatMap(([from, to]) => comments(text.slice(from, to), LANGUAGES.javascript, from));
  return [...comments(text, languageOf(language)), ...docstringsIn(text, language)].sort((a, b) => a[0] - b[0]);
}
