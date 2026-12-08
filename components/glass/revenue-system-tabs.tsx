import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";

import type { GlassAccent } from "@/lib/design/future-glass";
import { useGlassTheme, type RuntimeGlassTheme } from "@/lib/design/future-glass-runtime";
import { revenueSystemCellWidth, revenueSystemColumns } from "@/lib/revenue-system-tabs";

export type RevenueSystemItem<K extends string> = {
  key: K;
  label: string;
  icon: string;
  accent: GlassAccent;
};

export function RevenueSystemTabs<K extends string>({
  items, selected, onSelect,
}: {
  items: readonly RevenueSystemItem<K>[];
  selected: K;
  onSelect: (key: K) => void;
}) {
  const glass = useGlassTheme();
  const styles = useMemo(() => createStyles(glass), [glass]);
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const cellWidth = revenueSystemCellWidth(width, revenueSystemColumns(width, fontScale));

  return (
    <View style={styles.shell} testID="revenue-system-selector">
      <Text style={styles.kicker}>SYSTEMWECHSEL</Text>
      <View
        accessibilityRole="tablist"
        accessibilityLabel="Revenue-OS-Systeme"
        style={styles.grid}
        onLayout={({ nativeEvent }) => setWidth(Math.floor(nativeEvent.layout.width))}
      >
        {items.map((item) => {
          const active = selected === item.key;
          return (
            <Pressable
              key={item.key}
              testID={`revenue-tab-${item.key}`}
              accessibilityLabel={item.label}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              aria-selected={active}
              onPress={() => onSelect(item.key)}
              style={({ pressed }) => [
                styles.tab, { width: cellWidth ?? "100%" },
                active && {
                  borderColor: glass.glassPalette[item.accent],
                  backgroundColor: glass.accentAlpha(item.accent, 0.16),
                },
                pressed && styles.pressed,
              ]}
            >
              <View
                accessible={false}
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
                style={[styles.iconBox, { backgroundColor: glass.accentAlpha(item.accent, active ? 0.24 : 0.09) }]}
              >
                <Text allowFontScaling={false} style={[styles.icon, { color: glass.glassPalette[item.accent] }]}>{item.icon}</Text>
              </View>
              <Text style={[styles.label, active && styles.activeLabel]}>{item.label}</Text>
              {active ? <Text style={styles.selectedMark} allowFontScaling={false} accessible={false} importantForAccessibility="no" accessibilityElementsHidden>✓</Text> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function createStyles(glass: RuntimeGlassTheme) {
  return StyleSheet.create({
    shell: { borderWidth: 1, borderColor: glass.glassSurface.border, borderRadius: 18, backgroundColor: glass.glassSurface.card, padding: 10, gap: 8 },
    kicker: { color: glass.glassSurface.textSecondary, fontWeight: "800", letterSpacing: 1.25, fontSize: 11 },
    grid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    tab: { position: "relative", flexDirection: "row", alignItems: "center", gap: 7, minHeight: 57, paddingVertical: 9, paddingHorizontal: 8, backgroundColor: glass.glassSurface.background, borderWidth: 1, borderColor: glass.glassSurface.border, borderRadius: 12 },
    pressed: { opacity: 0.86 },
    iconBox: { borderRadius: 8, alignItems: "center", justifyContent: "center", width: 25, height: 25 },
    icon: { fontWeight: "800", fontSize: 15 },
    label: { flex: 1, minWidth: 0, color: glass.glassSurface.textSecondary, fontWeight: "700", fontSize: 12 },
    activeLabel: { color: glass.glassSurface.textPrimary, fontWeight: "900" },
    selectedMark: { position: "absolute", right: 4, top: 0, color: glass.glassSurface.textPrimary, fontSize: 11, fontWeight: "900" },
  });
}
