import { neon } from '@neondatabase/serverless';

let tableReady;

export async function database() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured.');
  const sql = neon(process.env.DATABASE_URL);
  tableReady ??= sql`
    CREATE TABLE IF NOT EXISTS investtrack_portfolio (
      id smallint PRIMARY KEY CHECK (id = 1),
      payload jsonb NOT NULL,
      revision bigint NOT NULL CHECK (revision > 0),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.catch((error) => {
    tableReady = null;
    throw error;
  });
  await tableReady;
  return sql;
}
