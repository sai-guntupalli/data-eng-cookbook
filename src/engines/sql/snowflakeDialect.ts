const TYPE_MAP: Record<string, { duckdbType: string; extractString: boolean }> = {
  STRING: { duckdbType: 'VARCHAR', extractString: true },
  VARCHAR: { duckdbType: 'VARCHAR', extractString: true },
  TEXT: { duckdbType: 'VARCHAR', extractString: true },
  INT: { duckdbType: 'BIGINT', extractString: false },
  INTEGER: { duckdbType: 'BIGINT', extractString: false },
  BIGINT: { duckdbType: 'BIGINT', extractString: false },
  NUMBER: { duckdbType: 'DOUBLE', extractString: false },
  FLOAT: { duckdbType: 'DOUBLE', extractString: false },
  DOUBLE: { duckdbType: 'DOUBLE', extractString: false },
  BOOLEAN: { duckdbType: 'BOOLEAN', extractString: false },
  BOOL: { duckdbType: 'BOOLEAN', extractString: false },
  DATE: { duckdbType: 'DATE', extractString: true },
  TIMESTAMP: { duckdbType: 'TIMESTAMP', extractString: true },
  TIMESTAMP_NTZ: { duckdbType: 'TIMESTAMP', extractString: true },
};

function mapSnowflakeType(rawType: string): { duckdbType: string; extractString: boolean } {
  const upper = rawType.toUpperCase();
  return TYPE_MAP[upper] ?? { duckdbType: upper, extractString: false };
}

function translateJsonPaths(segment: string): string {
  // Handle `expr:path.subpath::TYPE`
  let out = segment.replace(
    /([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*):([A-Za-z_][\w.[\]0-9]*)::([A-Za-z_][\w]*)/g,
    (_m, base: string, path: string, rawType: string) => {
      const mapped = mapSnowflakeType(rawType);
      const fn = mapped.extractString ? 'json_extract_string' : 'json_extract';
      return `CAST(${fn}(${base}, '$.${path}') AS ${mapped.duckdbType})`;
    },
  );

  // Handle `expr::TYPE` (e.g., `f.value::STRING` without colon path)
  out = out.replace(
    /([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*)::([A-Za-z_][\w]*)/g,
    (_m, expr: string, rawType: string) => {
      const mapped = mapSnowflakeType(rawType);
      if (mapped.extractString) {
        return `CAST(json_extract_string(${expr}, '$') AS ${mapped.duckdbType})`;
      }
      return `CAST(${expr} AS ${mapped.duckdbType})`;
    },
  );

  // Handle bare `expr:path` (returns JSON)
  out = out.replace(
    /([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*):([A-Za-z_][\w.[\]0-9]*)/g,
    (_m, base: string, path: string) => `json_extract(${base}, '$.${path}')`,
  );

  return out;
}

function translateFlatten(segment: string): string {
  return segment.replace(
    /,\s*LATERAL\s+FLATTEN\s*\(\s*INPUT\s*=>\s*([^,)]+)(?:\s*,\s*OUTER\s*=>\s*(TRUE|FALSE))?\s*\)\s+([A-Za-z_][\w]*)/gi,
    (_m, inputExpr: string, outerFlag: string | undefined, alias: string) => {
      const isOuter = (outerFlag ?? 'FALSE').toUpperCase() === 'TRUE';
      const joinKw = isOuter ? 'LEFT JOIN LATERAL' : 'CROSS JOIN LATERAL';
      const trimmedInput = inputExpr.trim();
      const unnestExpr = `UNNEST(COALESCE(CAST(${trimmedInput} AS JSON[]), []::JSON[]))`;
      return isOuter
        ? ` ${joinKw} (SELECT ${unnestExpr} AS value) ${alias} ON TRUE`
        : ` ${joinKw} (SELECT ${unnestExpr} AS value) ${alias}`;
    },
  );
}

function findMatchingParen(input: string, openIdx: number): number {
  let depth = 0;
  let inQuote = false;
  for (let i = openIdx; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "'") {
      if (inQuote && input[i + 1] === "'") {
        i += 1;
        continue;
      }
      inQuote = !inQuote;
      continue;
    }
    if (inQuote) continue;
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function translateListaggWithinGroup(sql: string): string {
  const regex = /\bLISTAGG\s*\(/gi;
  let out = '';
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(sql)) !== null) {
    const start = match.index;
    const openIdx = start + match[0].length - 1;
    const closeIdx = findMatchingParen(sql, openIdx);
    if (closeIdx === -1) break;

    const inner = sql.slice(openIdx + 1, closeIdx);
    const after = sql.slice(closeIdx + 1);
    const wgMatch = /^\s+WITHIN\s+GROUP\s*\(/i.exec(after);
    if (wgMatch) {
      const wgOpen = closeIdx + 1 + wgMatch[0].length - 1;
      const wgClose = findMatchingParen(sql, wgOpen);
      if (wgClose !== -1) {
        const wgInner = sql.slice(wgOpen + 1, wgClose).trim();
        out += sql.slice(lastIdx, start) + `STRING_AGG(${inner} ${wgInner})`;
        lastIdx = wgClose + 1;
        regex.lastIndex = lastIdx;
        continue;
      }
    }

    out += sql.slice(lastIdx, start) + `STRING_AGG(${inner})`;
    lastIdx = closeIdx + 1;
    regex.lastIndex = lastIdx;
  }

  out += sql.slice(lastIdx);
  return out;
}

function translateFunctionAliases(segment: string): string {
  return segment
    .replace(/\bNVL\s*\(/gi, 'COALESCE(')
    .replace(/\bIFF\s*\(/gi, 'IF(')
    .replace(/\bMD5_HEX\s*\(/gi, 'MD5(')
    .replace(/\bREGEXP_SUBSTR\s*\(/gi, 'REGEXP_EXTRACT(');
}

/**
 * Deterministically normalizes common Snowflake SQL syntax into DuckDB SQL
 * while keeping single-quoted string literals untouched.
 */
export function translateSnowflakeSql(sql: string): string {
  const parts: string[] = [];
  let current = '';
  let inSingleQuote = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i] ?? '';
    if (ch === "'" && !inSingleQuote) {
      parts.push(translateSegment(current));
      current = "'";
      inSingleQuote = true;
      continue;
    }
    if (ch === "'" && inSingleQuote) {
      const next = sql[i + 1];
      if (next === "'") {
        current += "''";
        i += 1;
        continue;
      }
      current += "'";
      parts.push(current);
      current = '';
      inSingleQuote = false;
      continue;
    }
    current += ch;
  }

  if (current) {
    parts.push(inSingleQuote ? current : translateSegment(current));
  }

  const joined = parts.join('');
  return translateListaggWithinGroup(joined);
}

function translateSegment(segment: string): string {
  const withFlatten = translateFlatten(segment);
  const withPaths = translateJsonPaths(withFlatten);
  return translateFunctionAliases(withPaths);
}
