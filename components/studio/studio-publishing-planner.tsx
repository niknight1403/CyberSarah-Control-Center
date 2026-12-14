import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { glassPalette, glassSurface } from "@/lib/design/future-glass";
import type { StudioPersona, StudioPostKind } from "@/lib/studio-post-pack";
import { creatorMutationOptions, creatorQueryOptions } from "@/lib/creator-request-deadline";
import { trpc } from "@/lib/trpc";

const CHANNELS = { instagram: "Instagram", tiktok: "TikTok", linkedin: "LinkedIn", threads: "Threads", x: "X", bluesky: "Bluesky" } as const;
type Channel = keyof typeof CHANNELS;

export function StudioPublishingPlanner({ persona, kind }: { persona: StudioPersona; kind: StudioPostKind }) {
  const account = trpc.account.me.useQuery(undefined, { retry: false });
  const isEditor = account.data?.role === "admin";
  const [open, setOpen] = useState(false);
  const plan = trpc.publishing.studioPlan.useQuery({ persona, kind }, { ...creatorQueryOptions, enabled: open && isEditor });
  const schedule = trpc.publishing.studioSchedule.useMutation(creatorMutationOptions);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [scheduledAt, setScheduledAt] = useState<string | null>(null);
  if (!isEditor) return null;
  const blocked = !plan.data?.enabled || Boolean(plan.error);
  const allReady = channels.every(id => plan.data?.channels.some(entry => entry.platform === id && entry.ready));
  const usable = !blocked && allReady && channels.length > 0 && scheduledAt && confirmed && !schedule.isPending && !schedule.data;
  return (
    <View style={styles.wrapper}>
      <Pressable style={styles.control} accessibilityRole="button" accessibilityState={{ expanded: open }}
        onPress={() => setOpen(previous => !previous)}><Text style={styles.label}>Publishing-Autopilot</Text></Pressable>
      {open ? <>
        {plan.isPending ? <Text style={styles.copy}>Kanäle werden geprüft …</Text> : null}
        {plan.isError ? <Pressable style={styles.control} accessibilityRole="button" onPress={() => void plan.refetch()}>
          <Text style={styles.copy}>Kanäle nicht abrufbar. Erneut prüfen.</Text>
        </Pressable> : null}
        {!plan.data?.enabled && !plan.isPending && !plan.isError ?
          <Text style={styles.copy}>Live-Planung ist serverseitig deaktiviert. Der manuelle Export bleibt verfügbar.</Text> : null}
        {plan.data?.enabled ? <>
          <Text style={styles.copy}>Wähle die Kanäle. Textkanäle erhalten kein Foto/Video. Konfiguriert bedeutet nicht, dass die Plattform den Post schon angenommen hat.</Text>
          {plan.data.channels.map(item => {
            const selected = channels.includes(item.platform);
            return <View style={styles.channel} key={item.platform}>
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: selected, disabled: !item.ready || schedule.isPending }}
                disabled={!item.ready || schedule.isPending} style={styles.control} onPress={() => {
                  setChannels(previous => selected ? previous.filter(id => id !== item.platform) : [...previous, item.platform]);
                  setConfirmed(false);
                  schedule.reset();
                }}>
                <Text style={styles.label}>{selected ? "☑" : "☐"} {CHANNELS[item.platform]} · {item.format === "text" ? "nur Text" : item.format === "clip" ? "MP4" : "JPG"}</Text>
                {item.note ? <Text style={styles.copy}>{item.note}</Text> : null}
              </Pressable>
              {selected ? <Text selectable style={styles.copy}>{item.caption}</Text> : null}
            </View>;
          })}
          <View style={styles.row}>
            {[15, 60, 1440].map(minutes => <Pressable accessibilityRole="button" disabled={schedule.isPending} style={styles.control}
              key={minutes} onPress={() => {
                setScheduledAt(new Date(Math.ceil(Date.now() / 60_000) * 60_000 + minutes * 60_000).toISOString());
                setConfirmed(false);
                schedule.reset();
              }}><Text style={styles.label}>in {minutes === 15 ? "15 Min." : minutes === 60 ? "1 Std." : "24 Std."}</Text></Pressable>)}
          </View>
          {scheduledAt ? <Text style={styles.copy}>Termin: {new Date(scheduledAt).toLocaleString("de-DE")} (Gerätezeit)</Text> : null}
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: confirmed }} style={styles.control}
            disabled={schedule.isPending} onPress={() => setConfirmed(previous => !previous)}>
            <Text style={styles.copy}>{confirmed ? "☑" : "☐"} Inhalte, Kanäle und KI-/Werbekennzeichnung geprüft. Ich gebe die geplanten Posts frei.</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: !usable }} disabled={!usable}
            style={[styles.control, !usable && styles.disabled]} onPress={() => {
              if (usable && scheduledAt) schedule.mutate({ persona, kind, channels, scheduledAt, approval: "STUDIO_PUBLISH_APPROVED" });
            }}>
            <Text style={styles.label}>{schedule.isPending ? "Warteschlange wird gespeichert …" : "Ausgewählte Posts einplanen"}</Text>
          </Pressable>
          {schedule.data ? <Text style={styles.copy} accessibilityLiveRegion="polite">
            {schedule.data.inserted} neu eingeplant, {schedule.data.existing} bereits vorhanden. Noch nicht veröffentlicht.
          </Text> : null}
          {schedule.isError ? <Text style={styles.copy} accessibilityRole="alert">Einplanung nicht bestätigt. Prüfe Kanäle und Termin. Derselbe Termin erzeugt keine doppelten Jobs.</Text> : null}
        </> : null}
      </> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { padding: 10, borderWidth: 1, borderColor: glassPalette.purple, borderRadius: 12, gap: 8 },
  channel: { gap: 4, paddingBottom: 4 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  control: { minHeight: 44, justifyContent: "center", padding: 8, borderRadius: 8, borderWidth: 1, borderColor: glassSurface.border },
  label: { color: glassSurface.textPrimary, fontSize: 13, fontWeight: "700" },
  copy: { color: glassSurface.textSecondary, fontSize: 13, lineHeight: 19 },
  disabled: { opacity: 0.5 },
});
