import { describe, expect, it } from 'vitest';
import { translateSnowflakeSql } from '../../src/engines/sql/snowflakeDialect';

describe('Snowflake dialect normalizer', () => {
  it('translates colon JSON paths with ::STRING and ::INT casts', () => {
    const input = `SELECT o.order_id, o.payload:customer.name::STRING AS cname, o.payload:qty::INT AS qty FROM raw_orders o;`;
    const out = translateSnowflakeSql(input);
    expect(out).toContain(`CAST(json_extract_string(o.payload, '$.customer.name') AS VARCHAR)`);
    expect(out).toContain(`CAST(json_extract(o.payload, '$.qty') AS BIGINT)`);
  });

  it('translates LATERAL FLATTEN with OUTER => TRUE and OUTER => FALSE', () => {
    const outerSql = `SELECT o.order_id, f.value:sku::STRING AS sku FROM raw_orders o, LATERAL FLATTEN(INPUT => o.payload:items, OUTER => TRUE) f;`;
    const outerOut = translateSnowflakeSql(outerSql);
    expect(outerOut).toContain('LEFT JOIN LATERAL');
    expect(outerOut).toContain('UNNEST');
    expect(outerOut).toContain('AS value) f ON TRUE');
    expect(outerOut).toContain(`CAST(json_extract_string(f.value, '$.sku') AS VARCHAR)`);

    const innerSql = `SELECT o.order_id, f.value::STRING AS tag FROM events o, LATERAL FLATTEN(INPUT => o.tags) f;`;
    const innerOut = translateSnowflakeSql(innerSql);
    expect(innerOut).toContain('CROSS JOIN LATERAL');
  });

  it('translates NVL, IFF, MD5_HEX, REGEXP_SUBSTR, and LISTAGG', () => {
    const input = `SELECT NVL(a, 0), IFF(x > 1, 'yes', 'no'), MD5_HEX(id), REGEXP_SUBSTR(uid, '([0-9]+)', 1), LISTAGG(name, ',') FROM tbl;`;
    const out = translateSnowflakeSql(input);
    expect(out).toContain('COALESCE(a, 0)');
    expect(out).toContain(`IF(x > 1, 'yes', 'no')`);
    expect(out).toContain('MD5(id)');
    expect(out).toContain(`REGEXP_EXTRACT(uid, '([0-9]+)', 1)`);
    expect(out).toContain(`STRING_AGG(name, ',')`);
  });

  it('translates LISTAGG(...) WITHIN GROUP (ORDER BY ...) including nested casts', () => {
    const input = `SELECT LISTAGG(DISTINCT f.value::STRING, ',') WITHIN GROUP (ORDER BY f.value::STRING) AS tags FROM t;`;
    const out = translateSnowflakeSql(input);
    expect(out).toContain(
      `STRING_AGG(DISTINCT CAST(json_extract_string(f.value, '$') AS VARCHAR), ',' ORDER BY CAST(json_extract_string(f.value, '$') AS VARCHAR))`,
    );
  });

  it('preserves string literals containing colons untouched', () => {
    const input = `SELECT 'http://example.com:8080/a:b::INT' AS url, NVL(val, 'a:b::STRING') FROM t;`;
    const out = translateSnowflakeSql(input);
    expect(out).toContain(`'http://example.com:8080/a:b::INT'`);
    expect(out).toContain(`'a:b::STRING'`);
  });
});
