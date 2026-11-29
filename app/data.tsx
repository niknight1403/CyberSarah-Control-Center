import { useNow } from "@/hooks/use-now";
/**
 * Sprint 183 — Daten-Hub-Screen: useColors durch Glass-Tokens ersetzt. Logik unveraendert.
 */
import { useGlassTheme, type RuntimeGlassTheme } from "@/lib/design/future-glass-runtime";
import { useMemo } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { trpc } from "@/lib/trpc";
import { DrawerBodyText, DrawerCard, DrawerCardTitle, DrawerScreen } from "@/components/responsive/drawer-screen";

/**
 * Sprint 132 — "Daten"-Tab (Drawer): Live-Geschaeftsdaten des Daten-Hubs.
 * Revenue (Stripe) und Systemstatus — derselbe
 * protected-Snapshot, den auch das Dashboard nutzt, hier als flache,
 * gut lesbare Uebersicht.
 */
export default function DataScreen() {
  const glass = useGlassTheme();
  const styles = useMemo(() => createStyles(glass), [glass]);
  // Sprint 172: Fallback-Zeit ueber die Tick-Uhr statt Date.now() im Render.
  const nowMs = useNow();
  const dashboardQuery = trpc.dataHub.dashboard.useQuery(undefined, { retry: false, refetchInterval: 60_000 });

  const revenue = dashboardQuery.data?.revenue;

  return (
    <DrawerScreen kicker="DATEN-HUB" title="Daten">
      {dashboardQuery.isLoading ? (
        <View style={styles.centerRow}><ActivityIndicator color={glass.glassPalette.cyan} /><Text style={styles.muted}>Live-Daten werden synchronisiert …</Text></View>
      ) : dashboardQuery.isError ? (
        <DrawerCard accent={`${glass.glassPalette.cyan}66`}>
          <DrawerCardTitle>Daten-Hub nicht verfügbar</DrawerCardTitle>
          <DrawerBodyText>Melde dich an, um die Live-Geschäftsdaten zu sehen — derselbe Schutz wie im Dashboard.</DrawerBodyText>
        </DrawerCard>
      ) : (
        <>
          <DrawerCard accent={`${glass.glassPalette.cyan}55`}>
            <DrawerCardTitle>Revenue (Stripe)</DrawerCardTitle>
            {revenue && revenue.status === "ok" ? (
              <>
                <Text style={styles.value}>{revenue.totalBalanceEur.toLocaleString("de-DE", { style: "currency", currency: "EUR" })}</Text>
                <Text style={styles.meta}>Zahlungen (24 h): {revenue.revenueLast24hEur.toLocaleString("de-DE", { style: "currency", currency: "EUR" })}</Text>
                <Text style={styles.meta}>Aktive Abonnements: {revenue.activeSubscriptions}</Text>
              </>
            ) : (
              <DrawerBodyText>{revenue?.status === "not-configured" ? "Stripe ist nicht konfiguriert (STRIPE_SECRET_KEY fehlt) — der Superagent kann das beim Deploy nachziehen." : "Revenue-Daten derzeit nicht abrufbar."}</DrawerBodyText>
            )}
          </DrawerCard>

          <DrawerCard accent={`${glass.glassPalette.cyan}55`}>
            <DrawerCardTitle>System</DrawerCardTitle>
            <Text style={styles.meta}>Snapshot von {new Date(dashboardQuery.data?.system.generatedAt ?? nowMs).toLocaleTimeString("de-DE")}</Text>
            {(dashboardQuery.data?.system.recentErrors ?? []).length === 0 ? (
              <Text style={[styles.meta, { color: glass.glassPalette.green }]}>Keine Fehler in den letzten Logs.</Text>
            ) : (
              (dashboardQuery.data?.system.recentErrors ?? []).map((message, index) => (
                <Text key={index} style={[styles.meta, { color: glass.glassPalette.cyan }]} numberOfLines={2}>• {message}</Text>
              ))
            )}
          </DrawerCard>
        </>
      )}
    </DrawerScreen>
  );
}

function createStyles(glass: RuntimeGlassTheme) {
  return StyleSheet.create({
    centerRow: { alignItems: "center", flexDirection: "row", gap: 10, paddingVertical: 12 },
    muted: { color: glass.glassSurface.textSecondary, fontSize: 12 },
    value: { color: glass.glassSurface.textPrimary, fontSize: 22, fontWeight: "900", marginBottom: 4 },
    meta: { color: glass.glassSurface.textSecondary, fontSize: 11, lineHeight: 17, marginTop: 3 },

  });
}
