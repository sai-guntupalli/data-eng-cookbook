import { marked } from 'marked';
import type { DatasetMap } from '../content/schemas';
import type { LessonSegment } from '../content/markdown';
import { CodeBlock } from './CodeBlock';
import { DiagramBlock } from './DiagramBlock';

export interface SectionHeading {
  id: string;
  label: string;
}

interface MarkdownLessonRendererProps {
  segments: LessonSegment[];
  datasets: DatasetMap;
  hideInlineTocOnXl?: boolean;
}

const WRONG_SVG =
  '<span class="lesson-status-badge lesson-status-wrong" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></span>';

const RIGHT_SVG =
  '<span class="lesson-status-badge lesson-status-right" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>';

function cleanHeadingLabel(raw: string): string {
  return raw
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .trim();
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
  segmentHeadingIds: Map<number, string[]>;
} {
  const allHeadings: SectionHeading[] = [];
  const segmentHeadingIds = new Map<number, string[]>();
  let headingIdx = 0;

  segments.forEach((seg, segIdx) => {
    if (seg.type !== 'markdown') return;
    const idsForSegment: string[] = [];
    const matches = seg.content.matchAll(/^##\s+(.+)$/gm);
    for (const match of matches) {
      const label = cleanHeadingLabel(match[1] ?? '');
      const id = `sec-${headingIdx}-${slugifyHeading(label)}`;
      headingIdx += 1;
      allHeadings.push({ id, label });
      idsForSegment.push(id);
    }
    segmentHeadingIds.set(segIdx, idsForSegment);
  });

  return { allHeadings, segmentHeadingIds };
}

function enhanceLessonHtml(rawHtml: string, sectionIds: string[]): string {
  let headingCursor = 0;
  let enhanced = rawHtml.replace(/<h2([^>]*)>/g, (full, attrs: string) => {
    const id = sectionIds[headingCursor];
    headingCursor += 1;
    if (!id || /\bid=/.test(attrs)) return full;
    return `<h2 id="${id}"${attrs}>`;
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

export function MarkdownLessonRenderer({
  segments,
  datasets,
  hideInlineTocOnXl = false,
}: MarkdownLessonRendererProps) {
  const { allHeadings, segmentHeadingIds } = extractLessonHeadings(segments);

  const handleJump = (id: string) => {
    const target = document.getElementById(id);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="space-y-2 prose-lesson-group">
      {allHeadings.length >= 3 && (
        <nav
          data-testid="lesson-toc"
          aria-label="On this page"
          className={`mb-5 rounded-lg border p-3.5 ${hideInlineTocOnXl ? 'xl:hidden' : ''}`}
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div
            className="text-xs font-semibold mb-2"
            style={{ color: 'var(--text-primary)' }}
          >
            On this page
          </div>
          <div className="flex flex-wrap gap-1.5">
            {allHeadings.map((heading) => (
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
          </div>
        </nav>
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

        const rawHtml = marked.parse(seg.content, { async: false, gfm: true }) as string;
        const html = enhanceLessonHtml(rawHtml, segmentHeadingIds.get(idx) ?? []);
        return (
          <div
            key={`md-${idx}`}
            className="prose-lesson"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </div>
  );
}
