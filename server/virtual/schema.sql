BEGIN;
CREATE SCHEMA vc;
REVOKE ALL ON SCHEMA vc FROM PUBLIC;
SET LOCAL search_path=vc,pg_catalog;
CREATE TABLE creator_personas(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text UNIQUE NOT NULL, display_name text NOT NULL,
 disclosure_mode text NOT NULL CHECK(disclosure_mode IN ('synthetic_character','verified_human_assisted')),
 is_active boolean NOT NULL DEFAULT false, compliance_notes text, outbound_enabled boolean NOT NULL DEFAULT false,
 custom_requests_enabled boolean NOT NULL DEFAULT false, digital_delivery_enabled boolean NOT NULL DEFAULT false);
CREATE TABLE conversation_threads(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),persona_id uuid NOT NULL REFERENCES creator_personas,
 external_channel text NOT NULL,fan_handle_hash text NOT NULL, buyer_hash text NOT NULL,
 age_gate_status text NOT NULL DEFAULT 'unverified' CHECK(age_gate_status IN ('unverified','verified_18_plus','verified_21_plus')),
 risk_score int NOT NULL DEFAULT 100 CHECK(risk_score BETWEEN 0 AND 100),status text NOT NULL DEFAULT 'blocked' CHECK(status IN ('open','blocked','closed')),
 UNIQUE(persona_id,external_channel,fan_handle_hash));
CREATE TABLE digital_offers(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),persona_id uuid NOT NULL REFERENCES creator_personas,
 code text UNIQUE NOT NULL,title text NOT NULL,offer_type text NOT NULL CHECK(offer_type IN ('photo_pack','custom_photo_request','subscription_tier')),
 price_cents int NOT NULL CHECK(price_cents>0),currency text NOT NULL DEFAULT 'EUR',
 is_active boolean NOT NULL DEFAULT false,compliance_approved boolean NOT NULL DEFAULT false, UNIQUE(id,persona_id));
CREATE TABLE draft_messages(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),thread_id uuid NOT NULL REFERENCES conversation_threads,
 proposed_body text NOT NULL,suggested_offer_code text REFERENCES digital_offers(code),confidence real CHECK(confidence BETWEEN 0 AND 1),
 approval_status text NOT NULL DEFAULT 'pending_review' CHECK(approval_status IN ('pending_review','approved','rejected','sent')),
 reviewed_by text, reviewed_at timestamptz,created_at timestamptz DEFAULT now());
-- Trusted checkout service binds the payment reference and buyer before settlement.
CREATE TABLE checkout_bindings(
 provider text CHECK(provider IN ('stripe','digistore24')),reference text,thread_id uuid NOT NULL REFERENCES conversation_threads,
 offer_id uuid NOT NULL REFERENCES digital_offers,product_code text NOT NULL,PRIMARY KEY(provider,reference));
CREATE TABLE fulfillment_orders(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),provider text NOT NULL,reference text NOT NULL,external_event_id text UNIQUE NOT NULL,
 thread_id uuid NOT NULL REFERENCES conversation_threads,buyer_hash text NOT NULL,offer_id uuid NOT NULL REFERENCES digital_offers,
 order_type text NOT NULL CHECK(order_type IN ('digital_pack','custom_photo_request')),
 delivery_status text NOT NULL CHECK(delivery_status IN ('queued','manual_review','delivered','refunded')),
 asset_ref uuid,metadata_json jsonb NOT NULL DEFAULT '{}',reviewed_by text,reviewed_at timestamptz,
 UNIQUE(provider,reference),FOREIGN KEY(provider,reference) REFERENCES checkout_bindings);
CREATE TABLE payment_events(event_key text PRIMARY KEY,created_at timestamptz DEFAULT now());
-- Proof references are opaque hashes supplied only by the trusted verifier.
CREATE TABLE clearances(
 thread_id uuid PRIMARY KEY REFERENCES conversation_threads,
 persona_id uuid NOT NULL REFERENCES creator_personas,
 channel text NOT NULL,buyer_hash text NOT NULL,handle_hash text NOT NULL,
 rating text NOT NULL CHECK(rating IN ('verified_18_plus','verified_21_plus')),
 identity_proof char(64) NOT NULL,age_proof char(64) NOT NULL,channel_proof char(64) NOT NULL,
 valid_until timestamptz NOT NULL, revoked_at timestamptz,
 CHECK (identity_proof ~ '^[0-9a-f]{64}$' AND age_proof ~ '^[0-9a-f]{64}$' AND channel_proof ~ '^[0-9a-f]{64}$'));
CREATE VIEW cleared_threads AS SELECT t.* FROM conversation_threads t JOIN clearances c
 ON c.thread_id=t.id AND c.persona_id=t.persona_id AND c.channel=t.external_channel
 AND c.buyer_hash=t.buyer_hash AND c.handle_hash=t.fan_handle_hash AND c.rating=t.age_gate_status
 WHERE c.valid_until>clock_timestamp() AND c.revoked_at IS NULL;
