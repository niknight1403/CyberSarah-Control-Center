/**
 * CyberSarah OS v5 — Design C Primitives (OLED-Dark, eigenstaendig).
 *
 * Diese Komponenten nutzen AUSSCHLIESSLICH die DESIGN_C_TOKENS-Farben
 * (keine Glass-Komponenten, keine future-glass-Imports): Design C ist
 * eine eigenstaendige Linie mit 1px-Rahmen und flachen Karten.
 */
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ReactNode } from "react";
import { DESIGN_C_TOKENS } from "../../lib/design-c-logic";

const styles = StyleSheet.create({
  card: {
    backgroundColor: DESIGN_C_TOKENS.card,
    borderWidth: 1,
    borderColor: DESIGN_C_TOKENS.border,
    borderRadius: 12,
    padding: 12,
  },
  title: {
    color: DESIGN_C_TOKENS.textPrimary,
    fontSize: 16,
    fontWeight: "600",
  },
  text: {
    color: DESIGN_C_TOKENS.textSecondary,
    fontSize: 14,
  },
  muted: {
    color: DESIGN_C_TOKENS.textMuted,
    fontSize: 13,
  },
  section: {
    backgroundColor: DESIGN_C_TOKENS.card,
    borderWidth: 1,
    borderColor: DESIGN_C_TOKENS.border,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: {
    color: DESIGN_C_TOKENS.textPrimary,
    fontSize: 15,
    fontWeight: "600",
  },
  chevron: {
    color: DESIGN_C_TOKENS.textSecondary,
    fontSize: 14,
  },
  sectionBody: {
    marginTop: 8,
  },
});

/** Flache Karte mit 1px-Rahmen (Design C). */
export function DesignCCard({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

/** Primarer Titel (textPrimary). */
export function DesignCTitle({ children }: { children: ReactNode }) {
  return <Text style={styles.title}>{children}</Text>;
}

/** Sekundaerer Text (textSecondary). */
export function DesignCText({ children }: { children: ReactNode }) {
  return <Text style={styles.text}>{children}</Text>;
}

/** Gedämpfter Text (textMuted). */
export function DesignCMutedText({ children }: { children: ReactNode }) {
  return <Text style={styles.muted}>{children}</Text>;
}

export type DesignCSectionProps = {
  title: string;
  children: ReactNode;
  /** Anfangszustand; Standard: eingeklappt. */
  defaultExpanded?: boolean;
};

/**
 * Einklappbare Sektion: Pressable-Header mit Titel und Chevron-Text
 * ('▾' offen / '▸' geschlossen), Body wird ein-/ausgeblendet.
 */
export function DesignCSection({ title, children, defaultExpanded = false }: DesignCSectionProps) {
  const [expanded, setExpanded] = useState<boolean>(defaultExpanded);
  return (
    <View style={styles.section}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={title}
        onPress={() => setExpanded((previous) => !previous)}
      >
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{title}</Text>
          <Text style={styles.chevron}>{expanded ? "▾" : "▸"}</Text>
        </View>
      </Pressable>
      {expanded ? <View style={styles.sectionBody}>{children}</View> : null}
    </View>
  );
}
