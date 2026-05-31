import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('store_events', (table) => {
    table.string('event_id', 255).primary();
    table.string('user_id', 255).notNullable();
    table.string('type', 50).notNullable();
    table.bigInteger('event_time_ms').notNullable();
    table.string('product_id', 255).nullable();
    table.timestamp('processed_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    table.index('user_id', 'idx_store_events_user_id');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('store_events');
}
