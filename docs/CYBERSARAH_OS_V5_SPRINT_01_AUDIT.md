# CyberSarah OS v5 — Sprint 1 inventory (partial)

Status: pending full inventory and verification. No runtime changes.

Target: CyberSarah-control-center (main). Source: cybersarah-revenue-os. Source code already exists in modules/revenue-os; do not blindly import again.

## Observed entry points
- server/routers.ts: agents, orchestrator, superAgents, memory, revenue, revenueOsV2, revenueIntegrations, influencer, aiInfluenzaTeam, publishing, draftEngine, hara, expansion, saas, crossSell, revenueTrading.
- drizzle/schema.ts: projects, superAgents, agentExecutions, agentforgeEvents, agentforgeTaskStates, agentforgeCheckpoints, agentLearnings, agentMemoryVectors, draftQueue, publishingJobs, publishingReviewEvents, revenueDailyStats, revenueAttributionEvents, revenueCostEvents, revenueExperiments, mcpApprovals, mcpApprovalRequests.
- app/(tabs)/_layout.tsx: existing Expo navigation; preserve routes and Android build compatibility.
- .github/workflows/ci.yml: typecheck, lint, Vitest coverage, server build, PostgreSQL concurrency gate.
- Source specialist paths: artifacts/api-server/src/agents/contentAgent.ts, artifacts/api-server/src/agents/HaraAgent.ts, artifacts/api-server/src/services/publishingQueueService.ts, artifacts/api-server/src/services/socialPublishingService.ts.

## Consolidation constraints
Reuse existing persisted entities where compatible; additive migrations only. One scheduler and Governor; map specialists to Strategy, Content, Revenue, Analytics, Evolution, Risk. No trading execution in the unified runtime; existing revenueTrading route requires inspection and safe disablement. Preserve historical schemas. Never copy secrets or enable external publishing/budget changes without approvals. Retain Expo/NativeWind/Capacitor and current deployment pipeline.

## Gate
Full tree/dependency and execution-path comparison remains pending. CI must demonstrate typecheck, lint and Vitest before Sprint 2. A documentation commit is not a sprint completion. No deployment or merge until verified.
