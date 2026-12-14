import {describe,it,expect} from "vitest";
import {buildRevenueThroughputSnapshot} from "../lib/revenue-throughput-logic";

const base={
  currentMrrEur:1200,newMrr1dEur:40,newMrr7dEur:210,activeSubscriptions:20,
  landingViews:100,signups:80,checkoutStarts:70,upgrades:60,
  stripeCheckoutSuccessRate:80,invoiceSuccessRate:99,
  recent7RevenueCents:70000,previous7RevenueCents:56000,
  recent7Conversions:14,previous7Conversions:10,
  crossSellRecommended:40,crossSellConverted:4,
  stripeConnected:true,stripeWebhookConfigured:true,
  digistoreIpnConfigured:true,digistoreApiConfigured:true,
  databaseReady:true,providerCircuitsOpen:0,providerCircuitsTotal:3,
  stripeWebhookConsecutiveFailures:0,digistoreWebhookConsecutiveFailures:0,
};

describe("revenue throughput supervisor",()=>{
  it("does not block Stripe revenue when the optional Digistore24 integration is unused",()=>{
    const out=buildRevenueThroughputSnapshot({
      ...base,
      digistoreApiConfigured:false,
      digistoreIpnConfigured:false,
    });
    expect(out.status).toBe("scale");
    expect(out.blockers).not.toContain("Digistore24-IPN nicht konfiguriert");
  });

  it("requires the Digistore24 IPN when its API integration is enabled",()=>{
    const out=buildRevenueThroughputSnapshot({
      ...base,
      digistoreApiConfigured:true,
      digistoreIpnConfigured:false,
    });
    expect(out.status).toBe("repair");
    expect(out.blockers).toContain("Digistore24-IPN nicht konfiguriert");
  });

  it("computes measured revenue velocity without inventing MRR projection",()=>{
    const out=buildRevenueThroughputSnapshot(base);
    expect(out.revenueVelocity.recent7RevenueEur).toBe(700);
    expect(out.revenueVelocity.changePct).toBe(25);
    expect(out.revenueVelocity.monthlyRunRateEur).toBe(3000);
    expect(out.grossMrrAcquisition.avgDailyNewMrr7dEur).toBe(30);
    expect(out.grossMrrAcquisition.gross30dAcquisitionRunRateEur).toBe(900);
    expect(out.checkoutFriction.status).toBe("healthy");
    expect(out.crossSellEfficiency.conversionRatePct).toBe(10);
    expect(out.crossSellEfficiency.action).toBe("scale");
    expect(out.infrastructure.providerCapacity.status).toBe("healthy");
    expect(out.checkoutFriction.source).toBe("stripe-checkout");
    expect(out.mrrVelocity.available).toBe(false);
    expect(out.mrrVelocity.projectedMrrEur).toBeNull();
    expect(out.status).toBe("scale");
  });

  it("prioritizes payment, database, provider and funnel blockers",()=>{
    const out=buildRevenueThroughputSnapshot({
      ...base,
      databaseReady:false,
      stripeConnected:false,
      stripeWebhookConfigured:false,
      digistoreIpnConfigured:false,
      providerCircuitsOpen:3,
      providerCircuitsTotal:3,
      signups:100,
      checkoutStarts:20,
      upgrades:5,
      invoiceSuccessRate:80,
      stripeCheckoutSuccessRate:35,
      crossSellRecommended:40,
      crossSellConverted:1,
      stripeWebhookConsecutiveFailures:4,
      digistoreWebhookConsecutiveFailures:3,
    });
    expect(out.status).toBe("repair");
    expect(out.blockers.join(" ")).toContain("Revenue-Datenbank");
    expect(out.blockers.join(" ")).toContain("Stripe");
    expect(out.blockers.join(" ")).toContain("Digistore24");
    expect(out.blockers.join(" ")).toContain("LLM-Provider");
    expect(out.infrastructure.providerCapacity.status).toBe("critical");
    expect(out.checkoutFriction.status).toBe("critical");
    expect(out.blockers.join(" ")).toContain("Invoice");
    expect(out.blockers.join(" ")).toContain("Cross-Sell");
    expect(out.blockers.join(" ")).toContain("Stripe-Webhook");
    // Echte IPN-Ausfaelle bleiben Blockade ...
    expect(out.blockers.join(" ")).toContain("Digistore24-IPN 3 Fehler in Folge");
    expect(out.priorities.every((item)=>item.kind==="repair")).toBe(true);
  });

  it("Sprint 388: fehlende Konfiguration eines optionalen Kanals blockiert nicht",()=>{
    const out=buildRevenueThroughputSnapshot({
      ...base,
      digistoreIpnConfigured:false,
      digistoreApiConfigured:false,
    });
    // Stripe ist live und fehlerfrei: kein Defekt, also kein Reparaturauftrag.
    expect(out.status).toBe("scale");
    expect(out.blockers).toEqual([]);
    expect(out.configurationGaps.join(" ")).toContain("Digistore24-IPN nicht konfiguriert");
    expect(out.configurationGaps.join(" ")).toContain("Digistore24-API-Key fehlt");
    expect(out.priorities[0]?.kind).toBe("scale");
    expect(out.priorities[0]?.detail).toContain("optionaler Kanal wartet auf Konfiguration");
  });

  it("Sprint 388: konfigurierte Kanaele melden keine Luecke",()=>{
    const out=buildRevenueThroughputSnapshot(base);
    expect(out.configurationGaps).toEqual([]);
    expect(out.priorities[0]?.detail).not.toContain("optionaler Kanal");
  });
});


describe("configured Digistore24 channel",()=>{
  it("requires its IPN when the channel API is configured",()=>{
    const out=buildRevenueThroughputSnapshot({...base,digistoreIpnConfigured:false,digistoreApiConfigured:true});
    expect(out.status).toBe("repair");
    expect(out.blockers).toContain("Digistore24-IPN nicht konfiguriert");
  });
});
