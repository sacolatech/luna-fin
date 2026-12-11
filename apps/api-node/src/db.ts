import pg from 'pg';

// BIGINT e COUNT vêm como número (ids cabem com folga em Number); NUMERIC fica texto, sem perda;
// DATE fica "AAAA-MM-DD", sem passar por fuso horário.
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1082, (v) => v);

export type Db = Pick<pg.PoolClient, 'query'>;

let pool: pg.Pool | undefined;

function getPool(): pg.Pool {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL não configurada');
    }
    pool = new pg.Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 10_000,
    });
    pool.on('error', () => undefined);
  }
  return pool;
}

export const db: Db = {
  query: ((...args: Parameters<pg.Pool['query']>) =>
    (getPool().query as (...a: unknown[]) => unknown)(...args)) as pg.PoolClient['query'],
};

export async function rows<T = Record<string, any>>(
  client: Db,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await client.query(sql, params);
  return result.rows as T[];
}

export async function one<T = Record<string, any>>(
  client: Db,
  sql: string,
  params: unknown[] = [],
): Promise<T | undefined> {
  const result = await client.query(sql, params);
  return result.rows[0] as T | undefined;
}

/** Executa fn numa transação; desfaz tudo se lançar erro. */
export async function tx<T>(fn: (client: Db) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function pgCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined;
}

export function pgConstraint(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'constraint' in error
    ? String((error as { constraint: unknown }).constraint)
    : undefined;
}
