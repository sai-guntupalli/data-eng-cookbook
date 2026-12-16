import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Circle,
  RotateCcw,
  Search,
  Shuffle,
} from 'lucide-react';
import { challengeIndex, courseManifest } from '../content/loader';
import { difficultyRank, formatDifficultyLabel } from '../components/course/difficulty';
import { useAppContext } from '../context/AppContext';

type GlobalSortKey = 'status' | 'index' | 'title' | 'track' | 'category' | 'style' | 'difficulty';
type SortDir = 'asc' | 'desc';

export function ProblemBankPage() {
  const { progress } = useAppContext();
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [courseSlug, setCourseSlug] = useState('All');
  const [difficulty, setDifficulty] = useState<'All' | 'Easy' | 'Medium' | 'Hard'>('All');
  const [style, setStyle] = useState<'All' | 'leetcode' | 'scenario'>('All');
  const [category, setCategory] = useState('All');
  const [status, setStatus] = useState<'All' | 'Unsolved' | 'Solved'>('All');
  const [sortKey, setSortKey] = useState<GlobalSortKey>('index');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  const solvedLookup = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const [slug, ids] of Object.entries(progress.solvedChallenges)) {
      map.set(slug, new Set(ids));
    }
    return map;
  }, [progress.solvedChallenges]);

  const isSolved = (slug: string, id: string) => Boolean(solvedLookup.get(slug)?.has(id));

  const solvedTotal = useMemo(
    () => challengeIndex.filter((ch) => isSolved(ch.courseSlug, ch.id)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [solvedLookup],
  );

  const categoryCounts = useMemo(() => {
    const scope =
      courseSlug === 'All'
        ? challengeIndex
        : challengeIndex.filter((ch) => ch.courseSlug === courseSlug);
    const map = new Map<string, number>();
    for (const ch of scope) {
      map.set(ch.pattern, (map.get(ch.pattern) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [courseSlug]);

  const tracksWithLabs = useMemo(
    () => courseManifest.filter((c) => c.challengeCount > 0),
    [],
  );

  const handleSelectCategory = (nextCat: string) => {
    setCategory(nextCat);
    if (nextCat !== 'All') {
      // Automatically order selected category Easy -> Medium -> Hard
      setSortKey('difficulty');
      setSortDir('asc');
    } else if (sortKey === 'difficulty') {
      setSortKey('index');
      setSortDir('asc');
    }
  };

  const handleSortHeader = (key: GlobalSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const filteredAndSorted = useMemo(() => {
    const q = query.trim().toLowerCase();
    const indexed = challengeIndex
      .map((ch, globalIdx) => ({ ch, globalIdx: globalIdx + 1 }))
      .filter(({ ch }) => {
        if (courseSlug !== 'All' && ch.courseSlug !== courseSlug) return false;
        if (difficulty !== 'All' && ch.difficulty !== difficulty) return false;
        if (style !== 'All' && ch.style !== style) return false;
        if (category !== 'All' && ch.pattern !== category) return false;
        const solved = isSolved(ch.courseSlug, ch.id);
        if (status === 'Solved' && !solved) return false;
        if (status === 'Unsolved' && solved) return false;
        if (
          q &&
          !ch.title.toLowerCase().includes(q) &&
          !ch.pattern.toLowerCase().includes(q) &&
          !ch.courseShortTitle.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      });

    const mult = sortDir === 'asc' ? 1 : -1;
    return indexed.slice().sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'index':
          cmp = a.globalIdx - b.globalIdx;
          break;
        case 'status':
          cmp =
            Number(isSolved(a.ch.courseSlug, a.ch.id)) -
            Number(isSolved(b.ch.courseSlug, b.ch.id));
          break;
        case 'title':
          cmp = a.ch.title.localeCompare(b.ch.title);
          break;
        case 'track':
          cmp = a.ch.courseOrder - b.ch.courseOrder;
          if (cmp === 0) cmp = a.ch.indexInCourse - b.ch.indexInCourse;
          break;
        case 'category':
          cmp = a.ch.pattern.localeCompare(b.ch.pattern);
          if (cmp === 0) {
            // Inside each category, order Easy -> Hard automatically
            cmp = difficultyRank(a.ch.difficulty) - difficultyRank(b.ch.difficulty);
          }
          break;
        case 'style':
          cmp = a.ch.style.localeCompare(b.ch.style);
          break;
        case 'difficulty':
          cmp = difficultyRank(a.ch.difficulty) - difficultyRank(b.ch.difficulty);
          break;
      }
      if (cmp !== 0) return cmp * mult;
      return a.globalIdx - b.globalIdx;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, courseSlug, difficulty, style, category, status, solvedLookup, sortKey, sortDir]);

  const hasFilters =
    query.trim() !== '' ||
    courseSlug !== 'All' ||
    difficulty !== 'All' ||
    style !== 'All' ||
    category !== 'All' ||
    status !== 'All';

  const resetFilters = () => {
    setQuery('');
    setCourseSlug('All');
    setDifficulty('All');
    setStyle('All');
    setCategory('All');
    setStatus('All');
    setSortKey('index');
    setSortDir('asc');
  };

  const handlePickRandom = () => {
    const pool = filteredAndSorted.filter(({ ch }) => !isSolved(ch.courseSlug, ch.id));
    const candidates = pool.length > 0 ? pool : filteredAndSorted;
    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    if (picked) {
      navigate(`/course/${picked.ch.courseSlug}/lab/${picked.ch.id}`);
    }
  };

  const renderSortIcon = (key: GlobalSortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown size={12} className="opacity-45" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp size={12} style={{ color: 'var(--accent-primary)' }} />
    ) : (
      <ArrowDown size={12} style={{ color: 'var(--accent-primary)' }} />
    );
  };

  const getAriaSort = (key: GlobalSortKey): 'ascending' | 'descending' | 'none' => {
    if (sortKey !== key) return 'none';
    return sortDir === 'asc' ? 'ascending' : 'descending';
  };

  return (
    <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Header Summary Card */}
      <div className="g-surface rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Link
                to="/"
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full no-underline font-medium"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <ArrowLeft size={13} />
                <span>All Tracks</span>
              </Link>
              <span
                className="px-2.5 py-0.5 rounded-full font-mono font-semibold"
                style={{
                  backgroundColor: 'var(--accent-success-tint)',
                  color: 'var(--accent-success)',
                }}
              >
                {solvedTotal} / {challengeIndex.length} solved
              </span>
            </div>
            <h1 className="text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
              All Coding Problems ({challengeIndex.length})
            </h1>
            <p className="text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>
              Pick a track and category to work through problems from Easy to Hard.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePickRandom}
              disabled={filteredAndSorted.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-medium cursor-pointer g-pill-shadow disabled:opacity-50"
              style={{
                backgroundColor: 'var(--accent-primary)',
                color: '#ffffff',
              }}
            >
              <Shuffle size={13} />
              <span>Random Unsolved</span>
            </button>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs">
          <div
            className="flex items-center gap-2 px-3 py-2 rounded-full border"
            style={{
              backgroundColor: 'var(--bg-code)',
              borderColor: 'var(--border-subtle)',
            }}
          >
            <Search size={13} style={{ color: 'var(--text-muted)' }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search problem, category, or track..."
              aria-label="Search all problems"
              className="w-full bg-transparent text-xs focus:outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>

          <select
            aria-label="Filter by track"
            value={courseSlug}
            onChange={(e) => {
              setCourseSlug(e.target.value);
              handleSelectCategory('All');
            }}
            className="px-3 py-2 rounded-full border text-xs cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-code)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <option value="All">Track: All ({challengeIndex.length})</option>
            {tracksWithLabs.map((t) => (
              <option key={t.slug} value={t.slug}>
                {String(t.order).padStart(2, '0')}. {t.shortTitle} ({t.challengeCount})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter all by category"
            value={category}
            onChange={(e) => handleSelectCategory(e.target.value)}
            className="px-3 py-2 rounded-full border text-xs cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-code)',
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
            aria-label="Filter all by difficulty"
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}
            className="px-3 py-2 rounded-full border text-xs cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-code)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <option value="All">Level: All</option>
            <option value="Easy">Easy</option>
            <option value="Medium">Medium</option>
            <option value="Hard">Hard</option>
          </select>

          <select
            aria-label="Filter all by style"
            value={style}
            onChange={(e) => setStyle(e.target.value as typeof style)}
            className="px-3 py-2 rounded-full border text-xs cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-code)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <option value="All">Style: All</option>
            <option value="leetcode">Interview Coding</option>
            <option value="scenario">DE Scenario</option>
          </select>

          <select
            aria-label="Filter all by status"
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
            className="px-3 py-2 rounded-full border text-xs cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-code)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            <option value="All">Status: All</option>
            <option value="Unsolved">Unsolved</option>
            <option value="Solved">Solved</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span style={{ color: 'var(--text-muted)' }}>
            Showing {filteredAndSorted.length} of {challengeIndex.length} problems
          </span>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full font-medium cursor-pointer border"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <RotateCcw size={12} />
              <span>Reset filters</span>
            </button>
          )}
        </div>
      </div>

      {/* Global Sortable Problem Directory Table */}
      <div className="g-elevated rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table
            data-testid="global-problem-table"
            className="w-full border-collapse text-xs sm:text-sm"
          >
            <thead>
              <tr
                className="border-b text-left text-xs uppercase tracking-wide"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                }}
              >
                <th className="px-4 py-3 font-semibold w-16" aria-sort={getAriaSort('status')}>
                  <button
                    type="button"
                    onClick={() => handleSortHeader('status')}
                    className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide cursor-pointer hover:opacity-80"
                  >
                    <span>Status</span>
                    {renderSortIcon('status')}
                  </button>
                </th>
                <th className="px-4 py-3 font-semibold w-14" aria-sort={getAriaSort('index')}>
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
                <th className="px-4 py-3 font-semibold" aria-sort={getAriaSort('track')}>
                  <button
                    type="button"
                    onClick={() => handleSortHeader('track')}
                    className="inline-flex items-center gap-1 font-semibold uppercase tracking-wide cursor-pointer hover:opacity-80"
                  >
                    <span>Track</span>
                    {renderSortIcon('track')}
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
                  className="px-4 py-3 font-semibold hidden lg:table-cell"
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
                <th className="px-4 py-3 font-semibold text-right w-24">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
              {filteredAndSorted.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-10 text-center text-xs"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    No problems match your filters.
                  </td>
                </tr>
              ) : (
                filteredAndSorted.map(({ ch, globalIdx }) => {
                  const solved = isSolved(ch.courseSlug, ch.id);
                  const dest = `/course/${ch.courseSlug}/lab/${ch.id}`;
                  return (
                    <tr
                      key={`${ch.courseSlug}:${ch.id}`}
                      className="border-b last:border-b-0 transition hover:opacity-90"
                      style={{
                        backgroundColor: 'var(--bg-card)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <td className="px-4 py-3">
                        {solved ? (
                          <CheckCircle2
                            size={16}
                            aria-label="Solved"
                            style={{ color: 'var(--accent-success)' }}
                          />
                        ) : (
                          <Circle
                            size={16}
                            aria-label="Unsolved"
                            style={{ color: 'var(--text-muted)' }}
                          />
                        )}
                      </td>
                      <td
                        className="px-4 py-3 font-mono text-xs"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {globalIdx}
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          to={dest}
                          className="font-semibold no-underline hover:underline"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {ch.title}
                        </Link>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium"
                          style={{
                            backgroundColor: 'var(--bg-subtle)',
                            color: 'var(--text-secondary)',
                          }}
                        >
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: ch.accentColor }}
                          />
                          <span>{ch.courseShortTitle}</span>
                        </span>
                      </td>
                      <td
                        className="px-4 py-3 hidden md:table-cell text-xs"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {ch.pattern}
                      </td>
                      <td
                        className="px-4 py-3 hidden lg:table-cell text-xs"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {ch.style === 'leetcode' ? 'Interview Coding' : 'DE Scenario'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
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
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <Link
                          to={dest}
                          className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium no-underline"
                          style={{
                            backgroundColor: 'var(--accent-primary-tint)',
                            color: 'var(--accent-primary)',
                          }}
                        >
                          <span>Solve</span>
                          <ArrowRight size={12} />
                        </Link>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </main>
  );
}
