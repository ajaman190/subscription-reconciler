import knex, { Knex } from 'knex';
import pg from 'pg';

// Parse PostgreSQL BIGINT (OID 20) as JavaScript number instead of string
pg.types.setTypeParser(20, (val: string) => parseInt(val, 10));

let db: Knex;

export function getDb(): Knex {
  if (!db) {
    db = knex({
      client: 'pg',
      connection: process.env.DATABASE_URL || 'postgres://reconciler:reconciler@localhost:5432/reconciler',
    });
  }
  return db;
}

export function setDb(instance: Knex): void {
  db = instance;
}

export async function destroyDb(): Promise<void> {
  if (db) {
    await db.destroy();
  }
}
