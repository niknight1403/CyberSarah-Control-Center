import { Capacitor, registerPlugin } from "@capacitor/core";
import { Asset } from "expo-asset";
import * as Sharing from "expo-sharing";
import { useRef, useState } from "react";
import { Platform, Pressable, Share, StyleSheet, Text, View } from "react-native";

import { glassPalette, glassSurface } from "@/lib/design/future-glass";
import { buildStudioPost, STUDIO_POST_CHANNELS, STUDIO_POST_REVIEW, studioPostCanExport,
  type StudioPersona, type StudioPostChannel, type StudioPostKind } from "@/lib/studio-post-pack";

const androidShare = registerPlugin<{ share(options: { assetName: string }): Promise<void> }>("StudioMediaShare");

export function StudioPostPack({ persona, kind, asset }: { persona: StudioPersona; kind: StudioPostKind; asset: number }) {
  const [channel, setChannel] = useState<StudioPostChannel>("Instagram");
  const [reviewed, setReviewed] = useState([false, false]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const post = buildStudioPost(persona, kind, channel);
  const ready = studioPostCanExport(reviewed, busy);
  const capacitorAndroid = Platform.OS === "web" && Capacitor.getPlatform() === "android";
  async function exportMedia() {
    if (!ready || lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const file = Asset.fromModule(asset);
      if (Platform.OS === "web") {
        const url = new URL(file.uri, window.location.href);
        if (url.origin !== window.location.origin || !/^https?:$/.test(url.protocol)) throw new Error("Asset origin");
        if (capacitorAndroid) {
          const assetName = url.pathname.split("/").pop();
          if (!assetName) throw new Error("Missing asset");
          await androidShare.share({ assetName });
          setMessage("Teilen-Dialog geöffnet. Es wurde nichts veröffentlicht.");
        } else {
          const link = document.createElement("a");
          link.href = url.href;
          link.download = post.filename;
          document.body.appendChild(link);
          try { link.click(); } finally { link.remove(); }
          setMessage("Download angestoßen. Es wurde nichts veröffentlicht.");
        }
      } else {
        if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing");
        await file.downloadAsync();
        if (!file.localUri?.startsWith("file://")) throw new Error("Local asset");
        await Sharing.shareAsync(file.localUri, { mimeType: post.mimeType, dialogTitle: "CyberSarah Studio-Datei teilen" });
        setMessage("Teilen-Dialog beendet. Kein Post wurde durch CyberSarah veröffentlicht.");
      }
    } catch {
      setMessage("Die Datei konnte nicht exportiert werden. Bitte erneut versuchen.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function exportCaption() {
    try {
      if (Platform.OS === "web") {
        await navigator.clipboard.writeText(post.caption);
        setMessage("Caption kopiert.");
      } else {
        await Share.share({ message: post.caption });
      }
    } catch {
      setMessage("Text bitte direkt oben markieren und kopieren.");
    }
  }

  return (
    <View style={styles.panel}>
      <Text accessibilityRole="header" style={styles.title}>Creator Posting-Pack</Text>
      <View style={styles.actions}>
        {STUDIO_POST_CHANNELS.map(option => <Pressable key={option} accessibilityRole="button"
          accessibilityState={{ selected: channel === option, disabled: busy }} disabled={busy}
          style={[styles.button, channel === option && styles.selected]} onPress={() => {
            if (channel === option) return;
            setChannel(option);
            setReviewed([false, false]);
            setMessage("");
          }}><Text style={styles.action}>{option}</Text></Pressable>)}
      </View>
      <Text selectable style={styles.caption}>{post.caption}</Text>
      <Text style={styles.copy}>{post.note} Der Upload erfolgt manuell.</Text>
      {STUDIO_POST_REVIEW.map((label, index) => <Pressable key={label} accessibilityRole="checkbox"
        accessibilityState={{ checked: reviewed[index], disabled: busy }} disabled={busy} style={styles.check}
        onPress={() => setReviewed(previous => previous.map((value, i) => i === index ? !value : value))}>
        <Text style={styles.copy}>{reviewed[index] ? "☑" : "☐"} {label}</Text>
      </Pressable>)}
      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={() => void exportCaption()} style={styles.button}>
          <Text style={styles.action}>{Platform.OS === "web" ? "Caption kopieren" : "Caption teilen"}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: !ready }} disabled={!ready}
          onPress={() => void exportMedia()} style={[styles.button, !ready && styles.disabled]}>
          <Text style={styles.action}>{busy ? "Export läuft …" : Platform.OS === "web" && !capacitorAndroid ? "Datei herunterladen" : "Datei teilen"}</Text>
        </Pressable>
      </View>
      {message ? <Text style={styles.copy} accessibilityLiveRegion="polite">{message}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { padding: 12, borderWidth: 1, borderColor: glassSurface.border, borderRadius: 12, gap: 8 },
  title: { color: glassSurface.textPrimary, fontSize: 15, fontWeight: "800" },
  copy: { color: glassSurface.textSecondary, fontSize: 13, lineHeight: 19 },
  caption: { color: glassSurface.textPrimary, fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  check: { minHeight: 44, justifyContent: "center" },
  button: { minHeight: 44, paddingHorizontal: 10, justifyContent: "center", borderWidth: 1, borderColor: glassSurface.border, borderRadius: 10 },
  selected: { borderColor: glassPalette.purple },
  disabled: { opacity: 0.5 },
  action: { color: glassSurface.textPrimary, fontSize: 13, fontWeight: "700" },
});
