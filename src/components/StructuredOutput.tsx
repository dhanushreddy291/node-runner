"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Check, Copy } from "lucide-react";
import {
  columnKeys,
  isHttpUrl,
  linkLabel,
  looksLikeMarkdown,
  outputCopyText,
  parseMarkdown,
  recordRows,
  sectionRecord,
  unwrapStructured,
  visibleRowCount,
  type MarkdownBlock,
} from "@/lib/structured-output";

function CopyTextButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex items-center gap-1 rounded-none bg-[#E7EEF2] hover:bg-[#DDE6EC] text-[#243038] hover:text-[#101418] border border-[#C3CED6] transition-colors cursor-pointer text-xs px-1.5 py-0.5 font-mono"
    >
      {copied ? (
        <>
          <Check className="h-3 w-3 text-[#C2410C]" />
          <span>Copied</span>
        </>
      ) : (
        <>
          <Copy className="h-3 w-3 text-[#4A5C68]" />
          <span>Copy</span>
        </>
      )}
    </button>
  );
}

function dottedLabel(text: string): React.ReactNode {
  if (!/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(text)) return text;
  const parts = text.split(".");
  return parts.map((part, index) => (
    <span key={`${part}-${index}`}>
      {index > 0 && <wbr />}
      {index > 0 ? `.${part}` : part}
    </span>
  ));
}

