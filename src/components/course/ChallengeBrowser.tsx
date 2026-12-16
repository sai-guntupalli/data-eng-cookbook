import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  List,
  RotateCcw,
  Search,
  Shuffle,
  X,
} from 'lucide-react';
import type { Challenge } from '../../content/schemas';
import { difficultyRank, formatDifficultyLabel } from './difficulty';

interface ChallengeBrowserProps {
  challenges: Challenge[];
  activeChallengeId: string;
  solvedIds: Set<string>;
  onSelect: (challengeId: string) => void;
}

type SortKey = 'status' | 'index' | 'title' | 'category' | 'style' | 'difficulty';
type SortDir = 'asc' | 'desc';

export function ChallengeBrowser({
  challenges,
  activeChallengeId,
  solvedIds,
  onSelect,
}: ChallengeBrowserProps) {
  const [query, setQuery] = useState('');
  const [difficulty, setDifficulty] = useState<'All' | 'Easy' | 'Medium' | 'Hard'>('All');
  const [style, setStyle] = useState<'All' | 'leetcode' | 'scenario'>('All');
  const [category, setCategory] = useState<string>('All');
  const [status, setStatus] = useState<'All' | 'Unsolved' | 'Solved'>('All');
  const [sortKey, setSortKey] = useState<SortKey>('index');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen]);

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const ch of challenges) {
      map.set(ch.pattern, (map.get(ch.pattern) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [challenges]);

  const numberById = useMemo(() => {
    const map = new Map<string, number>();
    challenges.forEach((ch, idx) => map.set(ch.id, idx + 1));
    return map;
  }, [challenges]);

  const handleSelectCategory = (nextCat: string) => {
    setCategory(nextCat);
    if (nextCat !== 'All') {
      // Automatically order category problems Easy -> Medium -> Hard
      setSortKey('difficulty');
      setSortDir('asc');
    } else if (sortKey === 'difficulty') {
      setSortKey('index');
      setSortDir('asc');
    }
  };

  const handleSortHeader = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const hasActiveFilters =
    query.trim() !== '' ||
    difficulty !== 'All' ||
    style !== 'All' ||
    category !== 'All' ||
    status !== 'All';

  const resetFilters = () => {
    setQuery('');
    setDifficulty('All');
    setStyle('All');
    setCategory('All');
    setStatus('All');
    setSortKey('index');
    setSortDir('asc');
  };

  const filteredAndSorted = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = challenges.filter((ch) => {
      if (difficulty !== 'All' && ch.difficulty !== difficulty) return false;
      if (style !== 'All' && ch.style !== style) return false;
      if (category !== 'All' && ch.pattern !== category) return false;
      const isSolved = solvedIds.has(ch.id);
      if (status === 'Solved' && !isSolved) return false;
      if (status === 'Unsolved' && isSolved) return false;
      if (q && !ch.title.toLowerCase().includes(q) && !ch.pattern.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });

    const mult = sortDir === 'asc' ? 1 : -1;
    return list.slice().sort((a, b) => {
      const idxA = numberById.get(a.id) ?? 0;
      const idxB = numberById.get(b.id) ?? 0;
      let cmp = 0;
      switch (sortKey) {
        case 'index':
          cmp = idxA - idxB;
          break;
        case 'status':
          cmp = Number(solvedIds.has(a.id)) - Number(solvedIds.has(b.id));
          break;
        case 'title':
          cmp = a.title.localeCompare(b.title);
          break;
        case 'category':
          cmp = a.pattern.localeCompare(b.pattern);
          if (cmp === 0) {
            // Inside each category, order Easy -> Hard automatically
            cmp = difficultyRank(a.difficulty) - difficultyRank(b.difficulty);
          }
          break;
        case 'style':
          cmp = a.style.localeCompare(b.style);
          break;
        case 'difficulty':
          cmp = difficultyRank(a.difficulty) - difficultyRank(b.difficulty);
          break;
      }
      if (cmp !== 0) return cmp * mult;
      return idxA - idxB;
    });
  }, [challenges, difficulty, style, category, status, query, solvedIds, sortKey, sortDir, numberById]);

  // When a category is active, step Prev/Next/Next Unsolved through that category's sorted (Easy -> Hard) list
  const navigationPool = useMemo(() => {
    if (category === 'All') return challenges;
    return challenges
      .filter((ch) => ch.pattern === category)
      .slice()
      .sort((a, b) => {
        const d = difficultyRank(a.difficulty) - difficultyRank(b.difficulty);
        if (d !== 0) return d;
        return (numberById.get(a.id) ?? 0) - (numberById.get(b.id) ?? 0);
      });
  }, [challenges, category, numberById]);

  const navIdx = navigationPool.findIndex((c) => c.id === activeChallengeId);
  const prevChallenge = navIdx > 0 ? navigationPool[navIdx - 1] : undefined;
  const nextChallenge =
    navIdx >= 0 && navIdx < navigationPool.length - 1
      ? navigationPool[navIdx + 1]
      : navIdx === -1
        ? navigationPool[0]
        : undefined;
  const nextUnsolved = navigationPool.find(
    (ch) => !solvedIds.has(ch.id) && ch.id !== activeChallengeId,
  );
  const activeChallenge = challenges.find((c) => c.id === activeChallengeId) ?? challenges[0];
  const activeNumber = activeChallenge ? (numberById.get(activeChallenge.id) ?? 1) : 1;

  const handlePickRandomUnsolved = () => {
    const pool = filteredAndSorted.filter(
      (ch) => !solvedIds.has(ch.id) && ch.id !== activeChallengeId,
    );
    const fallbackPool = filteredAndSorted.filter((ch) => !solvedIds.has(ch.id));
    const candidates =
      pool.length > 0 ? pool : fallbackPool.length > 0 ? fallbackPool : filteredAndSorted;
    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    if (picked) {
      onSelect(picked.id);
      setModalOpen(false);
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown size={12} className="opacity-45" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp size={12} style={{ color: 'var(--accent-primary)' }} />
    ) : (
      <ArrowDown size={12} style={{ color: 'var(--accent-primary)' }} />
    );
  };

  const getAriaSort = (key: SortKey): 'ascending' | 'descending' | 'none' => {
    if (sortKey !== key) return 'none';
    return sortDir === 'asc' ? 'ascending' : 'descending';
  };

  return (
    <>
      {/* Slim Single-Line Challenge Switcher Bar */}
      <div className="g-surface rounded-2xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            aria-label="Open problem list"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold border cursor-pointer transition"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            <List size={14} style={{ color: 'var(--accent-primary)' }} />
            <span>Browse Problems ({challenges.length})</span>
          </button>

          <span
            className="px-2.5 py-1 rounded-full text-xs font-mono font-semibold"
            style={{
              backgroundColor: 'var(--accent-success-tint)',
              color: 'var(--accent-success)',
            }}
          >
            {solvedIds.size} / {challenges.length} solved
          </span>

          {category !== 'All' && (
            <button
              type="button"
              onClick={() => handleSelectCategory('All')}
              title="Clear category focus"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer border"
              style={{
                backgroundColor: 'var(--accent-primary-tint)',
                borderColor: 'var(--accent-primary)',
                color: 'var(--accent-primary)',
              }}
            >
              <span>
                {category} ({navigationPool.length})
              </span>
              <X size={11} />
            </button>
          )}

          {activeChallenge && (
            <span
              className="text-xs font-medium truncate max-w-[340px]"
              style={{ color: 'var(--text-secondary)' }}
              title={`#${activeNumber} · ${activeChallenge.title}`}
            >
              #{activeNumber} · {activeChallenge.title}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={!prevChallenge}
            onClick={() => prevChallenge && onSelect(prevChallenge.id)}
            aria-label="Previous challenge"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer disabled:opacity-40"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <ChevronLeft size={13} />
            <span className="hidden sm:inline">Prev</span>
          </button>

          <button
            type="button"
            disabled={!nextChallenge}
            onClick={() => nextChallenge && onSelect(nextChallenge.id)}
            aria-label="Next challenge"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border cursor-pointer disabled:opacity-40"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            <span className="hidden sm:inline">Next</span>
            <ChevronRight size={13} />
          </button>

          {nextUnsolved && (
            <button
              type="button"
              onClick={() => onSelect(nextUnsolved.id)}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-primary-tint)',
                color: 'var(--accent-primary)',
              }}
            >
              <span>Next Unsolved</span>
              <ArrowRight size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Fullscreen Centered Problem Picker Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 p-3 sm:p-6 lg:p-8 flex items-center justify-center backdrop-blur-xs"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.55)' }}
          onClick={() => setModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Problem list"
            data-testid="problem-list-modal"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-6xl h-[88vh] g-elevated rounded-2xl border flex flex-col overflow-hidden"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
            }}
          >
            {/* Modal Header */}
            <div
              className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex flex-wrap items-center gap-3">
                <List size={18} style={{ color: 'var(--accent-primary)' }} />
                <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                  Problem Bank ({filteredAndSorted.length} of {challenges.length})
                </h2>
                <span
                  className="px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold"
                  style={{
                    backgroundColor: 'var(--accent-success-tint)',
                    color: 'var(--accent-success)',
                  }}
                >
                  {solvedIds.size} / {challenges.length} solved
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePickRandomUnsolved}
                  disabled={filteredAndSorted.length === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium cursor-pointer g-pill-shadow disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--accent-primary)',
                    color: '#ffffff',
                  }}
                >
                  <Shuffle size={13} />
                  <span>Random Unsolved</span>
                </button>

                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  aria-label="Close problem list"
                  className="p-2 rounded-full border cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Category Pills + Search & Filters */}
            <div
              className="px-6 py-4 border-b space-y-3"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              {/* 1-Click Flat Category Chips */}
              <div
                className="flex flex-wrap items-center gap-1.5"
                role="group"
                aria-label="Select category"
              >
                <button
                  type="button"
                  onClick={() => handleSelectCategory('All')}
                  className="px-3 py-1 rounded-full text-xs font-medium border cursor-pointer transition"
                  style={{
                    backgroundColor:
                      category === 'All' ? 'var(--accent-primary-tint)' : 'var(--bg-card)',
                    borderColor:
                      category === 'All' ? 'var(--accent-primary)' : 'var(--border-subtle)',
                    color: category === 'All' ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  }}
                >
                  All Categories ({challenges.length})
                </button>
                {categoryCounts.map(([cat, count]) => {
                  const active = category === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => handleSelectCategory(cat)}
                      className="px-3 py-1 rounded-full text-xs font-medium border cursor-pointer transition"
                      style={{
                        backgroundColor: active
                          ? 'var(--accent-primary-tint)'
                          : 'var(--bg-card)',
                        borderColor: active
                          ? 'var(--accent-primary)'
                          : 'var(--border-subtle)',
                        color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      {cat} ({count})
                    </button>
                  );
                })}
              </div>

              {/* Search + Level Pills + Status Pills + Style Select */}
              <div className="flex flex-wrap items-center gap-2.5">
                <div
                  className="flex-1 min-w-[220px] flex items-center gap-2 px-3.5 py-1.5 rounded-full border text-xs"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <Search size={14} style={{ color: 'var(--text-muted)' }} />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search problem title or category..."
                    aria-label="Filter challenges"
                    autoFocus
                    className="w-full bg-transparent text-xs sm:text-sm focus:outline-none"
                    style={{ color: 'var(--text-primary)' }}
                  />
                </div>

                <div
                  className="flex flex-wrap items-center gap-1"
                  role="group"
                  aria-label="Filter by difficulty"
                >
                  {(
                    [
                      { value: 'All', label: 'All Levels' },
                      { value: 'Easy', label: 'Easy' },
                      { value: 'Medium', label: 'Medium' },
                      { value: 'Hard', label: 'Hard' },
                    ] as const
                  ).map((opt) => {
                    const active = difficulty === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setDifficulty(opt.value)}
                        className="px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer transition"
                        style={{
                          backgroundColor: active
                            ? 'var(--accent-primary-tint)'
                            : 'var(--bg-card)',
                          borderColor: active
                            ? 'var(--accent-primary)'
                            : 'var(--border-subtle)',
                          color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                <div
                  className="flex items-center gap-1"
                  role="group"
                  aria-label="Filter by solved status"
                >
                  {(['All', 'Unsolved', 'Solved'] as const).map((st) => {
                    const active = status === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setStatus(st)}
                        className="px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer transition"
                        style={{
                          backgroundColor: active
                            ? 'var(--accent-primary-tint)'
                            : 'var(--bg-card)',
                          borderColor: active
                            ? 'var(--accent-primary)'
                            : 'var(--border-subtle)',
                          color: active ? 'var(--accent-primary)' : 'var(--text-secondary)',
                        }}
                      >
                        {st}
                      </button>
                    );
                  })}
                </div>

                <select
                  aria-label="Filter by category"
                  value={category}
                  onChange={(e) => handleSelectCategory(e.target.value)}
                  className="px-3 py-1.5 rounded-full border text-xs cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <option value="All">Category: All</option>
                  {categoryCounts.map(([cat, count]) => (
                    <option key={cat} value={cat}>
                      {cat} ({count})
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by style"
                  value={style}
                  onChange={(e) => setStyle(e.target.value as typeof style)}
                  className="px-3 py-1.5 rounded-full border text-xs cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <option value="All">Style: All</option>
                  <option value="leetcode">Interview Coding</option>
                  <option value="scenario">DE Scenario</option>
                </select>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium cursor-pointer border"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--accent-primary)',
                    }}
                  >
                    <RotateCcw size={12} />
                    <span>Reset</span>
                  </button>
                )}
              </div>
            </div>

            {/* Spacious Sortable Full-Width Problem Table */}
            <div className="flex-1 overflow-y-auto">
              <table className="w-full border-collapse text-xs sm:text-sm">
                <thead className="sticky top-0 z-10">
                  <tr
                    className="border-b text-left text-xs uppercase tracking-wide"
                    style={{
                      backgroundColor: 'var(--bg-subtle)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    <th className="px-5 py-3 font-semibold w-16" aria-sort={getAriaSort('status')}>
                      <button
                        type="button"
                        onClick={() => handleSortHeader('status')}
                        className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide cursor-pointer hover:opacity-80"
                      >
                        <span>Status</span>
                        {renderSortIcon('status')}
                      </button>
                    </th>
                    <th className="px-3 py-3 font-semibold w-14" aria-sort={getAriaSort('index')}>
                      <button
                        type="button"
                        onClick={() => handleSortHeader('index')}
                        className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide cursor-pointer hover:opacity-80"
                      >
                        <span>#</span>
                        {renderSortIcon('index')}
                      </button>
                    </th>
                    <th className="px-4 py-3 font-semibold" aria-sort={getAriaSort('title')}>
                      <button
                        type="button"
                        onClick={() => handleSortHeader('title')}
                        className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide cursor-pointer hover:opacity-80"
                      >
                        <span>Problem</span>
                        {renderSortIcon('title')}
                      </button>
                    </th>
                    <th
                      className="px-4 py-3 font-semibold hidden md:table-cell"
                      aria-sort={getAriaSort('category')}
                    >
                      <button
                        type="button"
                        onClick={() => handleSortHeader('category')}
                        className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide cursor-pointer hover:opacity-80"
                      >
                        <span>Category</span>
                        {renderSortIcon('category')}
                      </button>
                    </th>
                    <th
                      className="px-4 py-3 font-semibold hidden sm:table-cell"
                      aria-sort={getAriaSort('style')}
                    >
                      <button
                        type="button"
                        onClick={() => handleSortHeader('style')}
                        className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide cursor-pointer hover:opacity-80"
                      >
                        <span>Style</span>
                        {renderSortIcon('style')}
                      </button>
                    </th>
                    <th className="px-4 py-3 font-semibold" aria-sort={getAriaSort('difficulty')}>
                      <button
                        type="button"
                        onClick={() => handleSortHeader('difficulty')}
                        className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide cursor-pointer hover:opacity-80"
                      >
                        <span>Level</span>
                        {renderSortIcon('difficulty')}
                      </button>
                    </th>
                    <th className="px-5 py-3 font-semibold text-right w-24">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAndSorted.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-6 py-12 text-center text-xs"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        No challenges match your current filters.
                      </td>
                    </tr>
                  ) : (
                    filteredAndSorted.map((ch) => {
                      const active = ch.id === activeChallengeId;
                      const solved = solvedIds.has(ch.id);
                      const num = numberById.get(ch.id) ?? 1;
                      return (
                        <tr
                          key={ch.id}
                          onClick={() => {
                            onSelect(ch.id);
                            setModalOpen(false);
                          }}
                          className="border-b last:border-b-0 cursor-pointer transition hover:opacity-90"
                          style={{
                            backgroundColor: active
                              ? 'var(--accent-primary-tint)'
                              : 'var(--bg-card)',
                            borderColor: 'var(--border-subtle)',
                          }}
                        >
                          <td className="px-5 py-3.5">
                            {solved ? (
                              <CheckCircle2
                                size={16}
                                style={{ color: 'var(--accent-success)' }}
                              />
                            ) : (
                              <Circle size={16} style={{ color: 'var(--text-muted)' }} />
                            )}
                          </td>
                          <td
                            className="px-3 py-3.5 font-mono text-xs"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {num}
                          </td>
                          <td className="px-4 py-3.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelect(ch.id);
                                setModalOpen(false);
                              }}
                              className="text-left font-semibold cursor-pointer hover:underline"
                              style={{
                                color: active
                                  ? 'var(--accent-primary)'
                                  : 'var(--text-primary)',
                              }}
                            >
                              {ch.title}
                            </button>
                          </td>
                          <td className="px-4 py-3.5 hidden md:table-cell">
                            <span
                              className="px-2.5 py-0.5 rounded-full text-xs"
                              style={{
                                backgroundColor: 'var(--bg-subtle)',
                                color: 'var(--text-secondary)',
                              }}
                            >
                              {ch.pattern}
                            </span>
                          </td>
                          <td
                            className="px-4 py-3.5 hidden sm:table-cell text-xs"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {ch.style === 'leetcode' ? 'Interview Coding' : 'DE Scenario'}
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <span
                              className="px-2.5 py-0.5 rounded-full text-xs font-semibold"
                              style={{
                                backgroundColor:
                                  ch.difficulty === 'Easy'
                                    ? 'var(--accent-success-tint)'
                                    : ch.difficulty === 'Hard'
                                      ? 'var(--accent-error-tint)'
                                      : 'var(--accent-warning-tint)',
                                color:
                                  ch.difficulty === 'Easy'
                                    ? 'var(--accent-success)'
                                    : ch.difficulty === 'Hard'
                                      ? 'var(--accent-error)'
                                      : 'var(--accent-warning)',
                              }}
                            >
                              {formatDifficultyLabel(ch.difficulty)}
                            </span>
                          </td>
                          <td className="px-5 py-3.5 text-right whitespace-nowrap">
                            <span
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium"
                              style={{
                                backgroundColor: 'var(--accent-primary-tint)',
                                color: 'var(--accent-primary)',
                              }}
                            >
                              <span>{active ? 'Current' : 'Open'}</span>
                              <ArrowRight size={12} />
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
