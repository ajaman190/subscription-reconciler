import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { PgTransaction } from 'drizzle-orm/pg-core';
import type { ExtractTablesWithRelations } from 'drizzle-orm';
import type { NodePgQueryResultHKT } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { config } from '../config';
import * as schema from './schema';

type Schema = typeof schema;

export type Db = NodePgDatabase<Schema>;
export type Tx = PgTransaction<NodePgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;
export type DbOrTx = Db | Tx;

let _db: Db | null = null;
let _pool: Pool | null = null;

export function getDb(): Db {
  if (!_db) {
    _pool = new Pool({ connectionString: config.databaseUrl });
    _db = drizzle(_pool, { schema });
  }
  return _db;
}

export function setDb(instance: Db): void {
  _db = instance;
}

export async function destroyDb(): Promise<void> {
  if (_pool) {
    await _pool.end();
    _pool = null;
    _db = null;
  }
}
