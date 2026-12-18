CREATE TABLE IF NOT EXISTS growth_pilots (
  id serial PRIMARY KEY,
  request_key text NOT NULL UNIQUE,
  email text NOT NULL,
  company text NOT NULL,
  industry text NOT NULL,
  lead_source text NOT NULL,
  outreach_channel text NOT NULL,
  campaign text,
  status text NOT NULL DEFAULT 'inquiry' CHECK (status IN ('inquiry','qualified','proposal','invoiced','paid','in_delivery','accepted')),
  is_test boolean NOT NULL DEFAULT false,
  stripe_customer_id text,
  stripe_invoice_id text UNIQUE,
  invoice_started_at timestamptz,
  invoice_url text,
  invoice_pdf text,
  delivery_minutes integer CHECK (delivery_minutes >= 0),
  delivery_cost_cents integer CHECK (delivery_cost_cents >= 0),
  tool_cost_cents integer CHECK (tool_cost_cents >= 0),
  delivery_notes text,
  accepted_at timestamptz,
  acceptance_evidence text,
  renewal_status text NOT NULL DEFAULT 'pending' CHECK (renewal_status IN ('pending','interested','declined','converted')),
  converted_to_starter_at timestamptz,
  starter_order_id text UNIQUE,
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS service_sales_receipts (
  invoice_id text PRIMARY KEY,
  pilot_id integer REFERENCES growth_pilots(id),
  order_id text,
  subscription_id text,
  charge_id text,
  is_test boolean NOT NULL,
  gross_cents integer NOT NULL CHECK (gross_cents > 0),
  fee_cents integer CHECK (fee_cents >= 0),
  refunded_cents integer NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0),
  paid_at timestamptz NOT NULL,
  canceled_at timestamptz
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS service_sales_receipts_charge ON service_sales_receipts(charge_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sales_mail_outbox (
  key text PRIMARY KEY,
  recipient text NOT NULL,
  subject text NOT NULL,
  body text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  provider_id text UNIQUE,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sales_mail_events (
  event_id text PRIMARY KEY,
  provider_id text NOT NULL,
  kind text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sales_mail_events_provider ON sales_mail_events(provider_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS starter_service_costs (
  key text PRIMARY KEY,
  order_id text NOT NULL,
  month text NOT NULL,
  production_cents integer NOT NULL CHECK (production_cents >= 0),
  tool_cents integer NOT NULL CHECK (tool_cents >= 0),
  support_minutes integer NOT NULL CHECK (support_minutes >= 0)
);
