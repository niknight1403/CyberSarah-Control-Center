-- Block 2 (Multi-Tenancy): Rollenverwaltung mit Audit-Spur. Jede Aenderung an
-- users.role wird mit Akteur, Ziel, alt/neu, Zeitpunkt und optionaler
-- Begruendung festgehalten. Keine Geheimnisse, keine Passwoerter.
CREATE TABLE IF NOT EXISTS "role_change_audit" (
	"id" serial PRIMARY KEY NOT NULL,
	"actorOpenId" varchar(64) NOT NULL,
	"targetUserId" integer NOT NULL,
	"targetOpenId" varchar(64) NOT NULL,
	"fromRole" "user_role" NOT NULL,
	"toRole" "user_role" NOT NULL,
	"reason" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "role_change_audit_target_idx" ON "role_change_audit" USING btree ("targetUserId");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "role_change_audit_created_idx" ON "role_change_audit" USING btree ("createdAt");
