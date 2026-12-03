import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { ScreenContainer } from "@/components/screen-container";
import { GlassBackdrop } from "@/components/glass/glass-backdrop";
import { GlassCard, StatusChip } from "@/components/glass/glass-primitives";
import { NavDrawer, NavDrawerButton, useNavDrawer } from "@/components/responsive/nav-drawer";
import { glassPalette, glassSurface } from "@/lib/design/future-glass";
import { ROLE_CHANGE_MESSAGES, USER_QUERY_LIMITS } from "@/lib/role-management-logic";
import { trpc } from "@/lib/trpc";

/**
 * Block 2 (Multi-Tenancy) — Rollenverwaltung im Dashboard.
 *
 * Zeigt alle Konten mit Rolle, laesst Admins hoch- und herabstufen und
 * protokolliert jede Aenderung. Die Regeln (letzter Administrator,
 * Selbst-Degradierung) entscheidet der Server; dieser Screen zeigt nur die
 * ehrliche Antwort. Nicht-Administratoren sehen den Hinweis statt der Liste.
 */
export default function AdminUsersScreen() {
  const drawer = useNavDrawer();
  const styles = useMemo(() => createStyles(), []);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [feedback, setFeedback] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);

  const me = trpc.account.me.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const isAdmin = me.data?.role === "admin";

  const summary = trpc.adminUsers.summary.useQuery(undefined, { enabled: isAdmin, retry: false });
  const list = trpc.adminUsers.list.useQuery(
    { search: search.trim() || undefined, page, pageSize: 25 },
    { enabled: isAdmin, retry: false, refetchInterval: 60_000 },
  );
  const changes = trpc.adminUsers.recentChanges.useQuery(
    { limit: 10 },
    { enabled: isAdmin, retry: false },
  );

  const setRole = trpc.adminUsers.setRole.useMutation({
    onSuccess: (result) => {
      setFeedback({
        tone: "ok",
        text: `${result.user.email ?? result.user.openId}: jetzt ${result.user.roleLabel}. Administratoren: ${result.adminCountAfter}.`,
      });
      void list.refetch();
      void summary.refetch();
      void changes.refetch();
    },
    onError: (error) => setFeedback({ tone: "warn", text: error.message }),
  });

  const busyId = setRole.isPending ? setRole.variables?.userId : undefined;

  return (
    <ScreenContainer>
      <GlassBackdrop accent="purple">
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={styles.headerRow}>
            <NavDrawerButton onPress={drawer.open} />
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Rollen & Zugriff</Text>
              <Text style={styles.subtitle}>Wer darf verwalten, wer nur nutzen.</Text>
            </View>
          </View>

          {!isAdmin ? (
            <GlassCard accent="amber">
              <Text style={styles.cardTitle}>Nur für Administratoren</Text>
              <Text style={styles.body}>
                {me.isLoading
                  ? "Zugang wird geprüft …"
                  : "Dieses Konto hat die Rolle „Nutzer“. Rollen lassen sich nur von einem Administrator ändern."}
              </Text>
            </GlassCard>
          ) : (
            <>
              <GlassCard accent="purple">
                <View style={styles.statRow}>
                  <View style={styles.stat}><Text style={styles.statValue}>{summary.data?.total ?? "–"}</Text><Text style={styles.statLabel}>Konten</Text></View>
                  <View style={styles.stat}><Text style={styles.statValue}>{summary.data?.admins ?? "–"}</Text><Text style={styles.statLabel}>Admins</Text></View>
                  <View style={styles.stat}><Text style={styles.statValue}>{summary.data?.users ?? "–"}</Text><Text style={styles.statLabel}>Nutzer</Text></View>
                </View>
                <Text style={styles.hint}>
                  Der letzte Administrator kann nicht herabgestuft werden, und niemand kann sich selbst die Rechte entziehen.
                </Text>
              </GlassCard>

              {feedback ? (
                <GlassCard accent={feedback.tone === "ok" ? "green" : "amber"}>
                  <Text style={styles.body}>{feedback.text}</Text>
                </GlassCard>
              ) : null}

              <GlassCard accent="cyan">
                <TextInput
                  value={search}
                  onChangeText={(text) => {
                    setSearch(text);
                    setPage(1);
                  }}
                  placeholder="Nach E-Mail, Name oder Konto-ID suchen"
                  placeholderTextColor={glassSurface.textMuted}
                  style={styles.input}
                  maxLength={USER_QUERY_LIMITS.maxSearchLength}
                  autoCapitalize="none"
                  autoCorrect={false}
                />

                {list.isLoading ? (
                  <View style={styles.center}><ActivityIndicator color={glassPalette.cyan} /></View>
                ) : list.isError ? (
                  <Text style={styles.warn}>{list.error.message}</Text>
                ) : (list.data?.items.length ?? 0) === 0 ? (
                  <Text style={styles.body}>Kein Konto passt zu „{search}“.</Text>
                ) : (
                  list.data?.items.map((user) => {
                    const isSelf = user.openId === me.data?.openId;
                    const zielRolle = user.role === "admin" ? "user" : "admin";
                    const gesperrt = isSelf || busyId === user.id;
                    return (
                      <View key={user.id} style={styles.userRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.userName} numberOfLines={1}>
                            {user.name ?? user.email ?? user.openId}
                          </Text>
                          <Text style={styles.userMeta} numberOfLines={1}>
                            {user.email ?? "ohne E-Mail"} · seit {user.createdAt.slice(0, 10)}
                            {isSelf ? " · das sind Sie" : ""}
                          </Text>
                        </View>
                        <StatusChip label={user.roleLabel} accent={user.role === "admin" ? "purple" : "blue"} />
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`${user.email ?? user.openId} ${zielRolle === "admin" ? "zum Administrator machen" : "auf Nutzer zurückstufen"}`}
                          disabled={gesperrt}
                          onPress={() =>
                            setRole.mutate({
                              userId: user.id,
                              role: zielRolle,
                              reason: "Rollenverwaltung im Dashboard",
                            })
                          }
                          style={[styles.roleButton, gesperrt && styles.roleButtonDisabled]}
                        >
                          {busyId === user.id ? (
                            <ActivityIndicator size="small" color={glassPalette.cyan} />
                          ) : (
                            <Text style={styles.roleButtonText}>{zielRolle === "admin" ? "Zum Admin" : "Zu Nutzer"}</Text>
                          )}
                        </Pressable>
                      </View>
                    );
                  })
                )}

                <View style={styles.pagerRow}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={page <= 1}
                    onPress={() => setPage((value) => Math.max(1, value - 1))}
                    style={[styles.pagerButton, page <= 1 && styles.roleButtonDisabled]}
                  >
                    <Text style={styles.roleButtonText}>Zurück</Text>
                  </Pressable>
                  <Text style={styles.pagerLabel}>
                    Seite {list.data?.page ?? page} von {Math.max(1, list.data?.totalPages ?? 1)} · {list.data?.total ?? 0} Konten
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    disabled={!list.data?.hasMore}
                    onPress={() => setPage((value) => value + 1)}
                    style={[styles.pagerButton, !list.data?.hasMore && styles.roleButtonDisabled]}
                  >
                    <Text style={styles.roleButtonText}>Weiter</Text>
                  </Pressable>
                </View>
              </GlassCard>

              <GlassCard accent="blue">
                <Text style={styles.cardTitle}>Letzte Änderungen</Text>
                {(changes.data?.items.length ?? 0) === 0 ? (
                  <Text style={styles.body}>Noch keine Rollenänderung protokolliert.</Text>
                ) : (
                  changes.data?.items.map((entry) => (
                    <Text key={entry.id} style={styles.auditRow}>
                      {entry.createdAt.slice(0, 16).replace("T", " ")} · {entry.targetOpenId}: {entry.fromRole} → {entry.toRole}
                      {entry.reason ? ` · ${entry.reason}` : ""}
                    </Text>
                  ))
                )}
              </GlassCard>

              <Text style={styles.hint}>{ROLE_CHANGE_MESSAGES.LAST_ADMIN}</Text>
            </>
          )}
        </ScrollView>
        <NavDrawer {...drawer.drawerProps} />
      </GlassBackdrop>
    </ScreenContainer>
  );
}

