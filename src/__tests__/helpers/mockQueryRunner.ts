import { QueryRunner, QueryResult } from '../../infrastructure/db/adapter';

/**
 * Creates a mock QueryRunner that returns pre-programmed responses in order.
 * Each call to `query()` returns the next response in the array.
 * After all responses are consumed, subsequent calls return empty results.
 *
 * Usage:
 * ```ts
 * const db = createMockQueryRunner([
 *   { rows: [{ id: 1 }], rowCount: 1 },  // first query returns this
 *   { rows: [], rowCount: 0 },             // second query returns this
 * ]);
 * const repo = new SomeRepositorySQL(db);
 * ```
 */
export function createMockQueryRunner(
  responses: QueryResult[] = [],
): QueryRunner & { getCalls: () => Array<{ sql: string; params?: any[] }> } {
  let callIndex = 0;
  const calls: Array<{ sql: string; params?: any[] }> = [];

  return {
    query: jest.fn(async (sql: string, params?: any[]): Promise<QueryResult> => {
      calls.push({ sql, params });

      if (callIndex >= responses.length) {
        return { rows: [], rowCount: 0 };
      }

      return responses[callIndex++];
    }),
    getCalls: () => calls,
  };
}

/**
 * Creates a mock QueryRunner where query responses are matched by SQL pattern.
 * Useful when the order of queries is unpredictable or when you want to be
 * explicit about which query gets which response.
 *
 * Usage:
 * ```ts
 * const db = createPatternMockQueryRunner({
 *   'SELECT.*FROM "Field"': { rows: [{ id: 1, field_type_id: 1 }], rowCount: 1 },
 *   'SELECT.*FROM "Availability"': { rows: [], rowCount: 0 },
 * });
 * ```
 */
export function createPatternMockQueryRunner(
  patterns: Record<string, QueryResult>,
): QueryRunner & { getCalls: () => Array<{ sql: string; params?: any[] }> } {
  const calls: Array<{ sql: string; params?: any[] }> = [];

  return {
    query: jest.fn(async (sql: string, params?: any[]): Promise<QueryResult> => {
      calls.push({ sql, params });

      for (const [pattern, response] of Object.entries(patterns)) {
        if (new RegExp(pattern, 'i').test(sql)) {
          return response;
        }
      }

      return { rows: [], rowCount: 0 };
    }),
    getCalls: () => calls,
  };
}
