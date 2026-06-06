import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { sql } from 'drizzle-orm';
import { FastifyInstance } from 'fastify';
import { config } from '../src/config';
import { setDb, type Db } from '../src/db';
import { entitlements } from '../src/db/schema';
import { EntitlementSource } from '../src/types';
import * as schema from '../src/db/schema';
import { buildApp } from '../src/app';

// Re-export schema tables and operators so test files can query without extra imports
export { entitlements, storeEvents, notifications, auditLog } from '../src/db/schema';
export { eq, and, or, isNull, inArray, sql as rawSql } from 'drizzle-orm';

let testPool: Pool;
let testDb: Db;
let app: FastifyInstance;

export function getTestDb(): Db {
  return testDb;
}

export function getTestApp(): FastifyInstance {
  return app;
}

export async function setupTestEnvironment(): Promise<void> {
  if (!config.testDatabaseUrl) {
    throw new Error('TEST_DATABASE_URL must be set to run tests. See .env.example.');
  }

  const adminUrl = config.testDatabaseUrl.replace(/\/[^/]+$/, '/postgres');
  const adminPool = new Pool({ connectionString: adminUrl });

  try {
    const result = await adminPool.query(
      "SELECT 1 FROM pg_database WHERE datname = 'reconciler_test'",
    );
    if (result.rows.length === 0) {
      await adminPool.query('CREATE DATABASE reconciler_test');
    }
  } finally {
    await adminPool.end();
  }

  testPool = new Pool({ connectionString: config.testDatabaseUrl });
  testDb = drizzle(testPool, { schema });

  setDb(testDb);

  await migrate(testDb, { migrationsFolder: './drizzle' });

  app = buildApp({ logger: false });
  await app.ready();
}

export async function cleanDb(): Promise<void> {
  await testDb.execute(
    sql`TRUNCATE entitlements, store_events, notifications, audit_log RESTART IDENTITY CASCADE`,
  );
}

export async function teardownTestEnvironment(): Promise<void> {
  await app.close();
  await testPool.end();
}

// Accepts snake_case keys matching the original Knex insert style so no test call-sites change
export async function createEntitlement(
  overrides: Record<string, unknown> = {},
): Promise<void> {
  const now = new Date();
  await testDb.insert(entitlements).values({
    userId: (overrides.user_id ?? 'u_test') as string,
    active: (overrides.active ?? false) as boolean,
    source: (overrides.source ?? 'NONE') as EntitlementSource,
    expiresAt: (overrides.expires_at ?? null) as Date | null,
    lastChangedAt: (overrides.last_changed_at ?? now) as Date,
    reason: (overrides.reason ?? null) as string | null,
    lastEventTimeMs: (overrides.last_event_time_ms ?? 0) as number,
    carrierLastPolledAt: (overrides.carrier_last_polled_at ?? null) as Date | null,
    createdAt: (overrides.created_at ?? now) as Date,
    updatedAt: (overrides.updated_at ?? now) as Date,
  });
}
