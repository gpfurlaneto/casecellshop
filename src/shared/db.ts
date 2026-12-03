import pg from 'pg';

export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString, max: 10 });
}

/** Maior valor de uma coluna INTEGER do Postgres: acima disso o banco recusaria o valor. */
export const PG_INT_MAX = 2_147_483_647;
