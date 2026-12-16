import type { ChallengeComparison, TableData } from '../content/schemas';

export interface GradeResult {
  passed: boolean;
  message: string;
}

type CellValue = string | number | boolean | null;

function normalizeScalar(val: unknown): CellValue {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    return Number.isNaN(val) ? null : val;
  }
  if (typeof val === 'bigint') {
    return Number(val);
  }
  if (typeof val === 'boolean' || typeof val === 'string') {
    return val;
  }
  return JSON.stringify(val);
}

function valuesEqual(a: unknown, b: unknown, floatTolerance: number): boolean {
  const na = normalizeScalar(a);
  const nb = normalizeScalar(b);
  if (na === null || nb === null) return na === nb;
  if (typeof na === 'number' && typeof nb === 'number') {
    return Math.abs(na - nb) <= floatTolerance;
  }
  return na === nb;
}

function rowSortKey(row: CellValue[]): string {
  return JSON.stringify(
    row.map((cell) => {
      if (cell === null) return { t: '0', v: null };
      if (typeof cell === 'number') return { t: '1', v: Number(cell.toFixed(6)) };
      return { t: '2', v: String(cell) };
    }),
  );
}

function normalizeRows(rows: CellValue[][], orderMatters: boolean): CellValue[][] {
  const normalized = rows.map((row) => row.map((cell) => normalizeScalar(cell)));
  if (!orderMatters) {
    normalized.sort((a, b) => rowSortKey(a).localeCompare(rowSortKey(b)));
  }
  return normalized;
}

function formatCell(val: CellValue): string {
  return val === null ? 'NULL' : String(val);
}

export function gradeTableOutput(
  actual: TableData,
  expected: TableData,
  comparison: ChallengeComparison,
): GradeResult {
  const normCol = (c: string) => (comparison.caseSensitiveColumns ? c : c.toLowerCase());
  const actualCols = actual.columns.map(normCol);
  const expectedCols = expected.columns.map(normCol);

  if (
    actualCols.length !== expectedCols.length ||
    actualCols.some((c, idx) => c !== expectedCols[idx])
  ) {
    return {
      passed: false,
      message: `Column mismatch: expected [${expected.columns.join(', ')}], got [${actual.columns.join(', ')}].`,
    };
  }

  const actualRows = normalizeRows(actual.rows, comparison.orderMatters);
  const expectedRows = normalizeRows(expected.rows, comparison.orderMatters);

  if (actualRows.length !== expectedRows.length) {
    return {
      passed: false,
      message: `Row count mismatch: expected ${expectedRows.length} rows, got ${actualRows.length} rows.`,
    };
  }

  for (let r = 0; r < expectedRows.length; r += 1) {
    const expRow = expectedRows[r] ?? [];
    const actRow = actualRows[r] ?? [];
    for (let c = 0; c < expRow.length; c += 1) {
      if (!valuesEqual(actRow[c], expRow[c], comparison.floatTolerance)) {
        return {
          passed: false,
          message: `Row ${r + 1}, column "${expected.columns[c] ?? c}": expected ${formatCell(expRow[c] ?? null)}, got ${formatCell(actRow[c] ?? null)}.`,
        };
      }
    }
  }

  return { passed: true, message: `Matched ${expectedRows.length} rows.` };
}

function deepEqual(a: unknown, b: unknown, floatTolerance: number): boolean {
  const na = a === undefined ? null : a;
  const nb = b === undefined ? null : b;
  if (na === null || nb === null) return na === nb;
  if (typeof na === 'number' && typeof nb === 'number') {
    if (Number.isNaN(na) && Number.isNaN(nb)) return true;
    return Math.abs(na - nb) <= floatTolerance;
  }
  if (Array.isArray(na) && Array.isArray(nb)) {
    if (na.length !== nb.length) return false;
    return na.every((item, idx) => deepEqual(item, nb[idx], floatTolerance));
  }
  if (typeof na === 'object' && typeof nb === 'object') {
    const recA = na as Record<string, unknown>;
    const recB = nb as Record<string, unknown>;
    const keysA = Object.keys(recA).sort();
    const keysB = Object.keys(recB).sort();
    if (keysA.length !== keysB.length || keysA.some((k, idx) => k !== keysB[idx])) {
      return false;
    }
    return keysA.every((k) => deepEqual(recA[k], recB[k], floatTolerance));
  }
  return na === nb;
}

export function gradeScalarOutput(
  actual: unknown,
  expected: unknown,
  floatTolerance = 1e-6,
): GradeResult {
  if (deepEqual(actual, expected, floatTolerance)) {
    return { passed: true, message: 'Output matches expected value.' };
  }
  return {
    passed: false,
    message: `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}.`,
  };
}
