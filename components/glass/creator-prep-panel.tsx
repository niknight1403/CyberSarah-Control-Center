import { useState } from "react";
import { Text, View } from "react-native";
import { GlassCard, GlowButton } from "@/components/glass/glass-primitives";
import { glassSurface } from "@/lib/design/future-glass";
import { trpc } from "@/lib/trpc";

const AREAS = ["assets","scripts"] as const;
const LABELS = { assets: "Asset-Packs", scripts: "Produktskripte" } as const;

export function CreatorPrepPanel() {
  const [picked, setPicked] = useState<(typeof AREAS)[number]>("assets");
  const me = trpc.auth.me.useQuery(undefined, { retry: false, staleTime: 60_000 });
  const allowed = me.data?.role === "admin" && !me.isError;
  const query = trpc.assetPacks.creatorPrep.useQuery(undefined, { enabled: allowed, retry: false });
  const utils = trpc.useUtils();
  const mode = trpc.assetPacks.setCreatorPrep.useMutation({ onSuccess: () => utils.assetPacks.creatorPrep.invalidate() });
  const run = trpc.assetPacks.runCreatorPrep.useMutation({ onSuccess: () => utils.assetPacks.creatorPrep.invalidate() });
  if (!allowed) return null;
  const data = query.isError ? undefined : query.data;
  const busy = mode.isPending || run.isPending;
  return <GlassCard accent="cyan" glow={1} style={{ gap: 10 }}>
    <Text accessibilityRole="header" style={{ color: glassSurface.textPrimary, fontSize: 20, fontWeight: "700" }}>Creator-Vorbereitung</Text>
    <Text style={{ color: glassSurface.textMuted }}>Optional beim Speichern eines Angebotsentwurfs. Studio-Packs bleiben inaktiv; Skripte bleiben Entwürfe.</Text>
    {data ? <>
      {AREAS.map(area => <GlowButton key={area} label={`${LABELS[area]} · ${data.modes[area] ? "Auto aus" : "Auto an"}`}
        accent="purple" variant="secondary" disabled={busy} onPress={() => mode.mutate({ area, enabled: !data.modes[area] })} />)}
      {AREAS.map(area => <GlowButton key={area} label={`${LABELS[area]}: neuesten Entwurf vorbereiten`}
        accent="cyan" disabled={busy} onPress={() => { setPicked(area); run.mutate({ area }); }} />)}
      {data.preparedPacks.map(pack => <Text key={pack.id} style={{ color: glassSurface.textPrimary }}>{pack.name} · {pack.active ? "manuell aktiviert" : "inaktiv"}</Text>)}
      {data.latestScript ? <View style={{ gap: 5 }}>
        <Text style={{ color: glassSurface.textPrimary, fontWeight: "700" }}>Skriptentwurf: {data.latestScript.title} · {data.latestScript.seconds} s</Text>
        <Text style={{ color: glassSurface.textMuted }}>{data.latestScript.disclosure}</Text>
        {data.latestScript.scenes.map((scene, i) => <Text key={i} style={{ color: glassSurface.textPrimary }}>{scene.seconds} s · {scene.text}{"\n"}Bild: {scene.visual}</Text>)}
      </View> : null}
    </> : <Text style={{ color: glassSurface.textMuted }}>{query.isError ? "Vorbereitung nicht verfügbar." : "Lädt …"}</Text>}
    {run.isSuccess ? <Text style={{ color: glassSurface.textPrimary }}>{
      run.data === null ? "Kein Angebotsentwurf vorhanden." :
        (picked === "assets" ? run.data.asset : run.data.script) === "created" ? "Im Creator-Bereich gespeichert." :
        (picked === "assets" ? run.data.asset : run.data.script) === "existing" ? "Bereits vorhanden." :
        run.data.asset === "full" ? "Asset-Pack-Limit erreicht." : "Für diesen Entwurf nicht verfügbar."
    }</Text> : null}
    {mode.isError || run.isError ? <Text accessibilityRole="alert" style={{ color: glassSurface.textPrimary }}>Die Vorbereitung konnte nicht gespeichert werden.</Text> : null}
  </GlassCard>;
}
