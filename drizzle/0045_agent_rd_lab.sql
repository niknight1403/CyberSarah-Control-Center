CREATE TABLE rd_research_hypotheses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CONSTRAINT rd_hypothesis_kind CHECK (kind IN ('catalog','revenue_model','niche','tool','feature','plugin')),
  slug varchar(120) NOT NULL,
  title varchar(180) NOT NULL,
  summary text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  score_demand integer CONSTRAINT rd_demand_range CHECK (score_demand BETWEEN 0 AND 100),
  score_margin integer CONSTRAINT rd_margin_range CHECK (score_margin BETWEEN 0 AND 100),
  score_feasibility integer CONSTRAINT rd_feasibility_range CHECK (score_feasibility BETWEEN 0 AND 100),
  score_risk integer CONSTRAINT rd_risk_range CHECK (score_risk BETWEEN 0 AND 100),
  composite_score integer CONSTRAINT rd_score_range CHECK (composite_score BETWEEN 0 AND 100),
  stage text NOT NULL DEFAULT 'DISCOVERED' CONSTRAINT rd_hypothesis_stage CHECK (stage IN ('DISCOVERED','SCORED','SANDBOXED','PENDING_APPROVAL','PROMOTED','REJECTED','ARCHIVED')),
  source_execution_id integer REFERENCES agent_executions(id) ON DELETE RESTRICT,
  approval_id integer UNIQUE REFERENCES approvals(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rd_hypothesis_approval_link CHECK (stage NOT IN ('PENDING_APPROVAL','PROMOTED','REJECTED') OR approval_id IS NOT NULL),
  CONSTRAINT rd_hypothesis_kind_slug UNIQUE (kind, slug)
);
--> statement-breakpoint
CREATE INDEX rd_hypothesis_stage_score ON rd_research_hypotheses (stage, composite_score DESC);
--> statement-breakpoint
CREATE TABLE rd_catalog_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hypothesis_id uuid NOT NULL REFERENCES rd_research_hypotheses(id) ON DELETE RESTRICT,
  sku varchar(100) NOT NULL UNIQUE,
  name varchar(180) NOT NULL,
  billing_model text NOT NULL CONSTRAINT rd_catalog_billing CHECK (billing_model IN ('one_time','subscription','pay_per_outcome','rev_share')),
  price_cents integer CONSTRAINT rd_price_nonnegative CHECK (price_cents >= 0),
  target_margin_bps integer CONSTRAINT rd_catalog_margin CHECK (target_margin_bps BETWEEN 0 AND 10000),
  offer_copy jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE rd_plugin_manifests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hypothesis_id uuid NOT NULL REFERENCES rd_research_hypotheses(id) ON DELETE RESTRICT,
  plugin_key varchar(100) NOT NULL,
  version varchar(32) NOT NULL,
  runtime text NOT NULL CONSTRAINT rd_plugin_runtime CHECK (runtime IN ('webhook_connector','prompt_recipe','crm_adapter','pricing_rule')),
  manifest jsonb NOT NULL,
  checksum_sha256 varchar(64) NOT NULL CONSTRAINT rd_manifest_digest CHECK (checksum_sha256 ~ '^[0-9a-f]{64}$'),
  sandbox_status text NOT NULL DEFAULT 'UNTESTED' CONSTRAINT rd_plugin_sandbox CHECK (sandbox_status IN ('UNTESTED','PASS','WARN','FAIL')),
  approval_id integer UNIQUE REFERENCES approvals(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rd_plugin_key_version UNIQUE (plugin_key, version)
);