CREATE TABLE provider_products(
 provider text NOT NULL CHECK(provider IN ('stripe','digistore24')),
 product_code text NOT NULL,offer_id uuid NOT NULL REFERENCES digital_offers,
 price_cents int NOT NULL,currency text NOT NULL,valid_until timestamptz NOT NULL,
 approval_hash text NOT NULL CHECK(approval_hash ~ '^[0-9a-f]{64}$'),
 PRIMARY KEY(provider,product_code), UNIQUE(provider,product_code,offer_id));
ALTER TABLE checkout_bindings ADD FOREIGN KEY(provider,product_code,offer_id)
 REFERENCES provider_products(provider,product_code,offer_id);
CREATE TABLE private_objects(
 kind text NOT NULL CHECK(kind IN ('masters','copies')), id uuid NOT NULL,
 ciphertext bytea NOT NULL, nonce bytea NOT NULL, tag bytea NOT NULL,PRIMARY KEY(kind,id));
CREATE TABLE inbox(
 draft_id uuid PRIMARY KEY REFERENCES draft_messages,thread_id uuid NOT NULL REFERENCES conversation_threads,
 buyer_hash text NOT NULL,body text NOT NULL,created_at timestamptz DEFAULT now());
CREATE TABLE digital_assets(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),persona_id uuid NOT NULL REFERENCES creator_personas,offer_id uuid NOT NULL,
 FOREIGN KEY(offer_id,persona_id) REFERENCES digital_offers(id,persona_id),custom_order uuid REFERENCES fulfillment_orders,
 version int NOT NULL CHECK(version>0),storage_bucket text NOT NULL DEFAULT 'masters' CHECK(storage_bucket='masters'),
 storage_key uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),mime_type text NOT NULL,sha256_hash text UNIQUE NOT NULL,
 width_px int,height_px int,is_synthetic boolean NOT NULL DEFAULT true,age_rating text NOT NULL CHECK(age_rating IN ('18_plus','21_plus')),
 approval_status text NOT NULL DEFAULT 'pending_review' CHECK(approval_status IN ('pending_review','approved','rejected','archived')),
 reviewed_by text,reviewed_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(approval_status!='approved' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)));
CREATE UNIQUE INDEX asset_versions ON digital_assets(offer_id,coalesce(custom_order,'00000000-0000-0000-0000-000000000000'::uuid),version);
ALTER TABLE fulfillment_orders ADD FOREIGN KEY(asset_ref) REFERENCES digital_assets;
CREATE TABLE asset_deliveries(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),order_id uuid NOT NULL REFERENCES fulfillment_orders,asset_id uuid NOT NULL REFERENCES digital_assets,
 buyer_hash text NOT NULL,watermarked_storage_key uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),watermark_fingerprint text UNIQUE NOT NULL,
 status text NOT NULL CHECK(status IN ('generating','ready','failed','revoked')), created_at timestamptz DEFAULT now(), UNIQUE(order_id,asset_id));
CREATE TABLE delivery_access_tokens(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),delivery_id uuid UNIQUE NOT NULL REFERENCES asset_deliveries ON DELETE CASCADE,
 token_hash text UNIQUE NOT NULL, expires_at timestamptz NOT NULL,max_views int NOT NULL DEFAULT 3 CHECK(max_views>0),
 view_count int NOT NULL DEFAULT 0 CHECK(view_count BETWEEN 0 AND max_views),revoked_at timestamptz,last_ip_hash text,created_at timestamptz DEFAULT now());
CREATE TABLE asset_access_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),token_id uuid REFERENCES delivery_access_tokens,
 event_type text NOT NULL,reason text,ip_hash text,user_agent_hash text,created_at timestamptz DEFAULT now());
CREATE TABLE audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),actor_type text NOT NULL,action text NOT NULL,
 entity_id uuid NOT NULL,payload_redacted jsonb NOT NULL DEFAULT '{}',created_at timestamptz DEFAULT now());
CREATE INDEX audit_rate ON audit_logs(action,created_at);
CREATE TABLE rate_limits(key text PRIMARY KEY,window_start timestamptz NOT NULL,hits int NOT NULL);
ALTER TABLE draft_messages ADD CHECK(approval_status='pending_review' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL));
ALTER TABLE fulfillment_orders ADD CHECK(delivery_status!='delivered' OR
 (asset_ref IS NOT NULL AND (order_type='digital_pack' OR (reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))));
CREATE FUNCTION protect_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Audit entries are append-only';
END $$;
CREATE TRIGGER immutable_audit BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION protect_audit();
CREATE TRIGGER immutable_access BEFORE UPDATE OR DELETE ON asset_access_logs FOR EACH ROW EXECUTE FUNCTION protect_audit();
COMMIT;
