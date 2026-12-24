import { Fragment, useRef, type ReactNode } from 'react';
import { marked } from 'marked';
import { ChevronDown } from 'lucide-react';
import type { DatasetMap } from '../content/schemas';
import type { LessonSegment } from '../content/markdown';
import { CodeBlock } from './CodeBlock';
import { DiagramBlock } from './DiagramBlock';

export interface SectionHeading {
  id: string;
  label: string;
  level: 2 | 3;
}

export interface InlineVisualSlot {
  node: ReactNode;
  afterHeading?: string;
}

interface MarkdownLessonRendererProps {
  segments: LessonSegment[];
  datasets: DatasetMap;
  hideInlineTocOnXl?: boolean;
  inlineVisual?: InlineVisualSlot | null;
}

const WRONG_SVG =
  '<span class="lesson-status-badge lesson-status-wrong" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></span>';

const RIGHT_SVG =
  '<span class="lesson-status-badge lesson-status-right" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>';

function cleanHeadingLabel(raw: string): string {
  // Preserve inline code contents first without stripping *args / **kwargs inside code
  const codeTokens: string[] = [];
  let text = raw.replace(/`([^`]+)`/g, (_m, inner: string) => {
    const idx = codeTokens.length;
    codeTokens.push(inner);
    return `__CODE_${idx}__`;
  });

  // Strip matched **bold** pairs only
  text = text.replace(/\*\*([^*]+)\*\*/g, '$1');
  // Strip matched *italic* pairs only when surrounded by spaces/boundaries (never eat *args / **kwargs)
  text = text.replace(/(^|\s)\*([^\s*][^*]*[^\s*])\*(?=\s|$|[.,:;?!])/g, '$1$2');

  // Restore inline code tokens
  text = text.replace(/__CODE_(\d+)__/g, (_m, idxStr: string) => codeTokens[Number(idxStr)] ?? '');
  return text.trim();
}

function slugifyHeading(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section'
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function extractLessonHeadings(segments: LessonSegment[]): {
  allHeadings: SectionHeading[];
  segmentHeadingIds: Map<number, { h2: string[]; h3: string[] }>;
} {
  const allHeadings: SectionHeading[] = [];
  const segmentHeadingIds = new Map<number, { h2: string[]; h3: string[] }>();
  let headingIdx = 0;

  segments.forEach((seg, segIdx) => {
    if (seg.type !== 'markdown') return;
    const h2Ids: string[] = [];
    const h3Ids: string[] = [];
    const matches = seg.content.matchAll(/^(#{2,3})\s+(.+)$/gm);
    for (const match of matches) {
      const level = (match[1] === '###' ? 3 : 2) as 2 | 3;
      const label = cleanHeadingLabel(match[2] ?? '');
      const id = `sec-${headingIdx}-${slugifyHeading(label)}`;
      headingIdx += 1;
      allHeadings.push({ id, label, level });
      if (level === 2) h2Ids.push(id);
      else h3Ids.push(id);
    }
    segmentHeadingIds.set(segIdx, { h2: h2Ids, h3: h3Ids });
  });

  return { allHeadings, segmentHeadingIds };
}

function enhanceLessonHtml(
  rawHtml: string,
  ids: { h2: string[]; h3: string[] },
): string {
  let h2Cursor = 0;
  let enhanced = rawHtml.replace(/<h2([^>]*)>/g, (full, attrs: string) => {
    const id = ids.h2[h2Cursor];
    h2Cursor += 1;
    if (!id || /\bid=/.test(attrs)) return full;
    return `<h2 id="${id}"${attrs}>`;
  });

  let h3Cursor = 0;
  enhanced = enhanced.replace(/<h3([^>]*)>/g, (full, attrs: string) => {
    const id = ids.h3[h3Cursor];
    h3Cursor += 1;
    if (!id || /\bid=/.test(attrs)) return full;
    return `<h3 id="${id}"${attrs}>`;
  });

  enhanced = enhanced.replace(
    /<table>([\s\S]*?)<\/table>/g,
    '<div class="lesson-table-wrap"><table>$1</table></div>',
  );

  enhanced = enhanced.replace(
    /<li>\s*(?:<p>)?\s*❌\s*([\s\S]*?)(?:<\/p>)?\s*<\/li>/g,
    (_m, inner: string) =>
      `<li class="lesson-wrong-item">${WRONG_SVG}<div class="lesson-status-body">${inner.trim()}</div></li>`,
  );

  enhanced = enhanced.replace(
    /<li>\s*(?:<p>)?\s*✅\s*([\s\S]*?)(?:<\/p>)?\s*<\/li>/g,
    (_m, inner: string) =>
      `<li class="lesson-right-item">${RIGHT_SVG}<div class="lesson-status-body">${inner.trim()}</div></li>`,
  );

  enhanced = enhanced.replace(
    /<blockquote>(\s*<p>\s*<strong>(?:Watch Out|Pitfall|Gotcha|Caution):<\/strong>)/gi,
    '<blockquote class="callout-warn">$1',
  );

  return enhanced;
}

function countHeadingLevels(md: string): { h2: number; h3: number } {
  let h2 = 0;
  let h3 = 0;
  const matches = md.matchAll(/^(#{2,3})\s+.+$/gm);
  for (const m of matches) {
    if (m[1] === '###') h3 += 1;
    else h2 += 1;
  }
  return { h2, h3 };
}

function findInlineVisualSplit(
  segments: LessonSegment[],
  afterHeading?: string,
): { segIdx: number; splitOffset: number } | null {
  const needle = afterHeading?.trim().toLowerCase();

  if (needle) {
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]!;
      if (seg.type !== 'markdown') continue;
      const re = /^##\s+(.+)$/gm;
      let match: RegExpExecArray | null;
      while ((match = re.exec(seg.content)) !== null) {
        const label = cleanHeadingLabel(match[1] ?? '').toLowerCase();
        if (label.includes(needle)) {
          // Place visual right after the intro paragraph of the matched ## heading (before lists/subheadings/next ##)
          const afterHeadingIdx = match.index + match[0].length;
          const rest = seg.content.slice(afterHeadingIdx);
          const trimmedLead = rest.match(/^\s*/)?.[0] ?? '';
          const bodyStart = afterHeadingIdx + trimmedLead.length;
          const body = seg.content.slice(bodyStart);

          // If the first block is a short prose paragraph (not a heading/list), split right after it
          const firstBreak = body.search(/\n\s*\n/);
          if (firstBreak !== -1) {
            const firstBlock = body.slice(0, firstBreak).trim();
            if (firstBlock && !/^(?:#{1,6}\s|[-*+]\s|\d+\.\s|\|)/.test(firstBlock)) {
              return { segIdx: i, splitOffset: bodyStart + firstBreak };
            }
          }
          // Otherwise split right after the heading line itself
          return { segIdx: i, splitOffset: afterHeadingIdx };
        }
      }
    }
  }

  // Default: place right after the first ## intro section (before the second ## heading)
  let h2Seen = 0;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!;
    if (seg.type !== 'markdown') continue;
    const re = /^##\s+(.+)$/gm;
    let match: RegExpExecArray | null;
    while ((match = re.exec(seg.content)) !== null) {
      h2Seen += 1;
      if (h2Seen === 2) {
        return { segIdx: i, splitOffset: match.index };
      }
    }
  }

  // Fallback: after the first markdown segment
  const firstMdIdx = segments.findIndex((s) => s.type === 'markdown');
  if (firstMdIdx !== -1) {
    const seg = segments[firstMdIdx]!;
    if (seg.type === 'markdown') {
      return { segIdx: firstMdIdx, splitOffset: seg.content.length };
    }
  }
  return null;
}

export function MarkdownLessonRenderer({
  segments,
  datasets,
  hideInlineTocOnXl = false,
  inlineVisual = null,
}: MarkdownLessonRendererProps) {
  const tocDetailsRef = useRef<HTMLDetailsElement | null>(null);
  const { allHeadings, segmentHeadingIds } = extractLessonHeadings(segments);
  const topLevelHeadings = allHeadings.filter((h) => h.level === 2);

  const visualSplit = inlineVisual
    ? findInlineVisualSplit(segments, inlineVisual.afterHeading)
    : null;

  const handleJump = (id: string) => {
    const target = document.getElementById(id);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (tocDetailsRef.current) {
      tocDetailsRef.current.open = false;
    }
  };

  return (
    <div className="space-y-2 prose-lesson-group">
      {topLevelHeadings.length >= 3 && (
        <details
          ref={tocDetailsRef}
          data-testid="lesson-toc"
          className={`group mb-4 rounded-lg border overflow-hidden ${
            hideInlineTocOnXl ? 'xl:hidden' : ''
          }`}
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <summary
            className="flex items-center justify-between gap-2 px-3 py-2 text-xs font-semibold cursor-pointer list-none select-none [&::-webkit-details-marker]:hidden"
            style={{ color: 'var(--text-primary)' }}
          >
            <span>
              On this page
              <span className="font-normal ml-1.5" style={{ color: 'var(--text-muted)' }}>
                · {topLevelHeadings.length} sections
              </span>
            </span>
            <ChevronDown
              size={14}
              className="shrink-0 transition-transform group-open:rotate-180"
              style={{ color: 'var(--text-muted)' }}
              aria-hidden="true"
            />
          </summary>
          <nav
            aria-label="On this page"
            className="px-3 pb-3 pt-1 flex flex-wrap gap-1.5 border-t"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {topLevelHeadings.map((heading) => (
              <button
                key={heading.id}
                type="button"
                onClick={() => handleJump(heading.id)}
                className="text-xs px-2.5 py-1 rounded-md border cursor-pointer transition-colors hover:bg-[var(--bg-hover)] text-left"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                {heading.label}
              </button>
            ))}
          </nav>
        </details>
      )}

      {segments.map((seg, idx) => {
        if (seg.type === 'code') {
          if (seg.block.mode === 'diagram') {
            return (
              <DiagramBlock
                key={`diagram-${idx}-${seg.block.index}`}
                title={seg.block.title}
                content={seg.block.code}
              />
            );
          }

          return (
            <CodeBlock
              key={`code-${idx}-${seg.block.index}`}
              code={seg.block.code}
              language={seg.block.language}
              mode={seg.block.mode}
              runtime={seg.block.runtime}
              dataset={seg.block.dataset}
              datasets={datasets}
              label={seg.block.label}
            />
          );
        }

        const ids = segmentHeadingIds.get(idx) ?? { h2: [], h3: [] };
        if (inlineVisual && visualSplit && visualSplit.segIdx === idx) {
          const beforeMd = seg.content.slice(0, visualSplit.splitOffset);
          const afterMd = seg.content.slice(visualSplit.splitOffset);
          const beforeCounts = countHeadingLevels(beforeMd);
          const beforeIds = {
            h2: ids.h2.slice(0, beforeCounts.h2),
            h3: ids.h3.slice(0, beforeCounts.h3),
          };
          const afterIds = {
            h2: ids.h2.slice(beforeCounts.h2),
            h3: ids.h3.slice(beforeCounts.h3),
          };
          const beforeHtml = beforeMd.trim()
            ? enhanceLessonHtml(marked.parse(beforeMd, { async: false, gfm: true }) as string, beforeIds)
            : '';
          const afterHtml = afterMd.trim()
            ? enhanceLessonHtml(marked.parse(afterMd, { async: false, gfm: true }) as string, afterIds)
            : '';

          return (
            <Fragment key={`md-${idx}`}>
              {beforeHtml && (
                <div className="prose-lesson" dangerouslySetInnerHTML={{ __html: beforeHtml }} />
              )}
              <div data-testid="inline-lesson-visual">{inlineVisual.node}</div>
              {afterHtml && (
                <div className="prose-lesson" dangerouslySetInnerHTML={{ __html: afterHtml }} />
              )}
            </Fragment>
          );
        }

        const rawHtml = marked.parse(seg.content, { async: false, gfm: true }) as string;
        const html = enhanceLessonHtml(rawHtml, ids);
        return (
          <div
            key={`md-${idx}`}
            className="prose-lesson"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}

      {inlineVisual && !visualSplit && (
        <div data-testid="inline-lesson-visual">{inlineVisual.node}</div>
      )}
    </div>
  );
}
