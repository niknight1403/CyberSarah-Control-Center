CREATE TABLE IF NOT EXISTS "creator_commercial_drafts" (
  "id" serial PRIMARY KEY NOT NULL,
  "owner_open_id" varchar(64) NOT NULL,
  "request_id" uuid NOT NULL,
  "input_hash" varchar(64) NOT NULL,
  "kind" varchar(32) NOT NULL,
  "status" varchar(24) NOT NULL CHECK ("status" IN ('DRAFT','SCORED','AWAITING_APPROVAL','APPROVED','EXPORTED','REJECTED','FAILED')),
  "payload" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "creator_commercial_drafts_request_idx" ON "creator_commercial_drafts" ("owner_open_id", "request_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "creator_commercial_drafts_owner_idx" ON "creator_commercial_drafts" ("owner_open_id", "id");
