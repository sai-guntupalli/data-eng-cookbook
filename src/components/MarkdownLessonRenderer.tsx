import { marked } from 'marked';
import type { DatasetMap } from '../content/schemas';
import type { LessonSegment } from '../content/markdown';
import { CodeBlock } from './CodeBlock';
import { DiagramBlock } from './DiagramBlock';

interface MarkdownLessonRendererProps {
  segments: LessonSegment[];
  datasets: DatasetMap;
}

export function MarkdownLessonRenderer({ segments, datasets }: MarkdownLessonRendererProps) {
  return (
    <div className="space-y-2 prose-lesson-group">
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

        const html = marked.parse(seg.content, { async: false, gfm: true }) as string;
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
