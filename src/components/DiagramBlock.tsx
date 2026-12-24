import { GitBranch } from 'lucide-react';

interface DiagramBlockProps {
  title?: string;
  content: string;
}

export function DiagramBlock({ title, content }: DiagramBlockProps) {
  return (
    <figure
      className="my-4 rounded-lg border overflow-hidden"
      data-testid="diagram-block"
      style={{
        backgroundColor: 'var(--bg-code)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <figcaption
        className="flex items-center gap-2 text-xs font-semibold px-3.5 py-2 border-b"
        style={{
          backgroundColor: 'var(--bg-subtle)',
          color: 'var(--text-primary)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <GitBranch size={13} style={{ color: 'var(--accent-primary)' }} />
        <span>{title ?? 'Visual flow'}</span>
      </figcaption>
      <pre
        className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed m-0 p-4"
        style={{ color: 'var(--text-primary)' }}
      >
        <code>{content}</code>
      </pre>
    </figure>
  );
}
