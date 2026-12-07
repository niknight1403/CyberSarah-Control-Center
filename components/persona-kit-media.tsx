import { useEvent } from "expo";
import { useVideoPlayer, VideoView } from "expo-video";
import { useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";

import type { AiPersonaId } from "@/lib/ai-persona-catalog";
import { glassSurface } from "@/lib/design/future-glass";
import previews from "@/assets/persona-media/previews.json";
import { GlowButton } from "./glass/glass-primitives";

const MEDIA = {
  mira: { photo: require("../assets/persona-media/mira.jpg"), video: require("../assets/persona-media/mira.mp4") },
  jules: { photo: require("../assets/persona-media/jules.jpg"), video: require("../assets/persona-media/jules.mp4") },
  nika: { photo: require("../assets/persona-media/nika.jpg"), video: require("../assets/persona-media/nika.mp4") },
} as const;

function PersonaPreviewVideo({ source }: { source: number }) {
  const player = useVideoPlayer(source);
  const event = useEvent(player, "statusChange", { status: player.status });
  return (
    <>
      {event.status === "error" ? <Text style={styles.copy} accessibilityRole="alert">Das Video kann auf diesem Gerät nicht abgespielt werden. Der Inhalt steht als Text direkt darunter.</Text> : null}
      <VideoView style={styles.video} player={player} nativeControls contentFit="contain" />
    </>
  );
}

export function PersonaKitMedia({ persona }: { persona: AiPersonaId }) {
  const [videoOpen, setVideoOpen] = useState(false);
  const facts = previews[persona];
  return (
    <View style={styles.wrap}>
      {!videoOpen ? <Image
        source={MEDIA[persona].photo}
        style={styles.photo}
        resizeMode="cover"
        accessible
        accessibilityLabel={`KI-generiertes Porträt von ${facts.name}`}
      /> : <PersonaPreviewVideo source={MEDIA[persona].video} />}
      <Text style={styles.copy}>{facts.description}</Text>
      <Text style={styles.copy}>KI-Porträt · 7 Sekunden · ohne Stimme oder Ton · keine Kundenlieferung</Text>
      <GlowButton
        label={videoOpen ? "Vorschau schließen" : "Clip öffnen"}
        accent="cyan" variant="secondary" onPress={() => setVideoOpen(!videoOpen)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  photo: { alignSelf: "center", width: "100%", maxWidth: 250, aspectRatio: 3 / 4, borderRadius: 16 },
  video: { alignSelf: "center", width: "100%", maxWidth: 250, aspectRatio: 9 / 16, backgroundColor: "#0b0c14", borderRadius: 16 },
  copy: { color: glassSurface.textSecondary, fontSize: 14, lineHeight: 20 },
});
