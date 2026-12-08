import * as FileSystem from "expo-file-system/legacy";
import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Text } from "react-native";

import { glassSurface } from "@/lib/design/future-glass";
import { StudioVideo } from "./studio-video";

const PREFIX = "data:video/mp4;base64,";
let sequence = 0;

/** Android/iOS players use a temporary app-private file, not a server/public URL. */
export function RenderedVideoPreview({ dataUrl }: { dataUrl: string }) {
  const valid = dataUrl.startsWith(PREFIX) && dataUrl.length > PREFIX.length;
  const cacheDirectory = Platform.OS === "web" ? null : FileSystem.cacheDirectory;
  const [file, setFile] = useState<{ uri: string } | "error" | null>(null);
  useEffect(() => {
    if (!valid || !cacheDirectory) return;
    const uri = `${cacheDirectory}studio-preview-${Date.now()}-${++sequence}.mp4`;
    let active = true;
    const write = FileSystem.writeAsStringAsync(uri, dataUrl.slice(PREFIX.length), { encoding: FileSystem.EncodingType.Base64 });
    void write.then(
      () => { if (active) setFile({ uri }); },
      () => { if (active) setFile("error"); },
    );
    return () => {
      active = false;
      const remove = () => FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      void write.then(remove, remove);
    };
  }, [cacheDirectory, dataUrl, valid]);

  if (!valid || file === "error" || (Platform.OS !== "web" && !cacheDirectory)) {
    return <Text accessibilityRole="alert" style={{ color: glassSurface.textSecondary }}>Die lokale MP4-Vorschau konnte nicht geöffnet werden.</Text>;
  }
  if (Platform.OS === "web") return <StudioVideo key={dataUrl.slice(-40)} source={dataUrl} />;
  return file ? <StudioVideo source={file.uri} /> : <ActivityIndicator accessibilityLabel="MP4-Vorschau wird vorbereitet" />;
}
