import { useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";

import descriptions from "@/assets/persona-media/previews.json";
import verification from "@/assets/persona-media/verified-previews.json";
import { GlassCard } from "@/components/glass/glass-primitives";
import { glassPalette, glassSurface } from "@/lib/design/future-glass";
import { StudioPublishingPlanner } from "./studio-publishing-planner";
import { StudioPostPack } from "./studio-post-pack";
import { StudioVideo } from "./studio-video";

const ITEMS = [
  { id: "mira", title: "Produktclip", photo: require("../../assets/persona-media/mira.jpg"), clip: require("../../assets/persona-media/mira.mp4") },
  { id: "jules", title: "Carousel-Konzept", photo: require("../../assets/persona-media/jules.jpg"), clip: require("../../assets/persona-media/jules.mp4") },
  { id: "nika", title: "FAQ-Kurzclip", photo: require("../../assets/persona-media/nika.jpg"), clip: require("../../assets/persona-media/nika.mp4") },
] as const;

export function FinishedMediaGallery({ active }: { active: boolean }) {
  const [selected, setSelected] = useState<{ id: (typeof ITEMS)[number]["id"]; kind: "photo" | "clip" } | null>(null);
  const [unavailable, setUnavailable] = useState<Partial<Record<(typeof ITEMS)[number]["id"], boolean>>>({});
  const item = ITEMS.find(({ id }) => id === selected?.id);
  return (
    <GlassCard accent="purple" style={styles.gallery}>
      <Text accessibilityRole="header" style={styles.heading}>Fertige Medien</Text>
      <Text style={styles.copy}>KI-Porträts und stumme Kurzclips aus dem Persona Studio. Direkt ansehen, ohne Renderauftrag oder Provider-Zugang.</Text>
      {ITEMS.map(({ id, title, photo }) => (
        <View key={id} style={styles.row}>
          {!unavailable[id] ? (
            <Image source={photo} style={styles.thumbnail} resizeMode="cover" accessible accessibilityLabel={`KI-Porträt von ${descriptions[id].name}`} onError={() => setUnavailable(previous => ({ ...previous, [id]: true }))} />
          ) : null}
          <View style={styles.details}>
            <Text style={styles.title}>{descriptions[id].name} · {title}</Text>
            <Text style={styles.copy}>{verification[id].duration} s · ohne Ton · Studio-Vorschau</Text>
            {unavailable[id] ? <Text style={styles.copy} accessibilityRole="alert">Porträt nicht verfügbar.</Text> : null}
            <View style={styles.actions}>
              {(["photo", "clip"] as const).map(kind => {
                const open = selected?.id === id && selected.kind === kind;
                const label = kind === "photo" ? "Foto" : "Clip";
                return (
                  <Pressable key={kind} style={[styles.button, open && styles.selected]} accessibilityRole="button"
                    accessibilityLabel={`${descriptions[id].name}: ${label} ${open ? "schließen" : "öffnen"}`}
                    accessibilityState={{ expanded: open }}
                    onPress={() => setSelected(open ? null : { id, kind })}>
                    <Text style={styles.buttonText}>{open ? "Schließen" : label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
      ))}
      {active && item && selected ? (
        <View style={styles.viewer} key={`${item.id}:${selected.kind}`}>
          <Text accessibilityRole="header" style={styles.title}>{descriptions[item.id].name} · {selected.kind === "photo" ? "Porträt" : "Kurzclip"}</Text>
          {selected.kind === "clip" ? (
            <StudioVideo source={item.clip} portrait />
          ) : unavailable[item.id] ? (
            <Text style={styles.copy} accessibilityRole="alert">Dieses Foto kann nicht angezeigt werden.</Text>
          ) : (
            <Image source={item.photo} style={styles.photo} resizeMode="contain" accessible accessibilityLabel={`KI-Porträt von ${descriptions[item.id].name}`} onError={() => setUnavailable(previous => ({ ...previous, [item.id]: true }))} />
          )}
          <Text style={styles.copy}>{descriptions[item.id].description}</Text>
          <StudioPostPack persona={item.id} kind={selected.kind} asset={item[selected.kind]} />
          <StudioPublishingPlanner persona={item.id} kind={selected.kind} />
          <Pressable accessibilityRole="button" onPress={() => setSelected(null)} style={styles.button}><Text style={styles.buttonText}>Ansicht schließen</Text></Pressable>
        </View>
      ) : null}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  gallery: { gap: 12, marginBottom: 14 },
  heading: { color: glassSurface.textPrimary, fontWeight: "800", fontSize: 18 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 8, borderTopWidth: 1, borderColor: glassSurface.border },
  thumbnail: { width: 58, height: 74, borderRadius: 9, backgroundColor: "#0b0c14" },
  details: { flex: 1, minWidth: 0, gap: 4 },
  title: { color: glassSurface.textPrimary, fontWeight: "700", fontSize: 15 },
  copy: { color: glassSurface.textSecondary, fontSize: 13, lineHeight: 19 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  button: { minHeight: 44, alignSelf: "flex-start", justifyContent: "center", paddingHorizontal: 12, borderWidth: 1, borderColor: glassSurface.border, borderRadius: 10 },
  selected: { borderColor: glassPalette.purple },
  buttonText: { color: glassSurface.textPrimary, fontWeight: "700", fontSize: 13 },
  viewer: { gap: 8, paddingTop: 10, borderTopWidth: 1, borderColor: glassSurface.border },
  photo: { alignSelf: "center", width: "100%", maxWidth: 300, aspectRatio: 3 / 4, backgroundColor: "#0b0c14", borderRadius: 12 },
});
