import { virtualRouter } from "./virtual/router";
import { serviceSalesRouter } from "./service-sales-router";
import { COOKIE_NAME } from "../shared/const.js";
import { getSessionCookieOptions } from "./_core/cookies";
import { accountRouter } from "./account-router";
import { billingRouter } from "./billing-router";
import { systemRouter } from "./_core/systemRouter";
import { developmentChatRouter } from "./development-chat";
import { opsRouter } from "./ops-router";
import { featuresRouter } from "./features-router";
import { appStatusRouter } from "./app-status-router";
import { villaforgeRouter } from "./villaforge-router";
import { adminRouter } from "./admin-router";
import { adminUsersRouter } from "./admin-users-router";
import { dataHubRouter } from "./data-hub";
import { memoryRouter } from "./memory-router";
import { meteringRouter } from "./metering-router";
import { mcpRouter } from "./mcp-router";
import { orchestratorRouter } from "./orchestrator-router";
import { monetizationRouter } from "./monetization-router";
import { crashReportingRouter, selfHealingRouter } from "./self-healing-router";
import { projectsRouter } from "./projects-router";
import { superAgentsRouter } from "./super-agents-router";
import { providerAdminRouter } from "./provider-admin-router";
import { autonomousDevRouter } from "./autonomous-dev-router";
import { keylessSearchRouter } from "./keyless-search";
import { secretsRouter } from "./secrets-router";
import { wixRouter } from "./wix-router";
import { integrationsRouter } from "./integrations-router";
import { capabilityCatalogRouter } from "./capability-catalog-router";
import { creatorCapabilitiesRouter } from "./creator-capabilities-router";
import { creatorCommercialDraftsRouter } from "./creator-commercial-drafts-router";
import { integrationHealthRouter } from "./integration-health-router";
import { hubDraftsRouter } from "./hub-drafts-router";
import { revenueDiscoveryRouter } from "./revenue-discovery-router";
import { autopilotsRouter } from "./autopilots-router";
import { imageGenerationRouter } from "./image-generation-router";
import { mediaPipelineRouter } from "./media-pipeline-router";
import { assetPacksRouter } from "./asset-packs-router";
import { emailRouter } from "./email-router";
import { analyticsRouter } from "./analytics-router";
import { externalActionsRouter } from "./external-actions-router";
import { influencerRouter } from "./influencer-router";
import { publishingRouter } from "./publishing-router";
import { agentsRouter } from "./agents-router";
import { revenueRouter } from "./revenue-router";
import { draftEngineRouter } from "./draft-engine-router";
import { campaignBridgeRouter } from "./campaign-bridge-router";
import { digistore24Router } from "./digistore24";
import { apiKeysRouter } from "./api-keys-router";
import { trendRevenueRouter } from "./trend-revenue-bridge";
import { pillarsRouter } from "./pillars-router";
import { haraRouter, saasRouter, crossSellRouter, expansionRouter, subscriptionManagementRouter } from "./revenue-command-router";
import { revenueAutopilotRouter } from "./revenue-autopilot-router";
import { controlCenterAutopilotRouter } from "./control-center-autopilot-router";
import { revenueOsV2Router } from "./revenue-os-v2-router";
import { governorRouter } from "./governor-router";
import { missionRouter } from "./mission-router";
import { revenueModulesRouter } from "./revenue-modules-router";
import { influencerFactoryRouter } from "./influencer-factory-router";
import { agentConversationsRouter } from "./agent-conversations-router";
import { decisionKnowledgeRouter } from "./decision-knowledge-router";
import { humanApprovalRouter } from "./human-approval-router";
import { riskRouter } from "./risk-router";
import { freeRouterHunterRouter } from "./free-router-hunter-router";
import { productCatalogRouter } from "./product-catalog-router";
import { integrationHubRouter } from "./integration-hub-router";
import { autonomousOpsRouter } from "./autonomous-ops-router";
import { reachAffinityRouter } from "./reach-affinity-router";
import { freeRevenueDiscoveryRouter } from "./free-revenue-discovery-router";
import { influencerOrderAutomationRouter } from "./influencer-order-automation-router";
import { missionTemplatesRouter } from "./mission-templates-router";
import { revenueAnalyticsRouter } from "./revenue-analytics-router";
import { factoryPublishingRouter } from "./factory-publishing-router";
import { conversationModerationRouter } from "./conversation-moderation-router";
import { decisionWorkflowRouter } from "./decision-workflow-router";
import { approvalSlaRouter } from "./approval-sla-router";
import { riskAuditRouter } from "./risk-audit-router";
import { routerHealthRouter } from "./router-health-router";
import { catalogPricingRouter } from "./catalog-pricing-router";
import { opsReportingRouter } from "./ops-reporting-router";
import { missionAnalyticsRouter } from "./mission-analytics-router";
import { revenueForecastRouter } from "./revenue-forecast-router";
import { influencerLearningAutoRouter } from "./influencer-learning-auto-router";
import { publishingSchedulerRouter } from "./publishing-scheduler-router";
import { productLifecycleRouter } from "./product-lifecycle-router";
import { mcpMarketplaceRouter } from "./mcp-marketplace-router";
import { keyRotationHealthRouter } from "./key-rotation-health-router";
import { pushAlertsRouter } from "./push-alerts-router";
import { backupDrRouter } from "./backup-dr-router";
import { releaseAutomationRouter } from "./release-automation-router";
import { revenueIntegrationsRouter } from "./revenue-integrations-router";
import { growthNetworkRouter } from "./growth-network-router";
import { commerceStudioAutopilotRouter } from "./commerce-studio-autopilot-router";
import { facelessChannelRouter } from "./faceless-channel-router";
import { aiInfluenzaTeamRouter } from "./ai-influenza-team-router";
import { cxWorkforceRouter } from "./cx-workforce-router";
import { gxpGovernanceRouter } from "./gxp-governance-router";
import { publicProcedure, router } from "./_core/trpc";

