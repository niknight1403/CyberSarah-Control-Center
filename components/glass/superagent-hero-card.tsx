/**
 * SuperagentHeroCard (Sprint 168) — die visuell staerkste Karte des
 * Dashboards (Referenz §13): AI-Core mit Ringen/Partikeln, LIVE-Chip nur
 * bei ECHTEM aktiven Status, "Öffnen"-CTA. Keine erfundenen Zustaende.
 */

import React, { useId, useMemo, useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import Svg, { Circle, Defs, Ellipse, Line, RadialGradient, Stop } from "react-native-svg";
import { router } from "expo-router";

import { AiCore } from "@/components/glass/ai-core";
import { GlassCard, GlowButton, StatusChip } from "@/components/glass/glass-primitives";
import { superAgentStatusCopy, type SuperAgentStatus } from "@/lib/dashboard-view-model";
import { useGlassTheme, type RuntimeGlassTheme } from "@/lib/design/future-glass-runtime";
import { type AiCoreState, type GlassAccent } from "@/lib/design/future-glass";

const STATUS_TO_ACCENT: Record<SuperAgentStatus, GlassAccent> = {
  active: "green",
  ready: "cyan",
  paused: "amber",
  unconfigured: "purple",
  offline: "red",
  error: "red",
};

const STATUS_TO_CORE: Record<SuperAgentStatus, AiCoreState> = {
  active: "executing",
  ready: "idle",
  paused: "idle",
  unconfigured: "idle",
  offline: "warning",
  error: "error",
};

/** Static orbital frame; AiCore itself honors the shared motion policy. */
function OrbitalArtwork({
  accent,
  size,
  state,
  glass,
}: {
  accent: GlassAccent;
  size: number;
  state: AiCoreState;
  glass: RuntimeGlassTheme;
}) {
  const gradient = `superagent-orbit-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const light = glass.glassPalette[accent];

  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={stylesForArtwork(size)}
    >
      <Svg width={size} height={size} viewBox="0 0 160 160" style={StyleSheet.absoluteFill}>
        <Defs>
          <RadialGradient id={gradient} cx="50%" cy="50%" rx="50%" ry="50%">
            <Stop offset="0" stopColor={light} stopOpacity={0.24} />
            <Stop offset="0.57" stopColor={light} stopOpacity={0.08} />
            <Stop offset="1" stopColor={light} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx="80" cy="80" r="79" fill={`url(#${gradient})`} />
        <Circle cx="80" cy="80" r="74" fill="none" stroke={glass.accentAlpha(accent, 0.3)} strokeDasharray="1 5" />
        <Circle cx="80" cy="80" r="63" fill="none" stroke={glass.accentAlpha(accent, 0.23)} />
        <Line x1="11" y1="80" x2="149" y2="80" stroke={glass.accentAlpha(accent, 0.16)} />
        <Line x1="80" y1="11" x2="80" y2="149" stroke={glass.accentAlpha(accent, 0.16)} />
        <Ellipse cx="80" cy="80" rx="72" ry="35" rotation="-28" origin="80, 80" fill="none" stroke={glass.accentAlpha(accent, 0.64)} />
        <Ellipse cx="80" cy="80" rx="66" ry="30" rotation="34" origin="80, 80" fill="none" stroke={glass.accentAlpha("purple", 0.42)} />
        <Circle cx="135" cy="43" r="4" fill={glass.accentAlpha(accent, 0.25)} />
        <Circle cx="135" cy="43" r="2" fill={light} />
        <Circle cx="29" cy="113" r="2.5" fill={glass.glassPalette.purple} />
        <Circle cx="119" cy="131" r="1.5" fill={glass.glassSurface.textSecondary} />
      </Svg>
      <AiCore size={Math.round(size * 0.53)} state={state} />
    </View>
  );
}

function stylesForArtwork(size: number) {
  return { width: size, height: size, alignSelf: "center", alignItems: "center", justifyContent: "center", flexShrink: 0 } as const;
}

export function SuperagentHeroCard({
  status,
  name,
  detail,
  onRetry,
}: {
  status: SuperAgentStatus;
  name: string;
  detail: string;
  onRetry?: () => void;
}) {
  const glass = useGlassTheme();
  const styles = useMemo(() => createStyles(glass), [glass]);
  const accent = STATUS_TO_ACCENT[status];
  const isLive = status === "active";
  const canOpen = status !== "offline";
  const { fontScale } = useWindowDimensions();
  const [contentWidth, setContentWidth] = useState(0);
  const stack = contentWidth < 276 || fontScale >= 1.3;
  const artSize = contentWidth >= 440 ? 154 : contentWidth >= 330 ? 120 : 98;
  const handleLayout = (event: LayoutChangeEvent) => {
    setContentWidth(Math.round(event.nativeEvent.layout.width));
  };

  return (
    <GlassCard accent={accent} glow={isLive ? 2 : 1} elevated style={styles.card}>
      <View onLayout={handleLayout} style={[styles.row, stack ? styles.stacked : null]}>
        <View style={[styles.textWrap, stack ? styles.stackedText : null]}>
          <Text style={[styles.eyebrow, { color: glass.glassPalette[accent] }]}>AGENTENSTUDIO</Text>
          <Text accessibilityRole="header" style={styles.title}>{name}</Text>
          {detail ? <Text style={styles.detail}>{detail}</Text> : null}
          <StatusChip label={isLive ? "LIVE · AKTIV" : superAgentStatusCopy[status]} accent={accent} live={isLive} />
        </View>
        <OrbitalArtwork accent={accent} size={artSize} state={STATUS_TO_CORE[status]} glass={glass} />
      </View>
      <View style={[styles.actionRail, { borderTopColor: glass.accentAlpha(accent, 0.2) }]}>
        <GlowButton
          label={status === "offline" ? "Erneut versuchen" : "Agentenstudio öffnen"}
          accent={accent}
          variant="primary"
          onPress={() => (status === "offline" && onRetry ? onRetry() : router.push("/superagent" as never))}
          disabled={!canOpen && !onRetry}
        />
      </View>
    </GlassCard>
  );
}

const createStyles = (glass: RuntimeGlassTheme) => StyleSheet.create({
  card: { gap: glass.glassSpacing.md },
  row: { flexDirection: "row", gap: glass.glassSpacing.sm, alignItems: "center" },
  stacked: { flexDirection: "column", alignItems: "stretch" },
  textWrap: { flex: 1, minWidth: 0, gap: glass.glassSpacing.sm },
  stackedText: { flex: 0 },
  eyebrow: { ...glass.glassType.caption, fontSize: 10, fontWeight: "800", letterSpacing: 1.8 },
  title: { ...glass.glassType.headline, color: glass.glassSurface.textPrimary, fontSize: 23, lineHeight: 28 },
  detail: { color: glass.glassSurface.textSecondary, fontSize: 14, lineHeight: 20 },
  actionRail: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: glass.glassSpacing.md },
});
