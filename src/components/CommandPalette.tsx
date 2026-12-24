import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Code2, HelpCircle, Layers, Search, X } from 'lucide-react';
import { searchIndex } from '../content/loader';
import type { SearchEntry } from '../content/schemas';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

type KindFilter = 'all' | 'course' | 'lesson' | 'challenge' | 'drill';

const FILTER_TABS: Array<{ key: KindFilter; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'course', label: 'Tracks' },
  { key: 'lesson', label: 'Lessons' },
  { key: 'challenge', label: 'Problems' },
  { key: 'drill', label: 'Interview' },
];

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

function scoreEntry(entry: SearchEntry, q: string): number {
  const title = stripInlineMarkdown(entry.title).toLowerCase();
  const course = entry.courseTitle.toLowerCase();
  const subtitle = entry.subtitle.toLowerCase();
  const tags = entry.tags.map((t) => t.toLowerCase());

  let score = 0;
  if (title === q) score += 120;
  else if (title.startsWith(q)) score += 80;
  else if (title.includes(q)) score += 45;

  if (course === q) score += 60;
  else if (course.startsWith(q)) score += 40;
  else if (course.includes(q)) score += 20;

  if (tags.some((t) => t === q)) score += 32;
  else if (tags.some((t) => t.includes(q))) score += 18;

  if (subtitle.includes(q)) score += 12;

  if (score === 0) return 0;

  if (entry.kind === 'course') score += 30;
  else if (entry.kind === 'lesson') score += 14;
  else if (entry.kind === 'challenge') score += 8;
  return score;
}

function KindIcon({ kind }: { kind: SearchEntry['kind'] }) {
  switch (kind) {
    case 'course':
      return <Layers size={15} />;
    case 'lesson':
      return <BookOpen size={15} />;
    case 'challenge':
      return <Code2 size={15} />;
    case 'drill':
      return <HelpCircle size={15} />;
  }
}

function kindLabel(kind: SearchEntry['kind']): string {
  switch (kind) {
    case 'course':
      return 'Track';
    case 'lesson':
      return 'Lesson';
    case 'challenge':
      return 'Problem';
    case 'drill':
      return 'Interview';
  }
}

export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<KindFilter>('all');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setFilter('all');
      setActiveIdx(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const scoped =
      filter === 'all' ? searchIndex : searchIndex.filter((item) => item.kind === filter);
    if (!q) {
      return scoped.slice(0, 12);
    }
    return scoped
      .map((item) => ({ item, score: scoreEntry(item, q) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 18)
      .map((x) => x.item);
  }, [query, filter]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, filter]);

  const handleSelect = (entry: SearchEntry) => {
    const dest = entry.itemId
      ? `/course/${entry.courseSlug}/${entry.tab}/${entry.itemId}`
      : `/course/${entry.courseSlug}/${entry.tab}`;
    onClose();
    navigate(dest);
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((prev) => (results.length > 0 ? (prev + 1) % results.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((prev) =>
          results.length > 0 ? (prev - 1 + results.length) % results.length : 0,
        );
      } else if (e.key === 'Enter' && results[activeIdx]) {
        e.preventDefault();
        handleSelect(results[activeIdx]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4"
      style={{ backgroundColor: 'var(--bg-backdrop)', backdropFilter: 'blur(3px)' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        data-testid="command-palette"
        className="wb-modal w-full max-w-2xl overflow-hidden flex flex-col max-h-[75vh]"
      >
        <div
          className="wb-search-field flex items-center gap-3 px-4 py-3 border-b"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <Search size={17} style={{ color: 'var(--text-muted)' }} className="shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a track, lesson, coding problem, or interview question..."
            aria-label="Search cookbook"
            className="wb-bare-input w-full bg-transparent text-sm"
            style={{ color: 'var(--text-primary)' }}
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="wb-btn-ghost p-1.5 cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        <div
          className="flex items-center gap-1 px-4 py-2 border-b overflow-x-auto no-scrollbar"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-canvas)',
          }}
        >
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setFilter(tab.key)}
                className="px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors whitespace-nowrap shrink-0"
                style={{
                  backgroundColor: active ? 'var(--accent-primary-tint)' : 'transparent',
                  color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="overflow-y-auto p-2 flex-1">
          {results.length === 0 ? (
            <div className="py-10 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
              No matching tracks, lessons, or problems found.
            </div>
          ) : (
            <ul className="space-y-0.5 m-0 p-0 list-none">
              {results.map((entry, idx) => {
                const active = idx === activeIdx;
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={() => handleSelect(entry)}
                      className="w-full text-left px-3 py-2.5 rounded-lg flex items-center justify-between gap-3 cursor-pointer transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--accent-primary-tint)' : 'transparent',
                      }}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="shrink-0"
                          style={{
                            color: active ? 'var(--accent-primary)' : 'var(--text-muted)',
                          }}
                        >
                          <KindIcon kind={entry.kind} />
                        </span>
                        <div className="min-w-0">
                          <div
                            className="text-sm font-medium truncate"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {stripInlineMarkdown(entry.title)}
                          </div>
                          <div
                            className="text-xs truncate"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {entry.courseTitle} — {entry.subtitle}
                          </div>
                        </div>
                      </div>
                      <span
                        className="text-xs px-2 py-0.5 rounded-md shrink-0 font-medium"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        {kindLabel(entry.kind)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div
          className="px-4 py-2 border-t flex items-center justify-between text-xs"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--bg-canvas)',
            color: 'var(--text-muted)',
          }}
        >
          <span>Use Arrow keys to navigate, Enter to open</span>
          <span>Esc to close</span>
        </div>
      </div>
    </div>
  );
}
