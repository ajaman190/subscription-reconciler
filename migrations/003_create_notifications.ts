import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('notifications', (table) => {
    table.increments('id').primary();
    table.string('user_id', 255).notNullable();
    table.string('type', 50).notNullable().defaultTo('PREMIUM_EXPIRES_SOON');
    table.timestamp('scheduled_for', { useTz: true }).notNullable();
    table.timestamp('sent_at', { useTz: true }).nullable();
    table.timestamp('for_expires_at', { useTz: true }).notNullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    table.unique(['user_id', 'type', 'for_expires_at'], {
      indexName: 'uq_notifications_user_type_expires',
    });
  });

  // Partial index: sender worker find pending notifications that are due
  await knex.raw(`
    CREATE INDEX idx_notifications_pending
    ON notifications (scheduled_for)
    WHERE sent_at IS NULL
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('notifications');
}
