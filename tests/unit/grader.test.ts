import { describe, expect, it } from 'vitest';
import { gradeScalarOutput, gradeTableOutput } from '../../src/engines/grader';

describe('deterministic grading engine', () => {
  it('ignores row order when orderMatters is false and column case when caseSensitiveColumns is false', () => {
    const actual = {
      columns: ['DEPT', 'Name', 'Salary'],
      rows: [
        ['Eng', 'Liam', 180000],
        ['Data', 'Zoe', 175000],
      ],
    };
    const expected = {
      columns: ['dept', 'name', 'salary'],
      rows: [
        ['Data', 'Zoe', 175000],
        ['Eng', 'Liam', 180000],
      ],
    };
    const res = gradeTableOutput(actual, expected, {
      orderMatters: false,
      caseSensitiveColumns: false,
      floatTolerance: 1e-6,
    });
    expect(res.passed).toBe(true);
  });

  it('fails when orderMatters is true and row order differs', () => {
    const actual = {
      columns: ['id'],
      rows: [[2], [1]],
    };
    const expected = {
      columns: ['id'],
      rows: [[1], [2]],
    };
    const res = gradeTableOutput(actual, expected, {
      orderMatters: true,
      caseSensitiveColumns: false,
      floatTolerance: 1e-6,
    });
    expect(res.passed).toBe(false);
    expect(res.message).toContain('Row 1');
  });

  it('compares floats within floatTolerance and normalizes NULL/None/NaN', () => {
    const actual = {
      columns: ['metric', 'note'],
      rows: [
        [0.3333333, null],
        [Number.NaN, undefined as unknown as null],
      ],
    };
    const expected = {
      columns: ['metric', 'note'],
      rows: [
        [0.3333334, null],
        [null, null],
      ],
    };
    const res = gradeTableOutput(actual, expected, {
      orderMatters: true,
      caseSensitiveColumns: false,
      floatTolerance: 1e-6,
    });
    expect(res.passed).toBe(true);
  });

  it('grades scalar/list/dict Python outputs with float tolerance', () => {
    const ok = gradeScalarOutput(
      { p95: 12.3400001, items: ['a', 'b'] },
      { p95: 12.34, items: ['a', 'b'] },
      1e-5,
    );
    expect(ok.passed).toBe(true);

    const bad = gradeScalarOutput([1, 2], [1, 3], 1e-6);
    expect(bad.passed).toBe(false);
    expect(bad.diff).toEqual({
      kind: 'scalar',
      actual: [1, 2],
      expected: [1, 3],
    });
  });

  it('returns structured row and cell diff on table mismatch, missing, and extra rows', () => {
    const res = gradeTableOutput(
      {
        columns: ['id', 'val'],
        rows: [
          [1, 10],
          [2, 99],
        ],
      },
      {
        columns: ['id', 'val'],
        rows: [
          [1, 10],
          [2, 20],
          [3, 30],
        ],
      },
      { orderMatters: true, caseSensitiveColumns: false, floatTolerance: 1e-6 },
    );
    expect(res.passed).toBe(false);
    expect(res.diff?.kind).toBe('table');
    if (res.diff?.kind === 'table') {
      expect(res.diff.rows.map((r) => r.status)).toEqual(['match', 'mismatch', 'missing']);
      expect(res.diff.rows[1]?.mismatchedCols).toEqual([1]);
    }
  });
});