function TextLink({
  href,
  children,
  clip = false,
}: {
  href: string;
  children: React.ReactNode;
  clip?: boolean;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer noopener"
      title={href}
      className={`underline decoration-[#C3CED6] underline-offset-2 hover:text-[#C2410C] hover:decoration-[#C2410C] ${
        clip ? "block max-w-full truncate" : "break-words"
      }`}
    >
      {children}
    </a>
  );
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const pattern =
    /\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s)]+/g;
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) nodes.push(text.slice(last, start));
    const token = match[0];
    const key = `${keyPrefix}-${index}`;
    index += 1;
    if (token.startsWith("**")) {
      nodes.push(
        <strong key={key} className="font-semibold text-[#101418]">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("`")) {
      nodes.push(
        <code key={key} className="font-mono text-[11px] bg-[#E7EEF2] px-1 py-0.5">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("*")) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith("[")) {
      const linked = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(token);
      if (linked && isHttpUrl(linked[2])) {
        nodes.push(
          <TextLink key={key} href={linked[2]}>
            {linked[1]}
          </TextLink>,
        );
      } else {
        nodes.push(token);
      }
    } else if (isHttpUrl(token)) {
      nodes.push(
        <TextLink key={key} href={token}>
          {linkLabel(token)}
        </TextLink>,
      );
    } else {
      nodes.push(token);
    }
    last = start + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

const cellClass =
  "min-w-0 overflow-hidden break-words px-2 py-1.5 align-top border-b border-[#C3CED6] text-left text-[#243038]";
const headClass =
  "min-w-0 overflow-hidden break-words px-2 py-1.5 text-left align-bottom font-mono text-[11px] font-medium text-[#4A5C68] border-b border-[#C3CED6] bg-[#E7EEF2]";

function MarkdownTable({ block, blockKey }: { block: Extract<MarkdownBlock, { type: "table" }>; blockKey: string }) {
  return (
    <div className="overflow-x-auto border border-[#C3CED6]">
      <table className="w-full table-fixed border-collapse text-xs">
        <thead>
          <tr>
            {block.headers.map((header, headerIndex) => (
              <th key={`${blockKey}-h-${headerIndex}`} scope="col" className={headClass}>
                {renderInline(header, `${blockKey}-h-${headerIndex}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, rowIndex) => (
            <tr key={`${blockKey}-r-${rowIndex}`}>
              {row.map((cell, cellIndex) => (
                <td key={`${blockKey}-${rowIndex}-${cellIndex}`} className={cellClass}>
                  {renderInline(cell, `${blockKey}-${rowIndex}-${cellIndex}`)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MarkdownView({ text }: { text: string }) {
  const blocks = parseMarkdown(text);
  if (blocks.length === 0) {
    return <p className="text-xs text-[#4A5C68]">Empty</p>;
  }
  return (
    <div className="space-y-2 text-xs leading-relaxed text-[#243038]">
      {blocks.map((block, index) => {
        const key = `md-${index}`;
        if (block.type === "heading") {
          const className =
            block.level === 1
              ? "text-sm font-semibold leading-snug text-[#101418]"
              : "text-xs font-semibold leading-snug text-[#101418]";
          if (block.level === 1) {
            return (
              <h3 key={key} className={className}>
                {renderInline(block.text, key)}
              </h3>
            );
          }
          return (
            <h4 key={key} className={className}>
              {renderInline(block.text, key)}
            </h4>
          );
        }
        if (block.type === "list") {
          const ListTag = block.ordered ? "ol" : "ul";
          return (
            <ListTag
              key={key}
              className={`space-y-1 pl-4 ${block.ordered ? "list-decimal" : "list-disc"}`}
            >
              {block.items.map((item, itemIndex) => (
                <li key={`${key}-${itemIndex}`} className="break-words">
                  {renderInline(item, `${key}-${itemIndex}`)}
                </li>
              ))}
            </ListTag>
          );
        }
        if (block.type === "table") return <MarkdownTable key={key} block={block} blockKey={key} />;
        if (block.type === "code") {
          return (
            <pre
              key={key}
              className="overflow-x-auto whitespace-pre-wrap bg-[#E7EEF2] p-2 font-mono text-[11px] text-[#243038]"
            >
              {block.text}
            </pre>
          );
        }
        return (
          <p key={key} className="break-words">
            {renderInline(block.text, key)}
          </p>
        );
      })}
    </div>
  );
}

function FieldsTable({ rows }: { rows: Array<{ key: string; value: unknown }> }) {
  return (
    <table className="w-full border-collapse text-xs">
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} className="border-b border-[#C3CED6] last:border-b-0">
            <th
              scope="row"
              className="w-[34%] px-3 py-2 text-left align-top font-mono text-[11px] font-medium text-[#4A5C68]"
            >
              {row.key}
            </th>
            <td className="px-3 py-2 align-top text-[#243038] break-words">
              <ValueView value={row.value} dense depth={1} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RecordView({ record, depth }: { record: Record<string, unknown>; depth: number }) {
  const sections = sectionRecord(record);
  if (sections.length === 0) {
    return <p className="px-3 py-2 text-xs text-[#4A5C68]">Empty</p>;
  }
  return (
    <div className="divide-y divide-[#C3CED6]">
      {sections.map((section, index) =>
        section.type === "fields" ? (
          <FieldsTable key={`fields-${index}`} rows={section.rows} />
        ) : (
          <div key={section.key} className="space-y-2 px-3 py-2.5">
            <p className="font-mono text-[11px] font-medium text-[#4A5C68]">{section.key}</p>
            <ValueView value={section.value} depth={depth + 1} />
          </div>
        ),
      )}
    </div>
  );
}

function shouldStackRecords(rows: Record<string, unknown>[], columns: string[]): boolean {
  let longest = 0;
  for (const row of rows) {
    for (const column of columns) {
      const cell = row[column];
      if (typeof cell === "string" && !isHttpUrl(cell)) {
        longest = Math.max(longest, cell.length);
      }
    }
  }
  return longest > 18;
}

function StackedRecords({
  rows,
  columns,
  depth,
}: {
  rows: Record<string, unknown>[];
  columns: string[];
  depth: number;
}) {
  return (
    <div className="divide-y divide-[#C3CED6]">
      {rows.map((row, rowIndex) => (
        <table
          key={rowIndex}
          className={`w-full border-collapse text-xs ${rowIndex % 2 === 1 ? "bg-[#E7EEF2]" : ""}`}
        >
          <tbody>
            {columns.map((column) => (
              <tr key={column} className="border-b border-[#C3CED6] last:border-b-0">
                <th
                  scope="row"
                  className="w-[34%] px-3 py-1.5 text-left align-top font-mono text-[11px] font-medium text-[#4A5C68]"
                >
                  {column}
                </th>
                <td className="px-3 py-1.5 align-top text-[#243038] break-words">
                  <ValueView value={row[column]} dense depth={depth + 1} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  );
}

function ArrayView({ items, depth }: { items: unknown[]; depth: number }) {
  if (items.length === 0) {
    return <p className="px-3 py-2 text-xs text-[#4A5C68]">No rows</p>;
  }
  const records = recordRows(items);
  if (!records) {
    const shown = items.slice(0, visibleRowCount(items.length));
    return (
      <ul className="list-disc space-y-1 px-5 py-2 text-xs text-[#243038]">
        {shown.map((item, index) => (
          <li key={index} className="break-words">
            <ValueView value={item} dense depth={depth + 1} />
          </li>
        ))}
      </ul>
    );
  }

  const columns = columnKeys(records);
  const shown = records.slice(0, visibleRowCount(records.length));
  if (shouldStackRecords(shown, columns)) {
    return (
      <div>
        <StackedRecords rows={shown} columns={columns} depth={depth} />
        {records.length > shown.length && (
          <p className="px-3 py-1.5 text-[11px] text-[#4A5C68]">
            Showing {shown.length} of {records.length} rows
          </p>
        )}
      </div>
    );
  }
  const urlColumns = new Set(
    columns.filter((column) => {
      let sawUrl = false;
      for (const row of records) {
        const cell = row[column];
        if (typeof cell !== "string" || cell === "") continue;
        if (!isHttpUrl(cell)) return false;
        sawUrl = true;
      }
      return sawUrl;
    }),
  );
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full table-fixed border-collapse text-xs">
          <colgroup>
            {columns.map((column) => (
              <col key={column} style={urlColumns.has(column) ? { width: "4.75rem" } : undefined} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {columns.map((column) => (
                <th key={column} scope="col" className={headClass}>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {columns.map((column) => (
                  <td key={column} className={cellClass}>
                    <ValueView value={row[column]} dense depth={depth + 1} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {records.length > shown.length && (
        <p className="px-3 py-1.5 text-[11px] text-[#4A5C68]">
          Showing {shown.length} of {records.length} rows
        </p>
      )}
    </div>
  );
}

function ValueView({
  value,
  depth,
  dense = false,
}: {
  value: unknown;
  depth: number;
  dense?: boolean;
}) {
  if (depth > 6) {
    let text = "";
    try {
      text = JSON.stringify(value, null, 2) ?? "null";
    } catch {
      text = String(value);
    }
    return (
      <pre className="whitespace-pre-wrap font-mono text-[11px] text-[#243038]">{text}</pre>
    );
  }
  if (value == null) {
    return <span className="text-xs text-[#4A5C68]">{dense ? "—" : "No output"}</span>;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return <span className="font-mono text-xs text-[#243038]">{String(value)}</span>;
  }
  if (typeof value === "string") {
    if (value === "") {
      return dense ? null : <span className="text-xs text-[#4A5C68]">Empty</span>;
    }
    if (isHttpUrl(value)) {
      const host = linkLabel(value);
      const compact = host.length > 22;
      return (
        <TextLink href={value} clip={!compact}>
          {compact ? "Open" : dottedLabel(host)}
        </TextLink>
      );
    }
    if (looksLikeMarkdown(value)) {
      if (dense && !value.includes("\n")) {
        return <span className="text-xs break-words">{renderInline(value, "inline")}</span>;
      }
      return <MarkdownView text={value} />;
    }
    if (value.includes("\n") || (!dense && value.length > 160)) {
      return (
        <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#243038]">
          {value}
        </pre>
      );
    }
    return <span className="text-xs text-[#243038]">{dottedLabel(value)}</span>;
  }
  if (Array.isArray(value)) return <ArrayView items={value} depth={depth} />;
  if (typeof value === "object") {
    return <RecordView record={value as Record<string, unknown>} depth={depth} />;
  }
  return <span className="font-mono text-xs">{String(value)}</span>;
}

export function StructuredOutput({
  value,
  label,
  scroll = false,
}: {
  value: unknown;
  label?: string;
  scroll?: boolean;
}) {
  const [raw, setRaw] = useState(false);
  const structured = useMemo(() => unwrapStructured(value), [value]);
  const copyText = useMemo(() => outputCopyText(value), [value]);
  const canToggle = structured !== null && typeof structured === "object";

  useEffect(() => {
    setRaw(false);
  }, [value]);

  const frameClass = [
    "min-w-0 max-w-full overflow-x-auto rounded-none border border-[#C3CED6] bg-[#F7F9FB]",
    scroll ? "max-h-80 overflow-y-auto" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const inset = !raw && (structured === null || typeof structured !== "object");

  return (
    <div className="min-w-0 space-y-1.5">
      {label && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[#4A5C68]">{label}</span>
          <div className="flex items-center gap-2">
            {canToggle && (
              <button
                type="button"
                onClick={() => setRaw((current) => !current)}
                className="text-xs text-[#4A5C68] hover:text-[#243038] cursor-pointer"
              >
                {raw ? "Pretty" : "JSON"}
              </button>
            )}
            <CopyTextButton text={copyText} />
          </div>
        </div>
      )}
      <div className={frameClass}>
        {raw ? (
          <pre className="overflow-x-auto whitespace-pre-wrap p-3 font-mono text-xs leading-relaxed text-[#243038]">
            {copyText}
          </pre>
        ) : (
          <div className={inset ? "p-3" : undefined}>
            <ValueView value={structured} depth={0} />
          </div>
        )}
      </div>
    </div>
  );
}
