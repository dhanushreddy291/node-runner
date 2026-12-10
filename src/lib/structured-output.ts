// Transform and model nodes often return a JSON document as a string.
// Parse those layers so the test panel can show fields and tables.

const MAX_UNWRAP_DEPTH = 8;
const ROW_LIMIT = 40;

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "code"; text: string };

export type OutputSection =
  | { type: "fields"; rows: Array<{ key: string; value: unknown }> }
  | { type: "block"; key: string; value: unknown };

function jsonCandidate(value: string): string {
  const trimmed = value.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return (fenced ? fenced[1] : trimmed).trim();
}

export function unwrapStructured(value: unknown, depth = 0): unknown {
  if (depth > MAX_UNWRAP_DEPTH) return value;
  if (typeof value === "string") {
    const candidate = jsonCandidate(value);
    if (!candidate || !/^[["{]/.test(candidate)) return value;
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (typeof parsed === "string") {
        const inner = parsed.trim();
        if (inner.startsWith("{") || inner.startsWith("[")) {
          return unwrapStructured(parsed, depth + 1);
        }
        return parsed;
      }
      if (parsed && typeof parsed === "object") {
        return unwrapStructured(parsed, depth + 1);
      }
      return value;
    } catch {
      return value;
    }
  }
  if (Array.isArray(value)) {
    return value.map((item) => unwrapStructured(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value)) {
      out[key] = unwrapStructured(inner, depth + 1);
    }
    return out;
  }
  return value;
}

export function outputCopyText(value: unknown): string {
  const unwrapped = unwrapStructured(value);
  if (typeof unwrapped === "string") return unwrapped;
  try {
    return JSON.stringify(unwrapped, null, 2) ?? "null";
  } catch {
    return String(unwrapped);
  }
}

export function isHttpUrl(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

export function linkLabel(value: string): string {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return "Open";
  }
}

export function isCompactValue(value: unknown): boolean {
  if (value == null || typeof value === "number" || typeof value === "boolean") return true;
  if (typeof value !== "string") return false;
  if (isHttpUrl(value)) return true;
  return value.length <= 120 && !/[\n\r]/.test(value);
}

export function sectionRecord(record: Record<string, unknown>): OutputSection[] {
  const sections: OutputSection[] = [];
  let rows: Array<{ key: string; value: unknown }> = [];
  const flush = () => {
    if (rows.length === 0) return;
    sections.push({ type: "fields", rows });
    rows = [];
  };
  for (const [key, inner] of Object.entries(record)) {
    if (isCompactValue(inner)) {
      rows.push({ key, value: inner });
    } else {
      flush();
      sections.push({ type: "block", key, value: inner });
    }
  }
  flush();
  return sections;
}

export function recordRows(value: unknown[]): Record<string, unknown>[] | null {
  if (value.length === 0) return null;
  const rows: Record<string, unknown>[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    rows.push(item as Record<string, unknown>);
  }
  return rows;
}

export function columnKeys(rows: Record<string, unknown>[]): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}

export function visibleRowCount(total: number): number {
  return Math.min(total, ROW_LIMIT);
}

export function looksLikeMarkdown(text: string): boolean {
  if (!text) return false;
  return (
    /(^|\n)\s{0,3}#{1,4}\s+\S/.test(text) ||
    /(^|\n)\s*\|.+\|/.test(text) ||
    /(^|\n)\s*[-*]\s+\S/.test(text) ||
    /(^|\n)\s*\d+\.\s+\S/.test(text) ||
    /\*\*[^*\n]+\*\*/.test(text)
  );
}

function splitCells(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|")) text = text.slice(0, -1);
  return text.split("|").map((cell) => cell.trim());
}

function isSeparator(line: string): boolean {
  const cells = splitCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function toTable(lines: string[]): MarkdownBlock | null {
  if (lines.length < 2 || !isSeparator(lines[1])) return null;
  const headers = splitCells(lines[0]);
  if (headers.length === 0 || headers.every((cell) => cell === "")) return null;
  const rows = lines.slice(2).map((line) => {
    const cells = splitCells(line);
    return headers.map((_, index) => cells[index] ?? "");
  });
  return { type: "table", headers, rows };
}

export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    if (line.trim().startsWith("```")) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith("```")) {
        code.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }

    const heading = /^(#{1,4})\s+(.*?)\s*#*$/.exec(line.trim());
    if (heading) {
      const level = heading[1].length as 1 | 2 | 3 | 4;
      blocks.push({ type: "heading", level, text: heading[2].trim() });
      index += 1;
      continue;
    }

    if (line.trim().startsWith("|")) {
      const tableLines: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith("|")) {
        tableLines.push(lines[index].trim());
        index += 1;
      }
      const table = toTable(tableLines);
      blocks.push(table ?? { type: "paragraph", text: tableLines.join(" ") });
      continue;
    }

    const listMatch = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line);
    if (listMatch) {
      const ordered = /\d+\./.test(listMatch[2]);
      const items: string[] = [];
      while (index < lines.length) {
        const match = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(lines[index]);
        if (!match) break;
        const itemOrdered = /\d+\./.test(match[2]);
        if (itemOrdered !== ordered) break;
        items.push(match[3].trim());
        index += 1;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length && lines[index].trim()) {
      const next = lines[index].trim();
      if (
        next.startsWith("```") ||
        next.startsWith("|") ||
        /^(#{1,4})\s+\S/.test(next) ||
        /^([-*]|\d+\.)\s+\S/.test(next)
      ) {
        break;
      }
      paragraph.push(next);
      index += 1;
    }
    if (paragraph.length > 0) {
      blocks.push({ type: "paragraph", text: paragraph.join(" ") });
    } else {
      index += 1;
    }
  }

  return blocks;
}
