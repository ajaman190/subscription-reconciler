CREATE TABLE IF NOT EXISTS "entitlements" (
  "user_id" text PRIMARY KEY NOT NULL,
  "active" boolean NOT NULL DEFAULT false,
  "source" text NOT NULL DEFAULT 'NONE',
  "expires_at" timestamp with time zone,
  "last_changed_at" timestamp with time zone NOT NULL DEFAULT now(),
  "reason" text,
  "last_event_time_ms" bigint NOT NULL DEFAULT 0,
  "carrier_last_polled_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "store_events" (
  "event_id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "type" text NOT NULL,
  "event_time_ms" bigint NOT NULL,
  "product_id" text,
  "processed_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "notifications" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "type" text NOT NULL DEFAULT 'PREMIUM_EXPIRES_SOON',
  "scheduled_for" timestamp with time zone NOT NULL,
  "sent_at" timestamp with time zone,
  "for_expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "uq_notifications_user_type_expires" UNIQUE("user_id","type","for_expires_at")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "audit_log" (
  "id" serial PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "event_id" text,
  "source" text NOT NULL,
  "previous_state" jsonb,
  "next_state" jsonb NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_entitlements_carrier_poll"
  ON "entitlements" ("source","carrier_last_polled_at")
  WHERE source = 'CARRIER';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_entitlements_expiring"
  ON "entitlements" ("expires_at")
  WHERE active = true AND expires_at IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_store_events_user_id" ON "store_events" ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_notifications_pending"
  ON "notifications" ("scheduled_for")
  WHERE sent_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_audit_log_user_timeline" ON "audit_log" ("user_id","created_at");
