"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Check, Copy } from "lucide-react";

interface CopilotMarkdownProps {
  content: string;
  onNavigateInternal?: () => void;
}

function renderInline(text: string, onNavigateInternal?: () => void): React.ReactNode[] {
  // Handle inline links, bold, and inline code
  const pattern = /(\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|`([^`]+)`)/g;
  const out: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out.push(text.slice(lastIndex, match.index));
    }

    if (match[2] && match[3]) {
      const label = match[2];
      const href = match[3];
      const isInternal = href.startsWith("/") || href.startsWith("https://routellm.us");
      if (isInternal) {
        const cleanHref = href.replace(/^https:\/\/routellm\.us/, "") || "/";
        out.push(
          <Link
            key={`l-${keyIdx++}`}
            href={cleanHref}
            onClick={onNavigateInternal}
            className="text-indigo-600 dark:text-cyan-300 underline decoration-indigo-400/50 hover:decoration-indigo-500 font-medium"
          >
            {label}
          </Link>
        );
      } else {
        out.push(
          <a
            key={`a-${keyIdx++}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-indigo-600 dark:text-cyan-300 underline decoration-indigo-400/50 hover:decoration-indigo-500 font-medium"
          >
            {label}
          </a>
        );
      }
    } else if (match[4]) {
      out.push(
        <strong key={`b-${keyIdx++}`} className="font-semibold text-slate-950 dark:text-white">
          {match[4]}
        </strong>
      );
    } else if (match[5]) {
      out.push(
        <code
          key={`c-${keyIdx++}`}
          className="px-1.5 py-0.5 rounded-md bg-slate-200/70 dark:bg-white/[0.09] text-indigo-700 dark:text-cyan-200 font-mono text-[11.5px]"
        >
          {match[5]}
        </code>
      );
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    out.push(text.slice(lastIndex));
  }
  return out;
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  function copyCode() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  }

  return (
    <div className="my-2.5 rounded-xl overflow-hidden code-terminal border border-slate-800">
      <div className="px-3 py-1.5 bg-slate-900/90 border-b border-white/10 flex items-center justify-between text-[10px] font-mono text-slate-400">
        <span className="uppercase">{lang || "code"}</span>
        <button
          type="button"
          onClick={copyCode}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-slate-200 transition"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="p-3 overflow-x-auto text-[11.5px] leading-relaxed font-mono text-cyan-100">
        {code}
      </pre>
    </div>
  );
}

/**
 * Lightweight, zero-dependency Markdown renderer supporting fenced code blocks,
 * GFM tables, headings, lists, and clickable internal/external links.
 */
export function CopilotMarkdown({ content, onNavigateInternal }: CopilotMarkdownProps) {
  const segments = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2 text-[13px] leading-relaxed text-slate-800 dark:text-slate-200 break-words">
      {segments.map((seg, sIdx) => {
        if (seg.startsWith("```") && seg.endsWith("```")) {
          const inner = seg.slice(3, -3);
          const firstNl = inner.indexOf("\n");
          const lang = firstNl >= 0 ? inner.slice(0, firstNl).trim() : "";
          const code = firstNl >= 0 ? inner.slice(firstNl + 1).trimEnd() : inner.trim();
          return <CodeBlock key={`cb-${sIdx}`} lang={lang} code={code} />;
        }

        const lines = seg.split("\n");
        const nodes: React.ReactNode[] = [];
        let i = 0;

        while (i < lines.length) {
          const line = lines[i];
          const trimmed = line.trim();

          if (!trimmed) {
            i++;
            continue;
          }

          // Markdown table detection
          if (
            trimmed.startsWith("|") &&
            i + 1 < lines.length &&
            /^\s*\|?[\s:-]+\|/.test(lines[i + 1])
          ) {
            const headers = trimmed
              .split("|")
              .map((c) => c.trim())
              .filter(Boolean);
            i += 2; // skip header & divider
            const rows: string[][] = [];
            while (i < lines.length && lines[i].trim().startsWith("|")) {
              rows.push(
                lines[i]
                  .trim()
                  .split("|")
                  .map((c) => c.trim())
                  .filter(Boolean)
              );
              i++;
            }
            nodes.push(
              <div
                key={`tbl-${sIdx}-${i}`}
                className="overflow-x-auto my-2 rounded-xl border border-slate-200 dark:border-white/10"
              >
                <table className="w-full text-left text-[11.5px] border-collapse">
                  <thead className="bg-slate-100/90 dark:bg-white/[0.06]">
                    <tr>
                      {headers.map((h, hIdx) => (
                        <th
                          key={hIdx}
                          className="px-2.5 py-1.5 font-semibold text-slate-900 dark:text-white border-b border-slate-200 dark:border-white/10"
                        >
                          {renderInline(h, onNavigateInternal)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-white/[0.06]">
                    {rows.map((r, rIdx) => (
                      <tr key={rIdx}>
                        {r.map((cell, cIdx) => (
                          <td key={cIdx} className="px-2.5 py-1.5 text-slate-700 dark:text-slate-300">
                            {renderInline(cell, onNavigateInternal)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
            continue;
          }

          // Headings
          if (/^###\s+/.test(trimmed)) {
            nodes.push(
              <h4
                key={`h3-${sIdx}-${i}`}
                className="font-display text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-cyan-300 pt-1"
              >
                {renderInline(trimmed.replace(/^###\s+/, ""), onNavigateInternal)}
              </h4>
            );
            i++;
            continue;
          }
          if (/^##?\s+/.test(trimmed)) {
            nodes.push(
              <h3
                key={`h2-${sIdx}-${i}`}
                className="font-display text-sm font-bold text-slate-950 dark:text-white pt-1"
              >
                {renderInline(trimmed.replace(/^##?\s+/, ""), onNavigateInternal)}
              </h3>
            );
            i++;
            continue;
          }

          // Unordered or ordered lists
          if (/^([-*+]|\d+\.)\s+/.test(trimmed)) {
            const listItems: string[] = [];
            while (i < lines.length && /^([-*+]|\d+\.)\s+/.test(lines[i].trim())) {
              listItems.push(lines[i].trim().replace(/^([-*+]|\d+\.)\s+/, ""));
              i++;
            }
            nodes.push(
              <ul key={`ul-${sIdx}-${i}`} className="list-disc pl-4 space-y-1">
                {listItems.map((li, lIdx) => (
                  <li key={lIdx}>{renderInline(li, onNavigateInternal)}</li>
                ))}
              </ul>
            );
            continue;
          }

          nodes.push(
            <p key={`p-${sIdx}-${i}`}>{renderInline(trimmed, onNavigateInternal)}</p>
          );
          i++;
        }

        return <React.Fragment key={`seg-${sIdx}`}>{nodes}</React.Fragment>;
      })}
    </div>
  );
}