function createStyles() {
  return StyleSheet.create({
    content: { padding: 16, gap: 14, paddingBottom: 48 },
    headerRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    title: { fontSize: 24, fontWeight: "700", color: glassSurface.textPrimary },
    subtitle: { fontSize: 13, color: glassSurface.textMuted, marginTop: 2 },
    cardTitle: { fontSize: 16, fontWeight: "700", color: glassSurface.textPrimary, marginBottom: 8 },
    body: { fontSize: 14, color: glassSurface.textSecondary, lineHeight: 20 },
    hint: { fontSize: 12, color: glassSurface.textMuted, lineHeight: 18, marginTop: 4 },
    warn: { fontSize: 13, color: glassPalette.amber, lineHeight: 19 },
    center: { paddingVertical: 24, alignItems: "center" },
    statRow: { flexDirection: "row", gap: 12, marginBottom: 8 },
    stat: { flex: 1, alignItems: "center" },
    statValue: { fontSize: 22, fontWeight: "700", color: glassSurface.textPrimary },
    statLabel: { fontSize: 11, color: glassSurface.textMuted, textTransform: "uppercase", letterSpacing: 0.6 },
    input: {
      borderWidth: 1,
      borderColor: glassSurface.border,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: glassSurface.textPrimary,
      fontSize: 14,
      marginBottom: 10,
    },
    userRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: glassSurface.border },
    userName: { fontSize: 14, fontWeight: "600", color: glassSurface.textPrimary },
    userMeta: { fontSize: 12, color: glassSurface.textMuted, marginTop: 2 },
    roleButton: { borderWidth: 1, borderColor: glassPalette.cyan, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, minWidth: 84, alignItems: "center" },
    roleButtonDisabled: { opacity: 0.4 },
    roleButtonText: { fontSize: 12, fontWeight: "600", color: glassSurface.textPrimary },
    pagerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 12 },
    pagerLabel: { fontSize: 12, color: glassSurface.textMuted, flex: 1, textAlign: "center" },
    pagerButton: { borderWidth: 1, borderColor: glassSurface.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
    auditRow: { fontSize: 12, color: glassSurface.textSecondary, lineHeight: 18, marginBottom: 4 },
  });
}
