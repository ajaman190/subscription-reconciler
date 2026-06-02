import knex, { Knex } from 'knex';
import { FastifyInstance } from 'fastify';
import { setDb } from '../src/db';
import { buildApp } from '../src/app';

let testDb: Knex;
let app: FastifyInstance;

export function getTestDb(): Knex {
  return testDb;
}

export function getTestApp(): FastifyInstance {
  return app;
}

export async function setupTestEnvironment(): Promise<void> {
  const adminDb = knex({
    client: 'pg',
    connection: 'postgres://reconciler:reconciler@localhost:5432/postgres',
  });

  try {
    const result = await adminDb.raw(
      "SELECT 1 FROM pg_database WHERE datname = 'reconciler_test'",
    );
    if (result.rows.length === 0) {
      await adminDb.raw('CREATE DATABASE reconciler_test');
    }
  } finally {
    await adminDb.destroy();
  }

  testDb = knex({
    client: 'pg',
    connection:
      'postgres://reconciler:reconciler@localhost:5432/reconciler_test',
  });

  setDb(testDb);

  await testDb.migrate.latest({ directory: './migrations' });

  app = buildApp({ logger: false });
  await app.ready();
}

export async function cleanDb(): Promise<void> {
  await testDb.raw(
    'TRUNCATE entitlements, store_events, notifications, audit_log RESTART IDENTITY CASCADE',
  );
}

export async function teardownTestEnvironment(): Promise<void> {
  await app.close();
  await testDb.destroy();
}

export async function createEntitlement(
  overrides: Record<string, unknown> = {},
): Promise<void> {
  const now = new Date();
  const defaults = {
    user_id: 'u_test',
    active: false,
    source: 'NONE',
    last_changed_at: now,
    last_event_time_ms: 0,
    created_at: now,
    updated_at: now,
  };
  await testDb('entitlements').insert({ ...defaults, ...overrides });
}
