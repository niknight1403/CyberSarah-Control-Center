ALTER TABLE sprint_daily_items ADD COLUMN IF NOT EXISTS reply_digest text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sprint_private_replies (
 event_key text PRIMARY KEY, post_id text NOT NULL REFERENCES sprint_daily_items(post_id),
 recipient_key text NOT NULL, reply_digest text NOT NULL,
 status text NOT NULL CHECK(status IN ('reserved','sent','unconfirmed')),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(post_id,recipient_key)
);
