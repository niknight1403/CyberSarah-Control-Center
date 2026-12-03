# Batch integration evidence — 2026-12-03

Base: `9476f71f8a40091667b3b66a7a0f6e21baca88f3`. All 48 original open PRs inventoried through GitHub. This is a staged candidate, not an accepted production release.

## Coverage
- Candidate adaptations (17): #345, #341, #339, #337, #338, #332, #331, #330, #313, #312, #310, #263, #261, #213, #175, #122, #111.
- Duplicate OpenHands skill (13): #336, #335, #334, #325, #324, #323, #319, #318, #317, #316, #315, #314, #311. All have identical added blob `89e87e64d8c96b680f482b40b50dd968c79db4c5`; #338 supplies that file once.
- Already covered (2): #333 compare contains no changed files; #260 stale-decision queue invalidation already present in main.
- Partial only: #174 AI Influenza invoice gate; #228 invoice success alias. Other original deltas not yet reconciled.
- Unresolved: #343, #328, #326, #322, #287, #264, #262, #226, #171, #166, #165, #130, #116, #113.

## Conflict decisions
- Preserve #342 provider normalization and admin status, #344 strict Stripe reference parser, durable ledger and worker safeguards. #341's transactional draft decision replaces the non-atomic restore strategy; #337 platform allowlist applies inside that transaction.
- #339 independent probes run after unavailable SSH. The tunnel port is not advertised when SSH is unavailable. Actual live readiness remains unverified if DB/bridge/provider evidence is missing. Readiness uses read-only API requests and does not count paid LLM fallback as free-route evidence.
- #331 GxP migration moved to 0041 because main already has migrations 0038–0040. Existing migration history retained. PostgreSQL acceptance fixture only permits localhost/gxp_audit_ci.
- #312 keep main's newer setup-java v6; upgrade the debug workflow to v5. #313 package and lock base blobs matched main before taking Dependabot changes. #122 preserve new model fallback and add legacy OLLAMA_MODEL alias.
- #337 remove tracked environment backups; historical Git commits remain. Rotate any credentials that were actually active, outside this branch.
- Stripe test invoices do not generate live AI Influenza revenue or unlock delivery. Active/trialing subscription state alone is not payment evidence; current active latest invoice required to unlock. The manual Stripe test-mode acceptance script now checks that sandbox receipts are excluded from live accounting.

## Unresolved work / do not close yet
- #343: 173 files; overlaps in layout, migration journal/schema, navigation and router registration. Existing approval service can bypass the atomic content handoff. New migration also conflicts with main's 0040. Requires functional reconciliation, not wholesale replacement.
- #130: 29 files, 12 divergent base paths including router, UI and deployment; avoid older checkout/catalog writes and auto-publish actions.
- #264 / #262: competing navigation implementations; resolve against current UI and OS-v5.
- #326 / #328 / #322: alternate GxP branch, test seam, and quality event routing; compare with strict record validation and append-only ledger of #331/#332. Do not copy weaker audit persistence or duplicate migration.
- #287: skill duplicate plus dated OpenHands plan/status changes; preserve original PR for remaining docs.
- #226: old Redis lockfile and package tests; verify against current package dependency graph and real PG schema.
- #171: revenue evolution has conflicts in throughput and autopilot logic. #166 / #165: older deployment/ledger changes; newer current meter code must not be regressed.
- #116 / #113: alternative production migration journal/preflight strategies conflict with later ownership-aware implementation; no automatic replacement of live migration path.
- #174 / #228: other admin/monetization and model-quota changes remain open.

## EAS and test limitations
Removed an empty invalid .eas workflow. Legacy external project bindings under @niko1403 are not controlled by this Git branch. They may keep reporting an external error and must be disconnected or correctly reconfigured outside this repo. No EAS build or paid resource is requested. Real Android build remains the existing Gradle workflow, not a no-op status.
Local shell DNS resolution for github.com failed; no local clone or complete local npm/PG run possible. GitHub Git objects used to assemble the candidate. Existing main CI passed before staging. Candidate must pass CI and live readiness; no main merge, PR closure, release or APK is authorized by this document alone.

## Follow-up batch verification
At candidate 2e11ae6e: CI, Content Pipeline Gate, Gitleaks, Secret Hygiene, Web Build, Android Debug APK, Storage Security and Observability passed. Revenue readiness still failed because its DB and bridge could not be reached; SSH absence was correctly marked skipped. Render preflight reported missing DEPLOY_TOKEN and JWT_SECRET. Production integrations audit reported missing Resend DNS and TikTok invalid_client. No gate suppressed.
- #328: carry the multi-page audit regression into the isolated test suite rather than introduce a mutable production test seam.
- #226: current package manifest has no Redis dependency; newer catalog tests enumerate the live package IDs and PostgreSQL fixture already covers source_draft_id. Add missing login/checkout round-trip test; do not restore obsolete lockfile.
- #165: preserve the newer meter implementation including exhausted-lease recovery and queue health; align roadmap, no dispatch enabled.
- #322 partial: integrate draft-only quality signal detection and a bounded administrator quality queue using existing validated CX records. Legacy weaker settings-table audit endpoint not adopted; assessment remains on the existing append-only GxP path. Regulatory validation is not claimed.

## OS v5 partial integration
- #343: repair malformed decisions-table SQL, allocate new migration 0042 after the existing GxP migration, retain all historical tenant migrations, and add OS-v5 schema plus Human Approval Center. Approval, linked draft, publishing job and audit event share a single transaction. Linked content cannot bypass the approval surface; missing or duplicate linked drafts fail closed. Add real PostgreSQL concurrency/rollback tests and apply the migration twice in the disposable publishing_ci database. Remaining OS-v5 modules and UI not yet accepted.

## Catalog/reach partial integration
- #343: typed admin catalog and reach routes, atomic draft-only catalog synchronization, bounded deduplicated reach proposals, explicit projection labels, default dry-run and fail-closed risk state. Reach orders do not execute external publishing; final approval-to-content and UI wiring remain outstanding. No force bypass of daily deduplication.
- Android build 47222449243 failed due to Maven Central HTTP 429; Gradle dependency cache and at most two delayed retries on explicit registry 429/503 added. No compile errors ignored.

## Migration journal reconciliation
- #113/#116: retain ownership-aware repair planning and existing public journal name; verify the exact unique draft index. Replace unsafe synthetic latest marker with a matching readable historical journal high-water mark. If legacy access is denied and no existing public journal is initialized, deploy remains blocked until verified history is available. No production migration or credential changes performed.
