// Markdown as the agents write it, turned into elements: headings, paragraphs, emphasis, inline and fenced code,
// links, lists (nested by indentation, with task boxes), block quotes, tables, and rules. Everything is built with
// DOM calls and text nodes, never parsed as HTML, so a message cannot inject markup. Links open in a new tab and
// only http, https, and mailto addresses become links.

const SAFE_LINK = /^(https?:|mailto:)/i;

/** A fragment with `text` rendered as Markdown. */
export function renderMarkdown(text) {
  const fragment = document.createDocumentFragment();
  for (const block of blocks(String(text ?? "").replace(/\r\n?/g, "\n").split("\n"))) fragment.append(block);
  return fragment;
}

/** The block elements of a list of lines. */
function blocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = /^\s*(`{3,}|~{3,})\s*([\w+-]*)/.exec(line);
    if (fence) {
      const code = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) code.push(lines[i++]);
      i++;
      const pre = el("pre", "md-code");
      const inner = el("code");
      if (fence[2]) inner.dataset.lang = fence[2];
      inner.textContent = code.join("\n");
      pre.append(inner);
      out.push(pre);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      out.push(inlineInto(el(`h${Math.min(6, heading[1].length + 2)}`, "md-heading"), heading[2]));
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push(el("hr"));
      i++;
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quoted = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quoted.push(lines[i++].replace(/^\s*>\s?/, ""));
      const quote = el("blockquote");
      quote.append(...blocks(quoted));
      out.push(quote);
      continue;
    }
    if (isTableStart(lines, i)) {
      const rows = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(lines[i++]);
      out.push(table(rows));
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const listed = [];
      while (i < lines.length && (LIST_ITEM.test(lines[i]) || (lines[i].trim() && /^\s{2,}/.test(lines[i])) || (!lines[i].trim() && LIST_ITEM.test(lines[i + 1] ?? "")))) listed.push(lines[i++]);
      out.push(list(listed));
      continue;
    }
    const paragraph = [];
    while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) paragraph.push(lines[i++]);
    const p = el("p");
    paragraph.forEach((part, index) => {
      if (index) p.append(el("br"));
      inlineInto(p, part.trim());
    });
    out.push(p);
  }
  return out;
}

const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;

function startsBlock(lines, i) {
  const line = lines[i];
  return /^\s*(`{3,}|~{3,})/.test(line) || /^#{1,6}\s/.test(line) || /^\s*>/.test(line) || LIST_ITEM.test(line) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line) || isTableStart(lines, i);
}

function isTableStart(lines, i) {
  return lines[i].includes("|") && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] ?? "");
}

const cells = (row) => row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());

function table(rows) {
  const align = cells(rows[1]).map((cell) => (cell.startsWith(":") && cell.endsWith(":") ? "center" : cell.endsWith(":") ? "right" : ""));
  const wrap = el("div", "md-table");
  const tableEl = el("table");
  const head = el("thead");
  const headRow = el("tr");
  cells(rows[0]).forEach((cell, index) => {
    const th = inlineInto(el("th"), cell);
    if (align[index]) th.style.textAlign = align[index];
    headRow.append(th);
  });
  head.append(headRow);
  const body = el("tbody");
  for (const row of rows.slice(2)) {
    const tr = el("tr");
    cells(row).forEach((cell, index) => {
      const td = inlineInto(el("td"), cell);
      if (align[index]) td.style.textAlign = align[index];
      tr.append(td);
    });
    body.append(tr);
  }
  tableEl.append(head, body);
  wrap.append(tableEl);
  return wrap;
}

/** A list from its lines; deeper-indented lines belong to the item above them. */
function list(lines) {
  const first = LIST_ITEM.exec(lines[0]);
  const ordered = /\d/.test(first[2]);
  const listEl = el(ordered ? "ol" : "ul");
  if (ordered && Number.parseInt(first[2], 10) !== 1) listEl.start = Number.parseInt(first[2], 10);
  const indent = first[1].length;
  let item = null;
  let inner = [];
  const close = () => {
    if (!item) return;
    if (inner.length) item.append(...blocks(inner.map((line) => line.slice(Math.min(line.search(/\S|$/), indent + 2)))));
    listEl.append(item);
  };
  for (const line of lines) {
    const match = LIST_ITEM.exec(line);
    if (match && match[1].length <= indent) {
      close();
      item = el("li");
      inner = [];
      const task = /^\[([ xX])\]\s+(.*)$/.exec(match[3]);
      if (task) {
        item.className = "md-task";
        const box = el("span", `md-check${task[1].trim() ? " done" : ""}`);
        box.textContent = task[1].trim() ? "✓" : "";
        item.append(box);
        inlineInto(item, task[2]);
      } else inlineInto(item, match[3]);
    } else if (line.trim()) inner.push(line);
  }
  close();
  return listEl;
}

/**
 * Append the inline Markdown of `text` to `parent`: code spans, bold, italics, strikethrough, links, and bare
 * addresses. Returns `parent`.
 */
export function inlineInto(parent, text) {
  const pattern = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\*\*(.+?)\*\*|__(.+?)__|~~(.+?)~~|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)|(?<!\w)_(?!\s)(.+?)(?<!\s)_(?!\w)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) parent.append(text.slice(last, match.index));
    last = match.index + match[0].length;
    const [, , code, bold1, bold2, strike, em1, em2, label, href, bare] = match;
    if (code !== undefined) {
      const c = el("code");
      c.textContent = code.trim() || code;
      parent.append(c);
    } else if (bold1 !== undefined || bold2 !== undefined) parent.append(inlineInto(el("strong"), bold1 ?? bold2));
    else if (strike !== undefined) parent.append(inlineInto(el("s"), strike));
    else if (em1 !== undefined || em2 !== undefined) parent.append(inlineInto(el("em"), em1 ?? em2));
    else if (label !== undefined) parent.append(link(href, label));
    else if (bare !== undefined) parent.append(link(bare, null));
  }
  if (last < text.length) parent.append(text.slice(last));
  return parent;
}

function link(href, label) {
  if (!SAFE_LINK.test(href)) return label === null ? href : inlineInto(document.createElement("span"), label);
  const a = el("a");
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  if (label === null) a.textContent = href;
  else inlineInto(a, label);
  return a;
}

function el(tag, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}
