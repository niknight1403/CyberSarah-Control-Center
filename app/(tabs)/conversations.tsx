import { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { GlassBackdrop } from "@/components/glass/glass-backdrop";
import { GlassCard, StatusChip } from "@/components/glass/glass-primitives";
import { NavDrawer, NavDrawerButton, useNavDrawer } from "@/components/responsive/nav-drawer";
import { ScreenContainer } from "@/components/screen-container";
import { trpc } from "@/lib/trpc";
import {
  filterConversations,
  summarizeConversations,
  type AgentConversation,
} from "@/lib/agent-conversations-logic";
import { glassPalette, glassSurface, type GlassAccent } from "@/lib/design/future-glass";

/**
 * Agent Conversations — Live-Stream aus agent_events (Polling alle 5 s) plus
 * interaktiver Chat-Graph der 7 Governor-Agenten. Tap auf einen Knoten
 * klappt dessen letzte Nachrichten auf. Ehrlich: ohne Daten/Fehler keine
 * erfundenen Nachrichten.
 */

function accentForStatus(status: string): GlassAccent {
  if (status === "blocked") return "red";
  if (status === "active") return "green";
  if (status === "paused") return "amber";
  if (status === "completed") return "blue";
  return "cyan";
}

function formatTime(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
}

function messageLabel(conversation: AgentConversation): string {
  const latest = conversation.messages[0];
  if (!latest) return "Noch keine Nachrichten";
  return `${latest.eventType} · ${formatTime(latest.createdAt)}`;
}

export default function ConversationsScreen() {
  const drawer = useNavDrawer();
  const [search, setSearch] = useState("");
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const styles = useMemo(() => createStyles(), []);

  const listQuery = trpc.agentConversations.list.useQuery(undefined, {
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
    retry: false,
  });
  const graphQuery = trpc.agentConversations.graph.useQuery(undefined, {
    refetchInterval: 5000,
    refetchIntervalInBackground: false,
    retry: false,
  });

  const conversations = useMemo(
    () => listQuery.data?.conversations ?? [],
    [listQuery.data?.conversations],
  );
  const summary = useMemo(
    () => listQuery.data?.summary ?? summarizeConversations(conversations),
    [listQuery.data?.summary, conversations],
  );
  const visibleConversations = useMemo(
    () => filterConversations(conversations, search),
    [conversations, search],
  );
  const graph = graphQuery.data;

  const toggleExpanded = (key: string) =>
    setExpandedKey((previous) => (previous === key ? null : key));

  return (
    <GlassBackdrop accent="cyan">
      <ScreenContainer edges={["top", "left", "right"]} containerClassName="bg-transparent" safeAreaClassName="bg-transparent">
        <View style={styles.topBar}>
          <NavDrawerButton {...drawer.hamburgerProps} tint={glassPalette.cyan} />
          <View style={styles.headingCopy}>
            <Text style={styles.eyebrow}>CYBERSARAH · AGENT GESPRÄCHE</Text>
            <Text style={styles.title}>Agent Conversations</Text>
          </View>
          <StatusChip label={`${summary.activeAgents}/${summary.totalAgents} aktiv`} accent="green" live />
        </View>

        <ScrollView contentContainerStyle={styles.content}>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Agent, Rolle oder Key suchen …"
            placeholderTextColor={glassSurface.textMuted}
            style={styles.input}
            accessibilityLabel="Conversations durchsuchen"
          />

          {listQuery.isLoading ? (
            <GlassCard accent="cyan" style={styles.card}>
              <ActivityIndicator color={glassPalette.cyan} />
              <Text style={styles.body}>Conversations werden geladen …</Text>
            </GlassCard>
          ) : listQuery.isError ? (
            <GlassCard accent="red" style={styles.card}>
              <Text style={styles.cardTitle}>Nicht verfügbar</Text>
              <Text style={styles.body}>
                Conversations konnten nicht geladen werden. Bitte Verbindung und Datenbank prüfen.
              </Text>
            </GlassCard>
          ) : visibleConversations.length === 0 ? (
            <GlassCard accent="cyan" style={styles.card}>
              <Text style={styles.cardTitle}>Keine Conversations</Text>
              <Text style={styles.body}>
                {conversations.length === 0
                  ? "Es gibt noch keine Agenten-Nachrichten. Sobald Events im Ledger landen, erscheinen sie hier live."
                  : "Keine Treffer für die aktuelle Suche."}
              </Text>
            </GlassCard>
          ) : (
            <>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Live-Stream</Text>
                <Text style={styles.noteText}>{summary.totalMessages} Nachrichten</Text>
              </View>
              {visibleConversations.map((conversation) => (
                <GlassCard key={conversation.agentKey} accent={accentForStatus(conversation.status)} style={styles.card}>
                  <View style={styles.rowHeader}>
                    <View style={styles.headingCopy}>
                      <Text style={styles.cardTitle}>{conversation.name}</Text>
                      <Text style={styles.noteText}>{conversation.agentKey}</Text>
                    </View>
                    <StatusChip label={conversation.status} accent={accentForStatus(conversation.status)} />
                  </View>
                  <Text style={styles.body}>{messageLabel(conversation)}</Text>
                  <Text style={styles.noteText}>
                    Confidence {Math.round(conversation.confidence * 100)} % · {conversation.messageCount} Nachrichten
                  </Text>
                </GlassCard>
              ))}
            </>
          )}


          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Chat Graph</Text>
            <Text style={styles.noteText}>Knoten tippen für Details</Text>
          </View>
          {graphQuery.isLoading ? (
            <GlassCard accent="cyan" style={styles.card}>
              <ActivityIndicator color={glassPalette.cyan} />
              <Text style={styles.body}>Graph wird geladen …</Text>
            </GlassCard>
          ) : graphQuery.isError || !graph ? (
            <GlassCard accent="red" style={styles.card}>
              <Text style={styles.body}>Der Chat Graph ist gerade nicht verfügbar.</Text>
            </GlassCard>
          ) : (
            <GlassCard accent="purple" style={styles.card}>
              {graph.nodes.map((node, index) => {
                const conversation = conversations.find((item) => item.agentKey === node.key);
                const expanded = expandedKey === node.key;
                return (
                  <View key={node.key}>
                    <Pressable
                      onPress={() => toggleExpanded(node.key)}
                      accessibilityRole="button"
                      accessibilityLabel={`Agent ${node.label} Details ein- oder ausklappen`}
                      style={styles.nodeRow}
                    >
                      <View style={styles.headingCopy}>
                        <Text style={styles.nodeLabel}>{node.label}</Text>
                        <Text style={styles.noteText}>
                          {node.status} · Confidence {Math.round(node.confidence * 100)} %
                        </Text>
                      </View>
                      {index < graph.nodes.length - 1 ? <Text style={styles.arrow}>→</Text> : null}
                    </Pressable>
                    {expanded ? (
                      <View style={styles.detailBox}>
                        {conversation && conversation.messages.length > 0 ? (
                          conversation.messages.slice(0, 5).map((message) => (
                            <Text key={message.id} style={styles.detailText}>
                              • {message.eventType} · {formatTime(message.createdAt)} · {Math.round(message.confidence * 100)} %
                            </Text>
                          ))
                        ) : (
                          <Text style={styles.detailText}>Noch keine Nachrichten für diesen Agenten.</Text>
                        )}
                      </View>
                    ) : null}
                  </View>
                );
              })}
              <Text style={styles.noteText}>Kette: Governor → Risk (Guardrail direkt)</Text>
            </GlassCard>
          )}
        </ScrollView>
        <NavDrawer visible={drawer.visible} onClose={drawer.close} />
      </ScreenContainer>
    </GlassBackdrop>
  );
}

function createStyles() {
  return StyleSheet.create({
    topBar: { alignItems: "center", flexDirection: "row", gap: 12, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8 },
    headingCopy: { flex: 1 },
    eyebrow: { color: glassPalette.cyan, fontSize: 10, fontWeight: "800", letterSpacing: 1.3 },
    title: { color: glassSurface.textPrimary, fontSize: 23, fontWeight: "900", marginTop: 2 },
    content: { gap: 14, padding: 16, paddingBottom: 40 },
    input: { backgroundColor: `${glassSurface.border}55`, borderColor: glassSurface.border, borderRadius: 12, borderWidth: 1, color: glassSurface.textPrimary, minHeight: 48, padding: 12, fontSize: 13 },
    card: { gap: 10 },
    sectionHeader: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", marginTop: 4 },
    sectionTitle: { color: glassSurface.textPrimary, fontSize: 18, fontWeight: "900" },
    cardTitle: { color: glassSurface.textPrimary, fontSize: 16, fontWeight: "900" },
    body: { color: glassSurface.textSecondary, fontSize: 13, lineHeight: 20 },
    noteText: { color: glassSurface.textMuted, fontSize: 10, marginTop: 2 },
    rowHeader: { alignItems: "center", flexDirection: "row", gap: 10 },
    nodeRow: { alignItems: "center", flexDirection: "row", gap: 10, paddingVertical: 8 },
    nodeLabel: { color: glassSurface.textPrimary, fontSize: 14, fontWeight: "800" },
    arrow: { color: glassPalette.purple, fontSize: 16, fontWeight: "800" },
    detailBox: { borderColor: glassSurface.border, borderRadius: 10, borderWidth: 1, gap: 4, padding: 10 },
    detailText: { color: glassSurface.textSecondary, fontSize: 11, lineHeight: 16 },
  });
}
