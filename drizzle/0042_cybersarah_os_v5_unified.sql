-- CyberSarah OS v5 (Etappe 1) — Unified Backend, additiv.
-- Die 8 konsolidierten Datenmodelle: missions, agents, agent_events,
-- decisions, influencers, approvals, revenue_metrics, knowledge_items.
-- Historische Tabellen bleiben unveraendert; nur neue Tabellen/Indizes,
-- idempotent (IF NOT EXISTS). Seed: 7 Governor-Agenten.
CREATE TABLE IF NOT EXISTS "missions" (
	"id" serial PRIMARY KEY NOT NULL,
	"goal" text NOT NULL,
	"status" varchar(24) DEFAULT 'draft' NOT NULL,
	"phase" varchar(24) DEFAULT 'governor' NOT NULL,
	"owner_agent" varchar(48) DEFAULT 'governor' NOT NULL,
	"confidence" numeric(5, 4) DEFAULT '0' NOT NULL,
	"progress_pct" integer DEFAULT 0 NOT NULL,
	"metadata" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "agents" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" varchar(48) NOT NULL,
	"name" varchar(120) NOT NULL,
	"role" text DEFAULT '' NOT NULL,
	"status" varchar(24) DEFAULT 'idle' NOT NULL,
	"confidence" numeric(5, 4) DEFAULT '0' NOT NULL,
	"metadata" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "agent_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"agent_id" integer,
	"agent_key" varchar(48) NOT NULL,
	"mission_id" integer,
	"event_type" varchar(48) NOT NULL,
	"confidence" numeric(5, 4),
	"actor_open_id" varchar(64),
	"payload" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "decisions" (
	"id" serial PRIMARY KEY NOT NULL,
	"mission_id" integer,
	"agent_key" varchar(48) DEFAULT 'governor' NOT NULL,
	"title" varchar(220) NOT NULL,
	"rationale" text DEFAULT '' NOT NULL,
	"confidence" numeric(5, 4) DEFAULT '0' NOT NULL,
"roi_cents" integer,
	"status" varchar(24) DEFAULT 'proposed' NOT NULL,
	"metadata" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "influencers" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" varchar(120) NOT NULL,
	"platform" varchar(40) DEFAULT '' NOT NULL,
	"status" varchar(24) DEFAULT 'draft' NOT NULL,
	"health" varchar(24) DEFAULT 'unknown' NOT NULL,
	"metadata" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "approvals" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" varchar(48) NOT NULL,
	"status" varchar(24) DEFAULT 'pending' NOT NULL,
	"requested_by" varchar(64) DEFAULT '' NOT NULL,
	"decided_by" varchar(64),
	"payload" jsonb DEFAULT '{}' NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "revenue_metrics" (
	"id" serial PRIMARY KEY NOT NULL,
	"metric_key" varchar(120) NOT NULL,
	"value_cents" integer,
	"value" numeric(18, 4),
	"period" varchar(24) DEFAULT 'day' NOT NULL,
	"metadata" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "knowledge_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"kind" varchar(48) NOT NULL,
	"title" varchar(220) NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"tags" jsonb DEFAULT '[]' NOT NULL,
	"confidence" numeric(5, 4) DEFAULT '0' NOT NULL,
	"metadata" jsonb DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agents_key_unique" ON "agents" USING btree ("key");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "influencers_name_unique" ON "influencers" USING btree ("name");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "revenue_metrics_key_unique" ON "revenue_metrics" USING btree ("metric_key");
--> statement-breakpoint
INSERT INTO "agents" ("key","name","role","status","confidence") VALUES
  ('governor','Governor','Koordiniert Missionen und delegiert an Strategy, Content, Revenue, Analytics, Evolution und Risk.','idle','0'),
  ('strategy','Strategy','Wandelt Ziele in ausfuehrbare Strategien und Prioritaeten um.','idle','0'),
  ('content','Content','Erzeugt Inhalte und Entwuerfe; keine Veroeffentlichung ohne Human Approval.','idle','0'),
  ('revenue','Revenue','Verfolgt Umsatz, Funnel und Monetarisierung; keine Trading-Ausfuehrung.','idle','0'),
  ('analytics','Analytics','Misst Ergebnisse, Confidence-Werte und Learnings.','idle','0'),
  ('evolution','Evolution','Schlaegt Verbesserungen und Experimente auf Basis der Analytics vor.','idle','0'),
  ('risk','Risk','Prueft Budgets, Freigaben und Sicherheits-Guardrails (Kill-Switch in Etappe 4).','idle','0')
ON CONFLICT ("key") DO NOTHING;

--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "missions_status_idx" ON "missions" USING btree ("status","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "missions_owner_idx" ON "missions" USING btree ("owner_agent");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agents_status_idx" ON "agents" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_events_agent_idx" ON "agent_events" USING btree ("agent_key","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_events_mission_idx" ON "agent_events" USING btree ("mission_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_events_type_idx" ON "agent_events" USING btree ("event_type","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "decisions_status_idx" ON "decisions" USING btree ("status","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "decisions_mission_idx" ON "decisions" USING btree ("mission_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "influencers_status_idx" ON "influencers" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approvals_status_idx" ON "approvals" USING btree ("status","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "approvals_kind_idx" ON "approvals" USING btree ("kind");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "revenue_metrics_period_idx" ON "revenue_metrics" USING btree ("period","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_items_kind_idx" ON "knowledge_items" USING btree ("kind","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "knowledge_items_title_idx" ON "knowledge_items" USING btree ("title");
