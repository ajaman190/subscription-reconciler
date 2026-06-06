import {
  pgTable,
  text,
  boolean,
  timestamp,
  bigint,
  serial,
  jsonb,
  unique,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { EntitlementSource, StoreEventType } from '../types';

export type StateSnapshot = {
  active: boolean;
  source: string;
  reason: string | null;
  expiresAt: string | null;
};

export const entitlements = pgTable(
  'entitlements',
  {
    userId: text('user_id').primaryKey(),
    active: boolean('active').notNull().default(false),
    source: text('source').notNull().default('NONE').$type<EntitlementSource>(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    lastChangedAt: timestamp('last_changed_at', { withTimezone: true }).notNull().defaultNow(),
    reason: text('reason'),
    lastEventTimeMs: bigint('last_event_time_ms', { mode: 'number' }).notNull().default(0),
    carrierLastPolledAt: timestamp('carrier_last_polled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    carrierPollIdx: index('idx_entitlements_carrier_poll')
      .on(t.source, t.carrierLastPolledAt)
      .where(sql`${t.source} = 'CARRIER'`),
    expiringIdx: index('idx_entitlements_expiring')
      .on(t.expiresAt)
      .where(sql`${t.active} = true AND ${t.expiresAt} IS NOT NULL`),
  }),
);

export const storeEvents = pgTable(
  'store_events',
  {
    eventId: text('event_id').primaryKey(),
    userId: text('user_id').notNull(),
    type: text('type').notNull().$type<StoreEventType>(),
    eventTimeMs: bigint('event_time_ms', { mode: 'number' }).notNull(),
    productId: text('product_id'),
    processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userIdx: index('idx_store_events_user_id').on(t.userId),
  }),
);

export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    type: text('type').notNull().default('PREMIUM_EXPIRES_SOON'),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }).notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    forExpiresAt: timestamp('for_expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    uniqueNotification: unique('uq_notifications_user_type_expires').on(
      t.userId,
      t.type,
      t.forExpiresAt,
    ),
    pendingIdx: index('idx_notifications_pending')
      .on(t.scheduledFor)
      .where(sql`${t.sentAt} IS NULL`),
  }),
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    eventId: text('event_id'),
    source: text('source').notNull().$type<EntitlementSource>(),
    previousState: jsonb('previous_state').$type<StateSnapshot | null>(),
    nextState: jsonb('next_state').notNull().$type<StateSnapshot>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    timelineIdx: index('idx_audit_log_user_timeline').on(t.userId, t.createdAt),
  }),
);

// Single source of truth — derived directly from the schema
export type Entitlement = typeof entitlements.$inferSelect;
