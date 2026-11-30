/**
 * Tests fuer Design C Logik (lib/design-c-logic.ts).
 * Nur Logik-Tests — keine Komponenten-Tests (react-native ist in Vitest
 * auf einen Stub gemappt, Komponenten-Tests sind nicht moeglich).
 */
import { describe, expect, it } from "vitest";
import {
  DESIGN_C_SECTIONS,
  DESIGN_C_TABS,
  DESIGN_C_TOKENS,
  countDesignCTabs,
  designCSectionLabel,
  getDesignCTab,
  isDesignCTabKey,
  isSectionExpanded,
  toggleSection,
  validateDesignCTabs,
} from "../lib/design-c-logic";
import type { DesignCTab } from "../lib/design-c-logic";

describe("DESIGN_C_TOKENS", () => {
  it("nutzt exakt die OLED-Dark-Farben", () => {
    expect(DESIGN_C_TOKENS.background).toBe("#09090B");
    expect(DESIGN_C_TOKENS.card).toBe("#121215");
    expect(DESIGN_C_TOKENS.border).toBe("#27272A");
    expect(DESIGN_C_TOKENS.textPrimary).toBe("#FAFAFA");
    expect(DESIGN_C_TOKENS.textSecondary).toBe("#A1A1AA");
    expect(DESIGN_C_TOKENS.textMuted).toBe("#71717A");
    expect(DESIGN_C_TOKENS.accent).toBe("#FFFFFF");
  });
});

describe("DESIGN_C_TABS", () => {
  it("hat exakt 5 Tabs mit den Labels Home/Missionen/Agenten/Revenue/Mehr", () => {
    expect(DESIGN_C_TABS).toHaveLength(5);
    expect(DESIGN_C_TABS.map((tab) => tab.label)).toEqual([
      "Home",
      "Missionen",
      "Agenten",
      "Revenue",
      "Mehr",
    ]);
  });

  it("mappt die Tabs auf die kanonischen Routen", () => {
    expect(DESIGN_C_TABS.map((tab) => tab.route)).toEqual([
      "dashboard",
      "revenue-os",
      "agent",
      "business",
      "account",
    ]);
  });

  it("hat eindeutige Keys und Routen", () => {
    expect(new Set(DESIGN_C_TABS.map((tab) => tab.key)).size).toBe(5);
    expect(new Set(DESIGN_C_TABS.map((tab) => tab.route)).size).toBe(5);
  });

  it("countDesignCTabs liefert 5", () => {
    expect(countDesignCTabs()).toBe(5);
  });

  it("isDesignCTabKey erkennt gueltige und ungueltige Keys", () => {
    expect(isDesignCTabKey("home")).toBe(true);
    expect(isDesignCTabKey("revenue")).toBe(true);
    expect(isDesignCTabKey("unbekannt")).toBe(false);
    expect(isDesignCTabKey("")).toBe(false);
  });

  it("getDesignCTab liefert die Definition oder undefined", () => {
    expect(getDesignCTab("agents")).toEqual({
      key: "agents",
      label: "Agenten",
      route: "agent",
      icon: "sparkles",
    });
    expect(getDesignCTab("unbekannt")).toBeUndefined();
  });
});

describe("toggleSection / isSectionExpanded", () => {
  it("klappt eine Sektion auf und wieder zu (immutabel)", () => {
    const initial: string[] = [];
    const opened = toggleSection(initial, "governor-status");
    expect(opened).toEqual(["governor-status"]);
    expect(initial).toEqual([]);
    expect(isSectionExpanded(opened, "governor-status")).toBe(true);

    const closed = toggleSection(opened, "governor-status");
    expect(closed).toEqual([]);
    expect(opened).toEqual(["governor-status"]);
    expect(isSectionExpanded(closed, "governor-status")).toBe(false);
  });

  it("haelt mehrere offene Sektionen gleichzeitig", () => {
    const opened = toggleSection(toggleSection([], "a"), "b");
    expect(opened).toEqual(["a", "b"]);
    expect(isSectionExpanded(opened, "a")).toBe(true);
    expect(isSectionExpanded(opened, "b")).toBe(true);
    expect(isSectionExpanded(opened, "c")).toBe(false);
  });
});

describe("DESIGN_C_SECTIONS", () => {
  it("hat fuer alle 5 Tabs mindestens eine Sektion", () => {
    for (const tab of DESIGN_C_TABS) {
      const sections = DESIGN_C_SECTIONS[tab.key];
      expect(sections, `Sektionen fuer Tab ${tab.key}`).toBeDefined();
      expect(sections.length).toBeGreaterThanOrEqual(1);
      for (const section of sections) {
        expect(section.key.trim()).not.toBe("");
        expect(section.title.trim()).not.toBe("");
        expect(typeof section.defaultExpanded).toBe("boolean");
      }
    }
  });

  it("designCSectionLabel liefert den deutschen Titel", () => {
    expect(designCSectionLabel("home", "governor-status")).toBe("Governor-Status");
    expect(designCSectionLabel("home", "unbekannt")).toBe("unbekannt");
    expect(designCSectionLabel("unbekannt", "governor-status")).toBe("governor-status");
  });
});

describe("validateDesignCTabs", () => {
  it("ist fuer die kanonische Liste ok", () => {
    expect(validateDesignCTabs()).toEqual({ ok: true });
  });

  it("meldet Fehler bei falscher Anzahl", () => {
    const result = validateDesignCTabs(DESIGN_C_TABS.slice(0, 4));
    expect(result.ok).toBe(false);
  });

  it("meldet Fehler bei doppeltem Key", () => {
    const manipulated: DesignCTab[] = DESIGN_C_TABS.map((tab, index) =>
      index === 1 ? { ...tab, key: DESIGN_C_TABS[0].key } : tab,
    );
    const result = validateDesignCTabs(manipulated);
    expect(result.ok).toBe(false);
  });

  it("meldet Fehler bei doppelter Route", () => {
    const manipulated: DesignCTab[] = DESIGN_C_TABS.map((tab, index) =>
      index === 1 ? { ...tab, route: DESIGN_C_TABS[0].route } : tab,
    );
    const result = validateDesignCTabs(manipulated);
    expect(result.ok).toBe(false);
  });

  it("meldet Fehler bei leerer Route", () => {
    const manipulated: DesignCTab[] = DESIGN_C_TABS.map((tab, index) =>
      index === 0 ? { ...tab, route: "" } : tab,
    );
    const result = validateDesignCTabs(manipulated);
    expect(result.ok).toBe(false);
  });
});
