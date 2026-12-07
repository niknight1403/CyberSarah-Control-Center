import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";

import { GlassBackdrop } from "@/components/glass/glass-backdrop";
import { PersonaKitMedia } from "@/components/persona-kit-media";
import { GlassCard, GlowButton } from "@/components/glass/glass-primitives";
import { ScreenContainer } from "@/components/screen-container";
import { AI_PERSONA_IDS, AI_PERSONAS, type AiPersonaId } from "@/lib/ai-persona-catalog";
import { glassPalette, glassSurface } from "@/lib/design/future-glass";
import { readPersonaKit, resolvePersonaKit } from "@/lib/persona-kit-reader";
import { PERSONA_KITS } from "@/lib/persona-kits-content";

export default function PersonaKitScreen() {
  const { persona } = useLocalSearchParams<{ persona?: string | string[] }>();
  const selected = resolvePersonaKit(persona);
  const title = AI_PERSONAS[selected].name;
  const content = PERSONA_KITS[selected];
  const blocks = useMemo(() => readPersonaKit(content), [content]);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ persona: AiPersonaId; text: string } | null>(null);

  function choose(id: AiPersonaId) {
    if (inFlight.current) return;
    setNotice(null);
    router.setParams({ persona: id });
  }

  async function copyOrShare() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      if (Platform.OS === "web") {
        await navigator.clipboard.writeText(content);
        setNotice({ persona: selected, text: "Das vollständige Kit wurde kopiert." });
      } else {
        await Share.share({ title: `${title} · CyberSarah Persona-Kit`, message: content });
      }
    } catch {
      setNotice({ persona: selected, text: Platform.OS === "web"
        ? "Kopieren ist hier nicht verfügbar. Du kannst die Abschnitte unten manuell markieren."
        : "Teilen nicht möglich. Du kannst die Abschnitte unten manuell markieren." });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <View style={styles.viewport}>
      <GlassBackdrop accent="cyan">
        <ScreenContainer edges={["top", "bottom", "left", "right"]} containerClassName="bg-transparent" safeAreaClassName="bg-transparent">
          <ScrollView contentContainerStyle={styles.wrap}>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.canGoBack() ? router.back() : router.replace("/ai-influenza")}
              style={styles.back}
            >
              <Text style={styles.accent}>Zurück</Text>
            </Pressable>
            <Text style={styles.kicker}>CYBERSARAH · STUDIO</Text>
            <Text accessibilityRole="header" style={styles.title}>Persona-Kits</Text>
            <Text style={styles.body}>Drei fertige Textvorlagen. Direkt lesbar, auch ohne Internet und ohne Konto.</Text>
            <View style={styles.row} accessibilityRole="tablist">
              {AI_PERSONA_IDS.map((id) => (
                <Pressable
                  key={id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: selected === id, disabled: busy }}
                  onPress={() => choose(id)}
                  disabled={busy}
                  style={[styles.tab, selected === id && styles.selected]}
                >
                  <Text style={[styles.tabLabel, selected === id && styles.accent]}>{AI_PERSONAS[id].name}</Text>
                </Pressable>
              ))}
            </View>
            <PersonaKitMedia key={selected} persona={selected} />
            <GlowButton
              disabled={busy}
              label={Platform.OS === "web" ? "Ganzes Kit kopieren" : "Ganzes Kit teilen"}
              accent="cyan"
              onPress={() => void copyOrShare()}
            />
            {notice?.persona === selected ? (
              <Text accessibilityLiveRegion="polite" style={styles.body}>{notice.text}</Text>
            ) : null}
            <GlassCard accent="cyan" style={styles.card}>
              {blocks.map((block, index) => (
                <Text
                  key={index}
                  accessibilityRole={block.kind === "title" || block.kind === "section" ? "header" : undefined}
                  selectable
                  style={[styles.body, block.kind === "title" && styles.kitTitle,
                    block.kind === "section" && styles.section, block.kind === "table-row" && styles.tableRow]}
                >
                  {block.text}
                </Text>
              ))}
            </GlassCard>
          </ScrollView>
        </ScreenContainer>
      </GlassBackdrop>
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: { flex: 1, overflow: "hidden" },
  wrap: { width: "100%", maxWidth: 700, alignSelf: "center", padding: 18, gap: 12, paddingBottom: 36 },
  back: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start", paddingHorizontal: 10 },
  accent: { color: glassPalette.cyan, fontWeight: "700" },
  kicker: { color: glassPalette.cyan, fontSize: 12, letterSpacing: 1.1, fontWeight: "800" },
  title: { color: glassSurface.textPrimary, fontSize: 34, fontWeight: "800" },
  body: { color: glassSurface.textPrimary, fontSize: 16, lineHeight: 24 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tab: { minHeight: 44, justifyContent: "center", paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, borderWidth: 1, borderColor: glassSurface.border },
  selected: { borderColor: glassPalette.cyan },
  tabLabel: { color: glassSurface.textPrimary, fontSize: 16 },
  card: { padding: 14, gap: 9 },
  kitTitle: { fontSize: 23, lineHeight: 30, fontWeight: "800" },
  section: { fontSize: 18, lineHeight: 25, fontWeight: "700", color: glassPalette.cyan, marginTop: 10 },
  tableRow: { borderLeftWidth: 2, borderLeftColor: glassPalette.cyan, paddingLeft: 9 },
});
