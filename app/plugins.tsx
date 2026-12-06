/**
 * Sprint 183 — Plugins-Screen: useColors durch Glass-Tokens ersetzt. Logik unveraendert.
 */
import { useGlassTheme, type RuntimeGlassTheme } from "@/lib/design/future-glass-runtime";
import { useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Link } from "expo-router";

import { useStudioSettings } from "@/lib/studio-settings";
import { trpc } from "@/lib/trpc";
import { DrawerBodyText, DrawerCard, DrawerCardTitle, DrawerScreen } from "@/components/responsive/drawer-screen";

/**
 * Sprint 132 — "Plugins"-Tab (Drawer): Anschluss-Status aller Integratio-
 * nen — AI-Provider (lokal + Cloud), Workspace-Service, GitHub-Token.
 * Alles live aus den gespeicherten Studio-Einstellungen, keine Secrets im
 * Klartext (nur booleans). Verwaltung bleibt im Einstellungs-Screen.
 */
export default function PluginsScreen() {
  const glass = useGlassTheme();
  const styles = useMemo(() => createStyles(glass), [glass]);
  const { settings } = useStudioSettings();
  // Server-Wahrheit statt Handpflege: welche Integration ist wirklich bereit?
  const integrations = trpc.integrations.list.useQuery(undefined, { retry: false, refetchInterval: 60_000 });
  const me = trpc.account.me.useQuery(undefined, { retry: false });
  const capabilityCatalog = trpc.capabilityCatalog.list.useQuery(undefined, {
    enabled: me.data?.role === "admin",
    retry: false,
    refetchInterval: 60_000,
  });

  const route = trpc.capabilityCatalog.freeRouteStatus.useQuery(undefined, {
    enabled: me.data?.role === "admin", retry: false, refetchInterval: 60_000,
  });
  const checkRoute = trpc.capabilityCatalog.checkFreeRoute.useMutation({
    onSuccess: () => { void route.refetch(); },
  });
  const routeStatus = route.data?.status;
  const routeLabels = {
    not_configured: "Nicht konfiguriert", invalid_configuration: "Konfiguration ungültig",
    not_checked: "Noch nicht geprüft", verified: "Chat und Werkzeugaufruf verifiziert",
    chat_only: "Chat bestätigt, Werkzeugaufruf nicht bestätigt", unavailable: "Gratis-Route nicht nutzbar",
    stale: "Letzter Nachweis ist veraltet",
  } as const;

  const plugins = [
    {
      key: "workspace",
      title: "Workspace-Service",
      detail: settings.workspaceUrl ? `Verbunden · ${settings.workspaceUrl.replace(/^https?:\/\//, "")}` : "Keine Workspace-URL gesetzt",
      connected: Boolean(settings.workspaceUrl) && settings.hasServiceAccessToken,
      badge: settings.hasServiceAccessToken ? "TOKEN AKTIV" : "TOKEN FEHLT",
    },
    {
      key: "github",
      title: "GitHub Connector",
      detail: settings.hasGitHubToken ? "Token hinterlegt — Repos können direkt im Chat gewählt werden" : "Kein Token — Repository-URL muss manuell eingetippt werden",
      connected: settings.hasGitHubToken,
      badge: settings.hasGitHubToken ? "AKTIV" : "INAKTIV",
    },
    {
      key: "llm",
      title: `AI-Provider · ${settings.provider}`,
      detail: settings.provider === "ollama" || settings.provider === "lmstudio"
        ? `Lokal · ${settings.localProviderEndpoints[settings.provider]}`
        : settings.hasProviderKey
          ? "Cloud-Provider mit API-Key konfiguriert"
          : "Cloud-Provider ohne API-Key",
      connected: settings.provider === "ollama" || settings.provider === "lmstudio" ? true : settings.hasProviderKey,
      badge: settings.provider === "ollama" || settings.provider === "lmstudio" ? "LOKAL" : settings.hasProviderKey ? "CLOUD" : "KEY FEHLT",
    },
  ];

  return (
    <DrawerScreen kicker="INTEGRATIONEN" title="Plugins">
      <DrawerCard accent={`${glass.glassPalette.cyan}55`}>
        <DrawerCardTitle>Anschlüsse des Control Centers</DrawerCardTitle>
        <DrawerBodyText>Status aller Integrationen auf einen Blick. Tokens werden verschlüsselt gespeichert und nie im Klartext angezeigt.</DrawerBodyText>
      </DrawerCard>

      {plugins.map((plugin) => (
        <View key={plugin.key} style={[styles.pluginCard, { borderColor: plugin.connected ? `${glass.glassPalette.green}55` : `${glass.glassPalette.amber}55` }]}>
          <View style={styles.pluginHeader}>
            <Text style={styles.pluginTitle}>{plugin.title}</Text>
            <View style={[styles.badge, { backgroundColor: plugin.connected ? `${glass.glassPalette.green}22` : `${glass.glassPalette.amber}22`, borderColor: plugin.connected ? glass.glassPalette.green : glass.glassPalette.amber }]}>
              <Text style={[styles.badgeText, { color: plugin.connected ? glass.glassPalette.green : glass.glassPalette.amber }]}>{plugin.badge}</Text>
            </View>
          </View>
          <Text style={styles.pluginDetail} numberOfLines={2}>{plugin.detail}</Text>
        </View>
      ))}

      <DrawerCard accent={`${glass.glassPalette.cyan}55`}>
        <DrawerCardTitle>Server-Integrationen</DrawerCardTitle>
        <DrawerBodyText>
          {integrations.data?.summary ?? "Status wird geladen …"}
        </DrawerBodyText>
        <DrawerBodyText>
          Bereit heisst: alle Pflichtvariablen sind gesetzt. Was fehlt, steht als Variablenname dabei — nie der Wert.
        </DrawerBodyText>
      </DrawerCard>

      {(integrations.data?.statuses ?? []).map((entry) => {
        const ready = entry.readiness === "ready";
        const partial = entry.readiness === "partial";
        const tone = ready ? glass.glassPalette.green : partial ? glass.glassPalette.amber : glass.glassPalette.magenta;
        return (
          <View key={entry.key} style={[styles.pluginCard, { borderColor: `${tone}55` }]}>
            <View style={styles.pluginHeader}>
              <Text style={styles.pluginTitle}>{entry.label}</Text>
              <View style={[styles.badge, { backgroundColor: `${tone}22`, borderColor: tone }]}>
                <Text style={[styles.badgeText, { color: tone }]}>{entry.readinessLabel}</Text>
              </View>
            </View>
            <Text style={styles.pluginDetail}>
              {entry.missingEnv.length > 0 ? `Fehlt: ${entry.missingEnv.join(", ")}` : "Alle Pflichtangaben gesetzt"}
            </Text>
          </View>
        );
      })}

      {me.data?.role === "admin" ? (
        <>
          <DrawerCard accent={`${glass.glassPalette.cyan}55`}>
            <DrawerCardTitle>Free Route Hunter</DrawerCardTitle>
            <DrawerBodyText>{routeStatus ? routeLabels[routeStatus] : route.isError ? "Status nicht erreichbar." : "Status wird geladen …"}</DrawerBodyText>
            {route.data?.checkedAt ? <DrawerBodyText>Letzte Prüfung: {new Date(route.data.checkedAt).toLocaleString("de-DE")}</DrawerBodyText> : null}
            <DrawerBodyText>Die Prüfung schickt nur einen synthetischen Test. Sie ändert keine produktive Routenwahl.</DrawerBodyText>
            {routeStatus && routeStatus !== "not_configured" && routeStatus !== "invalid_configuration" ? (
              <Pressable accessibilityRole="button" disabled={checkRoute.isPending} onPress={() => checkRoute.mutate()} style={styles.probeButton}>
                <Text style={styles.hintLink}>{checkRoute.isPending ? "Prüfung läuft …" : "Gratis-Route prüfen"}</Text>
              </Pressable>
            ) : null}
            {checkRoute.isError ? <DrawerBodyText>Prüfung konnte nicht gestartet werden.</DrawerBodyText> : null}
          </DrawerCard>
          <DrawerCard accent={`${glass.glassPalette.cyan}55`}>
            <DrawerCardTitle>Capability-Katalog · Administrator</DrawerCardTitle>
            <DrawerBodyText>
              {capabilityCatalog.data
                ? `${capabilityCatalog.data.summary.total} Einträge · ${capabilityCatalog.data.summary.configured} konfiguriert/verfügbar · ${capabilityCatalog.data.summary.partial} teilweise · ${capabilityCatalog.data.summary.notConfigured} nicht konfiguriert`
                : capabilityCatalog.isLoading ? "Capability-Inventar wird geladen …" : "Capability-Inventar nicht erreichbar."}
            </DrawerBodyText>
            <DrawerBodyText>
              Konfiguration ist kein Live-Test. Gesundheitsstatus wird erst nach einem echten Provider-Probe als verifiziert angezeigt.
            </DrawerBodyText>
          </DrawerCard>
          {(capabilityCatalog.data?.capabilities ?? []).map((entry) => {
            const configured = entry.configuration === "configured" || entry.configuration === "available";
            const partial = entry.configuration === "partial";
            const tone = configured ? glass.glassPalette.green : partial ? glass.glassPalette.amber : glass.glassPalette.magenta;
            return (
              <View key={entry.id} style={[styles.pluginCard, { borderColor: `${tone}55` }]}>
                <View style={styles.pluginHeader}>
                  <Text style={styles.pluginTitle}>{entry.name}</Text>
                  <View style={[styles.badge, { backgroundColor: `${tone}22`, borderColor: tone }]}>
                    <Text style={[styles.badgeText, { color: tone }]}>{entry.configuration}</Text>
                  </View>
                </View>
                <Text style={styles.pluginDetail}>{entry.category.toUpperCase()} · Health: nicht geprüft</Text>
                <Text style={styles.pluginDetail}>
                  {entry.missingEnv.length > 0 ? `Fehlt: ${entry.missingEnv.join(", ")}` : entry.configuration === "available" ? "Im Code verfügbar; Live-Erreichbarkeit noch nicht geprüft." : "Konfigurationsslots vorhanden; Live-Authentifizierung noch nicht geprüft."}
                </Text>
                <Text style={styles.pluginDetail}>{entry.capabilities.join(" · ")}</Text>
              </View>
            );
          })}
        </>
      ) : null}

      <Text style={styles.hint}>
        Verwaltung: <Link href="/settings" style={styles.hintLink}>Agenteneinstellungen</Link> · Neue Anschlüsse (MCP-Transporte) sind im Admin-Bereich konfiguriert.
      </Text>
    </DrawerScreen>
  );
}

function createStyles(glass: RuntimeGlassTheme) {
  return StyleSheet.create({
    pluginCard: { backgroundColor: glass.glassDepth.glass, borderRadius: 14, borderWidth: 1, marginBottom: 10, padding: 14 },
    pluginHeader: { alignItems: "flex-start", flexDirection: "row", gap: 8 },
    pluginTitle: { color: glass.glassSurface.textPrimary, flex: 1, fontSize: 13, fontWeight: "800" },
    badge: { borderRadius: 8, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 2 },
    badgeText: { fontSize: 9, fontWeight: "800", letterSpacing: 0.4 },
    pluginDetail: { color: glass.glassSurface.textSecondary, fontSize: 11, lineHeight: 16, marginTop: 6 },
    hint: { color: glass.glassSurface.textSecondary, fontSize: 10, lineHeight: 15, marginTop: 8 },
    probeButton: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start", paddingHorizontal: 8 },
    hintLink: { color: glass.glassPalette.cyan, fontWeight: "700" },
  });
}
