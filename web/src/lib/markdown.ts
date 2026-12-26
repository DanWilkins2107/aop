/**
 * A small markdown reader for hand-written pages such as the roadmap. It covers headings, paragraphs,
 * lists, tables, fenced code, rules and simple inline marks. It never produces HTML: the result is a tree that
 * React renders as text, so any HTML in the source shows as literal characters. HTML comments are
 * dropped, as markdown renderers usually do.
 */

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong"; children: Inline[] }
  | { kind: "em"; children: Inline[] }
  | { kind: "link"; href: string; children: Inline[] };

/** A list item, with any lists indented under it. */
export interface ListItem {
  children: Inline[];
  lists?: ListBlock[];
}

export interface ListBlock {
  kind: "list";
  ordered: boolean;
  items: ListItem[];
}

/** A column's alignment, or null when its delimiter cell has no colon. */
type Align = "left" | "center" | "right" | null;

/** Every row has as many cells as `align`. */
interface TableBlock {
  kind: "table";
  align: Align[];
  head: Inline[][];
  rows: Inline[][][];
}

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; children: Inline[] }
  | { kind: "paragraph"; children: Inline[] }
  | ListBlock
  | TableBlock
  | { kind: "code"; text: string }
  | { kind: "rule" };

const HEADING = /^(#{1,6})\s+(.*)$/;
/** An optional closing run of `#`, which only counts after a space, so `# C#` keeps its `#`. */
const CLOSING_HASHES = /(^|\s+)#+\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const FENCE = /^\s*(```|~~~)/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const DELIMITER_CELL = /^:?-+:?$/;
const UNESCAPED_PIPE = /(?<!\\)\|/;

const startsBlock = (line: string) => [HEADING, FENCE, RULE, LIST_ITEM].some((pattern) => pattern.test(line));

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").replace(/<!--[\s\S]*?-->/g, "").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith(fence[1] ?? "```")) body.push(lines[i++] ?? "");
      i++;
      blocks.push({ kind: "code", text: body.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = (heading[1] ?? "#").length as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ kind: "heading", level, children: parseInline((heading[2] ?? "").replace(CLOSING_HASHES, "").trim()) });
      i++;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: "rule" });
      i++;
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const list = readList(lines, i);
      blocks.push(list.block);
      i = list.next;
      continue;
    }
    const { block, next } = readTable(lines, i) ?? readParagraph(lines, i);
    blocks.push(block);
    i = next;
  }
  return blocks;
}

/** Reads the paragraph at `start`, which ends at a blank line or where another block starts. */
function readParagraph(lines: string[], start: number): { block: Block; next: number } {
  const text = [(lines[start] ?? "").trim()];
  let i = start + 1;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "" || startsBlock(line) || tableAlign(lines, i)) break;
    text.push(line.trim());
    i++;
  }
  return { block: { kind: "paragraph", children: parseInline(text.join(" ")) }, next: i };
}

/** A row's cells. Outer pipes are optional, and `\|` is a literal pipe, even inside code. */
function splitRow(line: string): string[] {
  const cells = line.trim().split(UNESCAPED_PIPE);
  if (cells.length > 1 && cells[0] === "") cells.shift();
  if (cells.length > 1 && cells[cells.length - 1] === "") cells.pop();
  return cells.map((cell) => cell.trim().replaceAll("\\|", "|"));
}

function alignOf(cell: string): Align {
  if (cell.endsWith(":")) return cell.startsWith(":") ? "center" : "right";
  return cell.startsWith(":") ? "left" : null;
}

/** The column alignments if a table's header row is at `start`, with a matching delimiter row under it. */
function tableAlign(lines: string[], start: number): Align[] | null {
  const delimiter = lines[start + 1] ?? "";
  if (!delimiter.includes("|")) return null;
  const cells = splitRow(delimiter);
  if (!cells.every((cell) => DELIMITER_CELL.test(cell))) return null;
  return splitRow(lines[start] ?? "").length === cells.length ? cells.map(alignOf) : null;
}

/** Reads the table at `start`, if there is one. Short rows gain empty cells and long ones lose the extra. */
function readTable(lines: string[], start: number): { block: TableBlock; next: number } | null {
  const align = tableAlign(lines, start);
  if (!align) return null;
  const readRow = (line: string) => {
    const cells = splitRow(line);
    return align.map((_, column) => parseInline(cells[column] ?? ""));
  };
  const rows: Inline[][][] = [];
  let i = start + 2;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "" || startsBlock(line)) break;
    rows.push(readRow(line));
    i++;
  }
  return { block: { kind: "table", align, head: readRow(lines[start] ?? ""), rows }, next: i };
}

const indentOf = (space: string) => space.replace(/\t/g, "    ").length;

/**
 * Reads the list whose first item is at `start`. An item indented further than that starts a list
 * under the item before it; a less indented item, a different kind of marker or a blank line ends it.
 */
function readList(lines: string[], start: number): { block: ListBlock; next: number } {
  const first = LIST_ITEM.exec(lines[start] ?? "");
  const indent = indentOf(first?.[1] ?? "");
  const ordered = /\d/.test(first?.[2] ?? "");
  const items: { text: string; lists: ListBlock[] }[] = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const item = LIST_ITEM.exec(line);
    const last = items[items.length - 1];
    if (item) {
      const at = indentOf(item[1] ?? "");
      if (at > indent && last) {
        const nested = readList(lines, i);
        last.lists.push(nested.block);
        i = nested.next;
        continue;
      }
      if (at < indent || /\d/.test(item[2] ?? "") !== ordered) break;
      items.push({ text: item[3] ?? "", lists: [] });
    } else if (line.trim() !== "" && /^\s+/.test(line) && last) {
      last.text += ` ${line.trim()}`;
    } else break;
    i++;
  }
  const block: ListBlock = {
    kind: "list",
    ordered,
    items: items.map(({ text, lists }) => ({ children: parseInline(text), ...(lists.length > 0 ? { lists } : {}) })),
  };
  return { block, next: i };
}

/** Only links that can't run script are kept; anything else stays as plain text. */
export function safeHref(href: string): string | null {
  const trimmed = href.trim();
  if (/^(https?:|mailto:)/i.test(trimmed) || /^[/#]/.test(trimmed)) return trimmed;
  return null;
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let plain = "";
  const flush = () => {
    if (plain) out.push({ kind: "text", text: plain });
    plain = "";
  };
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const code = /^`([^`]+)`/.exec(rest);
    if (code) {
      flush();
      out.push({ kind: "code", text: code[1] ?? "" });
      i += code[0].length;
      continue;
    }
    const strong = /^(\*\*|__)(.+?)\1/.exec(rest);
    if (strong) {
      flush();
      out.push({ kind: "strong", children: parseInline(strong[2] ?? "") });
      i += strong[0].length;
      continue;
    }
    const em = /^(\*|_)(?!\s)(.+?)\1/.exec(rest);
    if (em && (em[1] === "*" || !/\w/.test(text[i - 1] ?? ""))) {
      flush();
      out.push({ kind: "em", children: parseInline(em[2] ?? "") });
      i += em[0].length;
      continue;
    }
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest);
    if (link) {
      const href = safeHref(link[2] ?? "");
      flush();
      if (href) out.push({ kind: "link", href, children: parseInline(link[1] ?? "") });
      else out.push(...parseInline(link[1] ?? ""));
      i += link[0].length;
      continue;
    }
    plain += text[i];
    i++;
  }
  flush();
  return out;
}
