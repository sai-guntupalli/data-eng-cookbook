import { marked } from 'marked';
import type { DatasetMap } from '../content/schemas';
import type { LessonSegment } from '../content/markdown';
import { CodeBlock } from './CodeBlock';
import { DiagramBlock } from './DiagramBlock';

interface MarkdownLessonRendererProps {
  segments: LessonSegment[];
  datasets: DatasetMap;
}

interface SectionHeading {
  id: string;
  label: string;
}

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
  enhanced = enhanced.replace(/<li>(\s*(?:<p>)?\s*❌)/g, '<li class="lesson-wrong-item">$1');
  enhanced = enhanced.replace(/<li>(\s*(?:<p>)?\s*✅)/g, '<li class="lesson-right-item">$1');
  return enhanced;
}

export function MarkdownLessonRenderer({ segments, datasets }: MarkdownLessonRendererProps) {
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
          className="mb-4 rounded-xl border p-3"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div
            className="text-[11px] font-semibold uppercase tracking-wider mb-2"
            style={{ color: 'var(--text-muted)' }}
          >
            On this page
          </div>
          <div className="flex flex-wrap gap-1.5">
            {allHeadings.map((heading) => (
              <button
                key={heading.id}
                type="button"
                onClick={() => handleJump(heading.id)}
                className="text-xs px-2.5 py-1 rounded-full border cursor-pointer transition hover:opacity-90 text-left"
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
