/**
 * CyberSarah OS v5 — Design C, reine Logik (OLED-Dark, eigenstaendig).
 * Nutzt bewusst NICHT lib/design/future-glass.ts (Glass). Dieses Modul
 * enthaelt KEINE React-/DB-/Netzwerk-Calls (deterministisch, testbar).
 * StyleSheet gehoert in die Komponenten, nicht hierher.
 * Inhalt: DESIGN_C_TOKENS, DESIGN_C_TABS (5 Tabs), DESIGN_C_SECTIONS
 * (einklappbare Sektionen je Tab) und Helfer-Funktionen.
 */

/** Exakte Farb-Tokens fuer Design C (OLED-Dark, 1px-Rahmen). */
export const DESIGN_C_TOKENS = {
  background: "#09090B",
  card: "#121215",
  border: "#27272A",
  textPrimary: "#FAFAFA",
  textSecondary: "#A1A1AA",
  textMuted: "#71717A",
  accent: "#FFFFFF",
} as const;

export type DesignCTokens = typeof DESIGN_C_TOKENS;

/** Schluessel der 5 kanonischen Tabs in Anzeige-Reihenfolge. */
export const DESIGN_C_TAB_KEYS = ["home", "missions", "agents", "revenue", "more"] as const;

export type DesignCTabKey = (typeof DESIGN_C_TAB_KEYS)[number];

export type DesignCTab = {
  key: DesignCTabKey;
  label: string;
  /** Expo-Router-Route (Datei unter app/(tabs)/ bzw. app/). */
  route: string;
  /** Symbol-Name (IconSymbol). */
  icon: string;
};

/**
 * Die 5 kanonischen Tabs von Design C.
 * revenue-os ist nur einmal vertreten (Missionen); Revenue zeigt auf
 * die versteckte Route "business" (href:null), statt eine Route zu doppeln.
 */
export const DESIGN_C_TABS: readonly DesignCTab[] = [
  { key: "home", label: "Home", route: "dashboard", icon: "house.fill" },
  { key: "missions", label: "Missionen", route: "revenue-os", icon: "target" },
  { key: "agents", label: "Agenten", route: "agent", icon: "sparkles" },
  { key: "revenue", label: "Revenue", route: "business", icon: "chart.bar.fill" },
  { key: "more", label: "Mehr", route: "account", icon: "person.crop.circle" },
];

/** Prueft, ob ein Wert ein gueltiger Design-C-Tab-Key ist. */
export function isDesignCTabKey(value: string): value is DesignCTabKey {
  return (DESIGN_C_TAB_KEYS as readonly string[]).includes(value);
}

/** Liefert die Tab-Definition zu einem Key oder undefined. */
export function getDesignCTab(key: string): DesignCTab | undefined {
  if (!isDesignCTabKey(key)) return undefined;
  return DESIGN_C_TABS.find((tab) => tab.key === key);
}

/** Anzahl der kanonischen Tabs (immer 5). */
export function countDesignCTabs(): number {
  return DESIGN_C_TABS.length;
}
export type DesignCSection = {
  key: string;
  title: string;
  defaultExpanded: boolean;
};

/** Einklappbare Sektionen je Tab (stabiler Key, deutscher Titel, Default). */
export const DESIGN_C_SECTIONS: Record<DesignCTabKey, readonly DesignCSection[]> = {
  home: [
    { key: "governor-status", title: "Governor-Status", defaultExpanded: true },
    { key: "missions-progress", title: "Missions-Fortschritt", defaultExpanded: true },
    { key: "revenue-kpi", title: "Revenue-KPI", defaultExpanded: false },
  ],
  missions: [
    { key: "mission-builder", title: "Mission Builder", defaultExpanded: true },
    { key: "progress", title: "Fortschritt", defaultExpanded: true },
    { key: "agent-chain", title: "Agenten-Kette", defaultExpanded: false },
  ],
  agents: [
    { key: "governor-7", title: "Governor-7", defaultExpanded: true },
    { key: "conversations", title: "Conversations", defaultExpanded: false },
    { key: "chat-graph", title: "Chat Graph", defaultExpanded: false },
  ],
  revenue: [
    { key: "revenue-modules", title: "Revenue Modules", defaultExpanded: true },
    { key: "influencer-factory", title: "Influencer Factory", defaultExpanded: false },
    { key: "publishing-queue", title: "Publishing Queue", defaultExpanded: false },
  ],
  more: [
    { key: "decision-center", title: "Decision Center", defaultExpanded: true },
    { key: "knowledge-explorer", title: "Knowledge Explorer", defaultExpanded: false },
    { key: "settings", title: "Einstellungen", defaultExpanded: false },
  ],
};

/**
 * Schaltet eine Sektion in der Liste der erweiterten Keys um.
 * Gibt immutabel eine neue Liste zurueck (Original unveraendert).
 */
export function toggleSection(expandedKeys: readonly string[], key: string): string[] {
  if (expandedKeys.includes(key)) {
    return expandedKeys.filter((expandedKey) => expandedKey !== key);
  }
  return [...expandedKeys, key];
}

/** Prueft, ob eine Sektion in der Liste der erweiterten Keys enthalten ist. */
export function isSectionExpanded(expandedKeys: readonly string[], key: string): boolean {
  return expandedKeys.includes(key);
}

/** Liefert den deutschen Titel einer Sektion (Fallback: Key selbst). */
export function designCSectionLabel(tabKey: string, sectionKey: string): string {
  if (!isDesignCTabKey(tabKey)) return sectionKey;
  const section = DESIGN_C_SECTIONS[tabKey].find((entry) => entry.key === sectionKey);
  return section ? section.title : sectionKey;
}

export type DesignCValidation = { ok: true } | { ok: false; error: string };

/**
 * Prueft die kanonischen Tabs: exakt 5 Tabs, eindeutige Keys und Routen,
 * alle Routen nicht-leer. Gibt { ok: true } oder { ok: false, error } zurueck.
 */
export function validateDesignCTabs(tabs: readonly DesignCTab[] = DESIGN_C_TABS): DesignCValidation {
  if (tabs.length !== 5) {
    return { ok: false, error: `Design C braucht exakt 5 Tabs, gefunden: ${tabs.length}.` };
  }
  const keys = new Set<string>();
  const routes = new Set<string>();
  for (const tab of tabs) {
    if (!tab.key || tab.key.trim() === "") {
      return { ok: false, error: "Tab-Key darf nicht leer sein." };
    }
    if (keys.has(tab.key)) {
      return { ok: false, error: `Doppelter Tab-Key: ${tab.key}.` };
    }
    keys.add(tab.key);
    if (!tab.route || tab.route.trim() === "") {
      return { ok: false, error: `Route des Tabs "${tab.key}" darf nicht leer sein.` };
    }
    if (routes.has(tab.route)) {
      return { ok: false, error: `Doppelte Route: ${tab.route}.` };
    }
    routes.add(tab.route);
  }
  return { ok: true };
}

