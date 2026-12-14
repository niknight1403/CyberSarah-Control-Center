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
];
