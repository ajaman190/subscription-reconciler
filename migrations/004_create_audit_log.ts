import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('audit_log', (table) => {
    table.increments('id').primary();
    table.string('user_id', 255).notNullable();
    table.string('event_id', 255).nullable();
    table.string('source', 50).notNullable();
    table.jsonb('previous_state').nullable();
    table.jsonb('next_state').notNullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });

  await knex.raw(`
    CREATE INDEX idx_audit_log_user_timeline
    ON audit_log (user_id, created_at)
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('audit_log');
}
