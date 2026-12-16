import { GitBranch } from 'lucide-react';

interface DiagramBlockProps {
  title?: string;
  content: string;
}

export function DiagramBlock({ title, content }: DiagramBlockProps) {
  return (
    <figure
      className="my-4 rounded-xl border p-4"
      data-testid="diagram-block"
      style={{
        backgroundColor: 'var(--bg-code)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      <figcaption
        className="flex items-center gap-2 text-xs font-semibold mb-2.5 pb-2 border-b"
        style={{
          color: 'var(--accent-primary)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <GitBranch size={13} />
        <span>{title ?? 'Visual Flow'}</span>
      </figcaption>
      <pre
        className="whitespace-pre-wrap break-words font-mono text-xs sm:text-[13px] leading-relaxed m-0"
        style={{ color: 'var(--text-primary)' }}
      >
        <code>{content}</code>
      </pre>
    </figure>
  );
}
