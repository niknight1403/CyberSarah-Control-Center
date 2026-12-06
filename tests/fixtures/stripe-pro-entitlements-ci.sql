CREATE TABLE "users" (
  "id" integer PRIMARY KEY,
  "stripeCustomerId" varchar(255) UNIQUE,
  "updatedAt" timestamp NOT NULL DEFAULT now()
);

INSERT INTO "users" ("id") VALUES (1);

CREATE TABLE "billingSubscriptions" (
  "id" serial PRIMARY KEY,
  "userId" integer NOT NULL,
  "stripeCustomerId" varchar(255) NOT NULL,
  "stripeSubscriptionId" varchar(255) NOT NULL UNIQUE,
  "stripePriceId" varchar(255),
  "status" varchar(64) NOT NULL,
  "cancelAtPeriodEnd" boolean NOT NULL DEFAULT false,
  "pausedBehavior" text,
  "currentPeriodEnd" timestamp,
  "createdAt" timestamp NOT NULL DEFAULT now(),
  "updatedAt" timestamp NOT NULL DEFAULT now()
);

CREATE TABLE "stripe_webhook_events" (
  "event_id" text PRIMARY KEY NOT NULL,
  "type" text NOT NULL,
  "aggregate_key" text,
  "status" text NOT NULL,
  "event_created_at" timestamp with time zone,
  "received_at" timestamp with time zone NOT NULL DEFAULT now(),
  "processed_at" timestamp with time zone,
  "attempts" integer NOT NULL DEFAULT 1,
  "last_error" text
);