export const appRouter = router({
  virtual: virtualRouter,
  commerceStudio: commerceStudioAutopilotRouter,
  // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  agents: agentsRouter,
  revenue: revenueRouter,
  integrations: integrationsRouter,
  capabilityCatalog: capabilityCatalogRouter,
  creatorCapabilities: creatorCapabilitiesRouter,
  creatorCommercialDrafts: creatorCommercialDraftsRouter,
  integrationHealth: integrationHealthRouter,
  hubDrafts: hubDraftsRouter,
  revenueDiscovery: revenueDiscoveryRouter,
  autopilots: autopilotsRouter,
  imageGeneration: imageGenerationRouter,
  mediaPipeline: mediaPipelineRouter,
  assetPacks: assetPacksRouter,
  email: emailRouter,
  analytics: analyticsRouter,
  externalActions: externalActionsRouter,
  ops: opsRouter,
  features: featuresRouter,
  appStatus: appStatusRouter,
  villaforge: villaforgeRouter,
  admin: adminRouter,
  adminUsers: adminUsersRouter,
  dataHub: dataHubRouter,
  memory: memoryRouter,
  metering: meteringRouter,
  mcp: mcpRouter,
  orchestrator: orchestratorRouter,
  monetization: monetizationRouter,
  selfHealing: selfHealingRouter,
  crashReporting: crashReportingRouter,
  developmentChat: developmentChatRouter,
  account: accountRouter,
  billing: billingRouter,
  projects: projectsRouter,
  superAgents: superAgentsRouter,
  providerAdmin: providerAdminRouter,
  autonomousDev: autonomousDevRouter,
  keylessSearch: keylessSearchRouter,
  secrets: secretsRouter,
  wix: wixRouter,
  influencer: influencerRouter,
  publishing: publishingRouter,
  draftEngine: draftEngineRouter,
  campaignBridge: campaignBridgeRouter,
  digistore24: digistore24Router,
  apiKeys: apiKeysRouter,
  trendRevenue: trendRevenueRouter,
  pillars: pillarsRouter,
  hara: haraRouter,
  saas: saasRouter,
  crossSell: crossSellRouter,
  expansion: expansionRouter,
  subscriptionManagement: subscriptionManagementRouter,
  revenueAutopilot: revenueAutopilotRouter,
  controlCenterAutopilot: controlCenterAutopilotRouter,
  revenueOsV2: revenueOsV2Router,
  governor: governorRouter,
  mission: missionRouter,
  revenueModules: revenueModulesRouter,
  influencerFactory: influencerFactoryRouter,
  agentConversations: agentConversationsRouter,
  decisionKnowledge: decisionKnowledgeRouter,
  humanApproval: humanApprovalRouter,
  risk: riskRouter,
  freeRouterHunter: freeRouterHunterRouter,
  productCatalog: productCatalogRouter,
  integrationHub: integrationHubRouter,
  autonomousOps: autonomousOpsRouter,
  reachAffinity: reachAffinityRouter,
  freeRevenueDiscovery: freeRevenueDiscoveryRouter,
  influencerOrderAutomation: influencerOrderAutomationRouter,
  missionTemplates: missionTemplatesRouter,
  revenueAnalytics: revenueAnalyticsRouter,
  factoryPublishing: factoryPublishingRouter,
  conversationModeration: conversationModerationRouter,
  decisionWorkflow: decisionWorkflowRouter,
  approvalSla: approvalSlaRouter,
  riskAudit: riskAuditRouter,
  routerHealth: routerHealthRouter,
  catalogPricing: catalogPricingRouter,
  opsReporting: opsReportingRouter,
  missionAnalytics: missionAnalyticsRouter,
  revenueForecast: revenueForecastRouter,
  influencerLearningAuto: influencerLearningAutoRouter,
  publishingScheduler: publishingSchedulerRouter,
  productLifecycle: productLifecycleRouter,
  mcpMarketplace: mcpMarketplaceRouter,
  keyRotationHealth: keyRotationHealthRouter,
  pushAlerts: pushAlertsRouter,
  backupDr: backupDrRouter,
  releaseAutomation: releaseAutomationRouter,
  growthNetwork: growthNetworkRouter,
  revenueIntegrations: revenueIntegrationsRouter,
  facelessChannel: facelessChannelRouter,
  aiInfluenzaTeam: aiInfluenzaTeamRouter,
  serviceSales: serviceSalesRouter,
  cxWorkforce: cxWorkforceRouter,
  gxpGovernance: gxpGovernanceRouter,
  auth: router({
    // Sicherheitsfix: niemals den rohen DB-Datensatz (inkl. passwordHash)
    // an den Client senden — nur die oeffentlichen Felder.
    me: publicProcedure.query((opts) => {
      const user = opts.ctx.user;
      if (!user) return null;
      const { id, openId, name, email, loginMethod, role, lastSignedIn } = user;
      return { id, openId, name, email, loginMethod, role, lastSignedIn };
    }),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),

  // TODO: add feature routers here, e.g.
  // todo: router({
  //   list: protectedProcedure.query(({ ctx }) =>
  //     db.getUserTodos(ctx.user.id)
  //   ),
  // }),
});

export type AppRouter = typeof appRouter;
