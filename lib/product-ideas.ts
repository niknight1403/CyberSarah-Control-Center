/**
 * Ideenkatalog des Produkt-Autopiloten (versioniert, mit Begruendung).
 *
 * Bewusst als TS-Modul statt als JSON-Datei: der Server laeuft als gebuendeltes
 * dist/index.js, dort ist ein relativer Dateipfad nicht verlaesslich vorhanden.
 * So reist der Katalog im Build mit. Aenderungen laufen ueber Review und Tests.
 */

import type { ProductIdea } from "./product-autopilot-logic";

export const PRODUCT_IDEAS: ProductIdea[] = [
  {
    slug: "agentur-os-starter",
    name: "CyberSarah Agentur-OS - Starter",
    priceCents: 29900,
    interval: "1_month",
    approved: true,
    rationale: "Einstiegspreis aus der Wettbewerbsmatrix: Buffer/Hootsuite/Later liegen im Team-Segment bei 60-150 EUR je Monat und Kanal-Bundle; Agenturen zahlen fuer 5 Kanaele plus Reporting nachweislich mehr. 299 EUR ist die Unterkante der Agentur-Positionierung.",
    description: "CyberSarah Agentur-OS Starter: Content-Planung und Publishing fuer 5 Kanaele, vorgefertigte 4-Wochen-Redaktionsplaene, KPI-Dashboard mit echten Zahlen aus Publishing- und Umsatzdaten, Freigabe-Workflow fuer Kunden. Leistung wird digital in der App erbracht.",
    accessInstructions: "1. Bestellung abschliessen. 2. Zugangsdaten kommen per E-Mail an die bei der Bestellung angegebene Adresse. 3. Login unter https://cybersarah-control-center-hmlc.onrender.com. 4. Im Bereich 'Wachstum & Content' den ersten Redaktionsplan aktivieren.",
  },
  {
    slug: "agentur-os-pro",
    name: "CyberSarah Agentur-OS - Pro",
    priceCents: 89900,
    interval: "1_month",
    approved: true,
    rationale: "Mittleres Agentur-Segment: Sprout Social und Hootsuite verlangen fuer vergleichbare Automation und Reports ein Vielfaches; der KI-Agent ersetzt dort zwei Werkzeuge, was den Preis rechtfertigt.",
    description: "CyberSarah Agentur-OS Pro: alles aus Starter plus KI-Agent fuer Text und Bild, automatische Wochenreports je Kunde, unbegrenzte Kanaele und Prioritaets-Support. Leistung wird digital in der App erbracht.",
    accessInstructions: "1. Bestellung abschliessen. 2. Zugangsdaten kommen per E-Mail. 3. Login unter https://cybersarah-control-center-hmlc.onrender.com. 4. KI-Agent im Bereich 'KI-Agent' freischalten und erste Automatisierung starten.",
  },
  {
    slug: "agentur-os-scale",
    name: "CyberSarah Agentur-OS - Scale",
    priceCents: 249900,
    interval: "1_month",
    approved: false,
    rationale: "Oberkante der Agentur-Positionierung (White-Label, mehrere Kunden-Workspaces). Bewusst noch nicht freigegeben: erst wenn Starter und Pro Umsatz zeigen, sonst entsteht ein Produkt ohne Nachfragebeleg.",
    description: "CyberSarah Agentur-OS Scale: White-Label-Oberflaeche, mehrere Kunden-Workspaces, Datenexport und dedizierter Ansprechpartner. Leistung wird digital in der App erbracht.",
    accessInstructions: "1. Bestellung abschliessen. 2. Onboarding-Termin wird per E-Mail abgestimmt. 3. Login unter https://cybersarah-control-center-hmlc.onrender.com.",
  },
  // OS v5 Update — neue Produkte aus dem autonomen Katalog-Sync.
  // Alle Eintraege bleiben approved=false, bis ein Mensch sie freigibt
  // (kein Produkt ohne Nachfragebeleg, keine erfundenen Umsaetze).
  {
    slug: "mission-control-starter",
    name: "CyberSarah Mission Control - Starter",
    priceCents: 4900,
    interval: "1_month",
    approved: false,
    rationale: "Einstieg in die Mission-Control-Sicht (Governor, Missions-Fortschritt, Agent Conversations): niedriger Preis als Einstieg, damit Neueinsteiger die 7-Agenten-Hierarchie erst einmal kennenlernen, bevor sie auf Pro/Scale wechseln.",
    description: "CyberSarah Mission Control Starter: Mission Builder (Goal -> Governor -> Strategy -> Content -> Revenue), Live-Fortschritt, Agent Conversations mit Chat Graph und Decision Center. Leistung wird digital in der App erbracht.",
    accessInstructions: "1. Bestellung abschliessen. 2. Zugangsdaten kommen per E-Mail an die bei der Bestellung angegebene Adresse. 3. Login unter https://app.cybersarah-ki.com. 4. Erste Mission im Mission Builder anlegen und Governor-Status pruefen.",
  },
  {
    slug: "revenue-modules-pro",
    name: "CyberSarah Revenue Modules - Pro",
    priceCents: 14900,
    interval: "1_month",
    approved: false,
    rationale: "Fachmodule (Sales, Funnel, Monetization, HARA, Revenue Analyst, Trend Analyst, Expansion Scanner) als Pro-Stufe ueber dem Starter: wer Umsatzsysteme braucht, bekommt die Module gebuendelt statt einzeln zu kaufen. Preis an der Unterkante vergleichbarer SaaS-Analytics positioniert.",
    description: "CyberSarah Revenue Modules Pro: Sales-, Funnel-, Monetization-, HARA-, Revenue-Analyst-, Trend-Analyst- und Expansion-Scanner-Module mit Revenue Command, AI Influencer Factory (CyberSarah, TechLuna, FutureMax) und Human Approval Center. Leistung wird digital in der App erbracht.",
    accessInstructions: "1. Bestellung abschliessen. 2. Zugangsdaten kommen per E-Mail. 3. Login unter https://app.cybersarah-ki.com. 4. Revenue Modules im Revenue-Bereich aktivieren und erste Modul-Analyse starten.",
  },
  {
    slug: "knowledge-explorer-plus",
    name: "CyberSarah Knowledge Explorer - Plus",
    priceCents: 7900,
    interval: "1_month",
    approved: false,
    rationale: "Durchsuchbares Wissen (Best Hooks, Funnels, Prompts) plus Decision Center mit ROI/Confidence als Plus-Stufe: Teams, die Entscheidungen nachvollziehbar machen wollen, zahlen fuer die Suche und die Timeline statt fuer einzelne Prompts.",
    description: "CyberSarah Knowledge Explorer Plus: durchsuchbarer Knowledge Explorer (Best Hooks, Funnels, Prompts), Decision Center mit ROI/Confidence und Timeline, Design-C-Mobile-UI mit 5 Tabs (Home, Missionen, Agenten, Revenue, Mehr). Leistung wird digital in der App erbracht.",
    accessInstructions: "1. Bestellung abschliessen. 2. Zugangsdaten kommen per E-Mail. 3. Login unter https://app.cybersarah-ki.com. 4. Knowledge Explorer im Mehr-Bereich oeffnen und erste Suche starten.",
  },
  {
    slug: "risk-governor-enterprise",
    name: "CyberSarah Risk Governor - Enterprise",
    priceCents: 29900,
    interval: "1_month",
    approved: false,
    rationale: "Enterprise-Stufe fuer Risk/Kill-Switch, Human Approval Center und Free Router Hunter (Ollama/Groq/Cerebras/OpenRouter): Unternehmen mit Freigabe- und Budgetpflicht zahlen fuer Governance, Audit und Notfall-Abschaltung — nicht fuer Content.",
    description: "CyberSarah Risk Governor Enterprise: Human Approval Center (Pending Post Queue, Budget-Freigaben), globaler Emergency Kill-Switch unter Risk, Watchdog Self-Healing, Free Router Hunter mit Multi-Provider-Failover und autonomem Ops-Lauf mit Tageslauf-Sperre. Leistung wird digital in der App erbracht.",
    accessInstructions: "1. Bestellung abschliessen. 2. Onboarding-Termin wird per E-Mail abgestimmt. 3. Login unter https://app.cybersarah-ki.com. 4. Approval Center und Kill-Switch im Risk-Bereich pruefen.",
  },
];
