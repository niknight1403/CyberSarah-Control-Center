import { useEvent } from "expo";
import { useVideoPlayer, VideoView } from "expo-video";
import { ActivityIndicator, StyleSheet, Text } from "react-native";

import { glassSurface } from "@/lib/design/future-glass";

export function StudioVideo({ source, portrait = false }: { source: string | number; portrait?: boolean }) {
  const player = useVideoPlayer(source);
  const { status } = useEvent(player, "statusChange", { status: player.status });
  if (status === "error") {
    return <Text accessibilityRole="alert" style={styles.message}>Dieses Video kann auf dem Gerät nicht abgespielt werden.</Text>;
  }
  return (
    <>
      {status === "loading" ? <ActivityIndicator accessibilityLabel="Video wird geladen" /> : null}
      <VideoView style={[styles.video, portrait && styles.portrait]} player={player} nativeControls contentFit="contain" />
    </>
  );
}

const styles = StyleSheet.create({
  video: { alignSelf: "center", width: "100%", maxWidth: 700, aspectRatio: 16 / 9, borderRadius: 12, backgroundColor: "#0b0c14" },
  portrait: { maxWidth: 240, aspectRatio: 9 / 16 },
  message: { color: glassSurface.textSecondary, fontSize: 13 },
});
