/**
 * CyberSarah OS v5 — Produkt-/Katalog-Logik (reine Funktionen, keine DB).
 *
 * Neue Produkte entstehen NUR aus versionierten Ideen
 * (lib/product-ideas.ts) oder explizitem Admin-Input und bleiben
 * draft/awaiting_approval, bis ein Mensch sie freigibt (Etappe 4).
 * Keine erfundenen Umsaetze/Preise: Alle Zahlen hier stammen aus
 * dem jeweiligen Input.
 */
import { evaluateCommercial, type CommercialInput, type CommercialScore } from "./revenue-os-v2-logic";
import { MAX_PRODUCTS_PER_RUN, type ProductIdea } from "./product-autopilot-logic";

/** Erlaubte Katalog-Kinds (inkl. Digistore24-Produkten aus dem Autopiloten). */
export const PRODUCT_CATALOG_KINDS = [
  "affiliate",
  "digital",
  "subscription",
  "b2b",
  "lead-magnet",
  "digistore24_product",
] as const;

export type ProductCatalogKind = (typeof PRODUCT_CATALOG_KINDS)[number];

/** Typ-Guard: Ist der Wert ein gueltiges Katalog-Kind? */
export function isProductCatalogKind(value: unknown): value is ProductCatalogKind {
  return typeof value === "string" && (PRODUCT_CATALOG_KINDS as readonly string[]).includes(value);
}
/** Erzeugt aus einem Namen einen stabilen Slug (klein, Bindestriche). */
export function buildCatalogSlug(name: string): string {
  const slug = String(name ?? "")
    .toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug || "angebot";
}

/** Einfaches Ampel-Urteil auf Basis des kommerziellen Scores. */
export type CatalogVerdict = "promising" | "test" | "hold";

export function catalogVerdict(score: number): CatalogVerdict {
  if (!Number.isFinite(score)) return "hold";
  if (score >= 60) return "promising";
  if (score >= 35) return "test";
  return "hold";
}

/** Bewertet ein Angebot kommerziell (Delegation an evaluateCommercial). */
export function scoreCatalogProduct(input: CommercialInput): CommercialScore & { verdict: CatalogVerdict } {
  const result = evaluateCommercial(input);
  return { ...result, verdict: catalogVerdict(result.score) };
}

export type CatalogSyncPlan = {
  toCreate: ProductIdea[];
  skipped: Array<{ slug: string; reason: "not_approved" | "already_exists" | "cap_reached" }>;
};

/**
 * Plant den Katalog-Sync aus versionierten Ideen.
 * Duplikat-Schutz ueber den Slug (bereits vorhandene Slugs),
 * Cap pro Lauf (maxPerRun, hoechstens MAX_PRODUCTS_PER_RUN).
 */
export function planCatalogSync(input: {
  existingSlugs: Iterable<string>;
  ideas: ProductIdea[];
  maxPerRun: number;
}): CatalogSyncPlan {
  const existing = new Set<string>();
  for (const slug of input.existingSlugs) existing.add(String(slug).trim().toLowerCase());
  const cap = Math.max(0, Math.min(Math.trunc(input.maxPerRun) || 0, MAX_PRODUCTS_PER_RUN));
  const toCreate: ProductIdea[] = [];
  const skipped: CatalogSyncPlan["skipped"] = [];
  for (const idea of input.ideas) {
    if (toCreate.length >= cap) {
      skipped.push({ slug: idea.slug, reason: "cap_reached" });
      continue;
    }
    if (!idea.approved) {
      skipped.push({ slug: idea.slug, reason: "not_approved" });
      continue;
    }
    if (existing.has(idea.slug.toLowerCase())) {
      skipped.push({ slug: idea.slug, reason: "already_exists" });
      continue;
    }
    existing.add(idea.slug.toLowerCase());
    toCreate.push(idea);
  }
  return { toCreate, skipped };
}

/** Kennzahlen des Katalogs: Offers, aktive Offers, Affiliate-Produkte, Schnitt-Score. */
export function summarizeCatalog(
  offers: Array<{ status?: string | null }>,
  affiliates: Array<{ score?: number | null }>,
): { totalOffers: number; activeOffers: number; totalAffiliates: number; avgScore: number | null } {
  const scores = affiliates
    .map((a) => a.score)
    .filter((s): s is number => typeof s === "number" && Number.isFinite(s));
  return {
    totalOffers: offers.length,
    activeOffers: offers.filter((o) => o.status === "active").length,
    totalAffiliates: affiliates.length,
    avgScore: scores.length ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2)) : null,
  };
}

/** Prueft einen Admin-Input fuer ein neues Katalog-Angebot (ohne DB). */
export function validateCatalogInput(input: {
  kind?: unknown;
  name?: unknown;
  priceCents?: unknown;
  marginPct?: unknown;
}): { ok: boolean; error?: string } {
  if (!isProductCatalogKind(input.kind)) return { ok: false, error: "Unbekanntes Katalog-Kind." };
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length < 2) return { ok: false, error: "Name muss mindestens 2 Zeichen enthalten." };
  if (name.length > 220) return { ok: false, error: "Name darf hoechstens 220 Zeichen enthalten." };
  if (input.priceCents !== undefined && input.priceCents !== null) {
    const v = input.priceCents;
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0 || v > 1_000_000_00) {
      return { ok: false, error: "priceCents muss eine ganze Zahl zwischen 0 und 100000000 sein." };
    }
  }
  if (input.marginPct !== undefined && input.marginPct !== null) {
    const v = input.marginPct;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 100) {
      return { ok: false, error: "marginPct muss zwischen 0 und 100 liegen." };
    }
  }
  return { ok: true };
}

