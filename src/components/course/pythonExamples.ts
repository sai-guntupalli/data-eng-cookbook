import type { Challenge } from '../../content/schemas';

export interface PythonExampleInput {
  name: string;
  formatted: string;
  isMultiline: boolean;
}

export interface PythonExample {
  id: string;
  label: string;
  inputs: PythonExampleInput[];
  outputFormatted: string;
  outputMultiline: boolean;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts ordered Python function parameter names from starterCode for entryFn.
 */
export function extractPythonParamNames(starterCode: string, entryFn: string): string[] {
  const defPattern = new RegExp(`def\\s+${escapeRegExp(entryFn)}\\s*\\(`, 'm');
  const match = defPattern.exec(starterCode);
  if (!match) return [];

  let cursor = match.index + match[0].length;
  let parenDepth = 1;
  let quote: string | null = null;
  let rawParams = '';

  while (cursor < starterCode.length && parenDepth > 0) {
    const ch = starterCode[cursor]!;
    if (quote) {
      rawParams += ch;
      if (ch === '\\' && cursor + 1 < starterCode.length) {
        cursor += 1;
        rawParams += starterCode[cursor]!;
      } else if (ch === quote) {
        quote = null;
      }
      cursor += 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      rawParams += ch;
      cursor += 1;
      continue;
    }

    if (ch === '(') {
      parenDepth += 1;
      rawParams += ch;
    } else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth > 0) rawParams += ch;
    } else {
      rawParams += ch;
    }
    cursor += 1;
  }

  const trimmed = rawParams.trim();
  if (!trimmed) return [];

  const segments: string[] = [];
  let depth = 0;
  let cur = '';
  let strQuote: string | null = null;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (strQuote) {
      cur += ch;
      if (ch === '\\' && i + 1 < trimmed.length) {
        i += 1;
        cur += trimmed[i]!;
      } else if (ch === strQuote) {
        strQuote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      strQuote = ch;
      cur += ch;
    } else if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
      cur += ch;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1);
      cur += ch;
    } else if (ch === ',' && depth === 0) {
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) segments.push(cur.trim());

  return segments
    .map((seg) => seg.split(':')[0]?.split('=')[0]?.trim().replace(/^\*+/, '') ?? '')
    .filter((name) => name.length > 0 && name !== '/' && name !== '*');
}

function isPrimitive(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    typeof value === 'boolean' ||
    typeof value === 'number' ||
    typeof value === 'string'
  );
}

/**
 * Formats a JSON value as a clean, readable Python literal.
 */
export function formatPythonLiteral(value: unknown, indent = 0): string {
  if (value === null || value === undefined) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return JSON.stringify(value);

  const pad = ' '.repeat(indent);
  const childPad = ' '.repeat(indent + 2);

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const hasNested = value.some((item) => !isPrimitive(item));
    if (!hasNested) {
      const compact = `[${value.map((item) => formatPythonLiteral(item, 0)).join(', ')}]`;
      if (compact.length <= 56) return compact;
    }
    const items = value.map((item) => `${childPad}${formatPythonLiteral(item, indent + 2)}`);
    return `[\n${items.join(',\n')}\n${pad}]`;
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return '{}';
    const hasNested = entries.some(([, v]) => !isPrimitive(v));
    if (!hasNested) {
      const compact = `{${entries
        .map(([k, v]) => `${JSON.stringify(k)}: ${formatPythonLiteral(v, 0)}`)
        .join(', ')}}`;
      if (compact.length <= 56) return compact;
    }
    const lines = entries.map(
      ([k, v]) => `${childPad}${JSON.stringify(k)}: ${formatPythonLiteral(v, indent + 2)}`,
    );
    return `{\n${lines.join(',\n')}\n${pad}}`;
  }

  return String(value);
}

/**
 * Builds clean Python Example cards from starterCode parameter names and visible tests.
 */
export function buildPythonExamples(challenge: Challenge): PythonExample[] {
  if (challenge.runtime !== 'python' || !challenge.entryFn) return [];

  const paramNames = extractPythonParamNames(challenge.starterCode, challenge.entryFn);
  const visibleTests = challenge.tests.filter((t) => !t.isHidden);
  const selectedTests = visibleTests.length > 0 ? visibleTests : challenge.tests.slice(0, 1);

  const examples: PythonExample[] = [];
  for (const test of selectedTests) {
    if (!test.argsJson) continue;
    let parsedArgs: unknown;
    try {
      parsedArgs = JSON.parse(test.argsJson);
    } catch {
      continue;
    }
    if (!Array.isArray(parsedArgs)) continue;

    const inputs: PythonExampleInput[] = parsedArgs.map((arg, idx) => {
      const formatted = formatPythonLiteral(arg, 0);
      return {
        name: paramNames[idx] ?? `arg${idx + 1}`,
        formatted,
        isMultiline: formatted.includes('\n'),
      };
    });

    const outputFormatted = formatPythonLiteral(test.expected, 0);
    examples.push({
      id: test.id,
      label: test.name,
      inputs,
      outputFormatted,
      outputMultiline: outputFormatted.includes('\n'),
    });
  }

  return examples;
}
