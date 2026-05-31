import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('entitlements', (table) => {
    table.string('user_id', 255).primary();
    table.boolean('active').notNullable().defaultTo(false);
    table.string('source', 50).notNullable().defaultTo('NONE');
    table.timestamp('expires_at', { useTz: true }).nullable();
    table.timestamp('last_changed_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.string('reason', 50).nullable();
    table.bigInteger('last_event_time_ms').defaultTo(0);
    table.timestamp('carrier_last_polled_at', { useTz: true }).nullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  // Partial index: carrier polling find CARRIER users due for polling
  await knex.raw(`
    CREATE INDEX idx_entitlements_carrier_poll
    ON entitlements (source, carrier_last_polled_at)
    WHERE source = 'CARRIER'
  `);

  // Partial index: notification scheduling find active entitlements approaching expiration
  await knex.raw(`
    CREATE INDEX idx_entitlements_expiring
    ON entitlements (expires_at)
    WHERE active = true AND expires_at IS NOT NULL
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('entitlements');
}
