import { useState } from "react";
import {
  Linking,
  View,
  Text,
  Pressable,
  Image,
  TextInput,
  StyleSheet,
} from "react-native";
import { getApiBaseUrl } from "@/constants/oauth";
import { trpc } from "@/lib/trpc";

function ageLabel(rating: string) {
  switch (rating) {
    case "18_plus":
    case "verified_18_plus":
      return "18+";
    case "21_plus":
    case "verified_21_plus":
      return "21+";
    default:
      return "Altersnachweis fehlt";
  }
}

function Button({
  label,
  run,
  disabled = false,
}: {
  label: string;
  run: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={run}
      style={[s.button, disabled && { opacity: 0.45 }]}
    >
      <Text style={s.label}>{label}</Text>
    </Pressable>
  );
}
function Asset({
  a,
  refresh,
}: {
  a: Record<string, any>;
  refresh: () => void;
}) {
  const preview = trpc.virtual.assets.preview.useMutation({
    retry: false,
    gcTime: 0,
  });
  const approve = trpc.virtual.assets.approve.useMutation({
    onSuccess: refresh,
    retry: false,
  });
  const reject = trpc.virtual.assets.reject.useMutation({
    onSuccess: refresh,
    retry: false,
  });
  const [checks, set] = useState([false, false, false]);
  return (
    <View style={s.card}>
      <Text style={s.text}>
        {a.display_name} · {a.title} · V{a.version} · {ageLabel(a.age_rating)} ·{" "}
        {a.is_synthetic ? "synthetisch" : "menschlich"}
      </Text>
      <Button
        label="Geschützte Vorschau"
        disabled={preview.isPending || approve.isPending || reject.isPending}
        run={() => preview.mutate({ id: a.id })}
      />
      {preview.data && (
        <Image
          resizeMode="contain"
          style={{ height: 320 }}
          source={{ uri: "data:image/webp;base64," + preview.data }}
        />
      )}
      {[
        "Identität, Rechte und Einwilligung geprüft, kein Deepfake",
        "Volljährigkeit, Altersstufe und KI-Angabe geprüft",
        "Bildqualität und Angebotszuordnung geprüft",
      ].map((x, n) => (
        <Button
          key={x}
          label={(checks[n] ? "✓ " : "○ ") + x}
          run={() => set(checks.map((v, j) => (j === n ? !v : v)))}
        />
      ))}
      <Button
        label="Bild freigeben"
        disabled={
          !preview.data ||
          !checks.every(Boolean) ||
          approve.isPending ||
          reject.isPending
        }
        run={() =>
          approve.mutate({
            id: a.id,
            hash: a.sha256_hash,
            identity: true,
            rating: true,
            quality: true,
          })
        }
      />
      <Button
        label="Bild ablehnen"
        disabled={approve.isPending || reject.isPending}
        run={() => reject.mutate({ id: a.id })}
      />
      {(approve.error || preview.error || reject.error) && (
        <Text style={s.warn}>Bildprüfung fehlgeschlagen</Text>
      )}
    </View>
  );
}
export function VirtualQueue() {
  const [open, toggle] = useState(false);
  return (
    <View>
      <Button
        label={open ? "Prüfbereich schließen" : "Digitale Inhalte · Freigaben"}
        run={() => toggle(!open)}
      />
      {open && <ReviewPanel />}
    </View>
  );
}

function ReviewPanel() {
  const [edits, set] = useState<Record<string, string>>({});
  const board = trpc.virtual.board.useQuery(undefined, {
    gcTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
  const refresh = () => {
    void board.refetch();
  };
  const opts = { onSuccess: refresh, retry: false as const, gcTime: 0 };
  const generate = trpc.virtual.generate.useMutation(opts);
  const edit = trpc.virtual.edit.useMutation(opts);
  const reject = trpc.virtual.reject.useMutation(opts);
  const send = trpc.virtual.approveAndDispatch.useMutation(opts);
  const deliver = trpc.virtual.delivery.generateForOrder.useMutation(opts);
  const flags = trpc.virtual.flags.useMutation(opts);
  if (board.error || !board.data || !board.isFetchedAfterMount) {
    return (
      <View style={s.card}>
        {board.error ? (
          <>
            <Text style={s.warn}>
              Modul deaktiviert oder Zugriff nicht möglich.
            </Text>
            <Button
              label="Erneut prüfen"
              run={refresh}
              disabled={board.isFetching}
            />
          </>
        ) : (
          <Text style={s.text}>Lade Freigaben …</Text>
        )}
      </View>
    );
  }
  const busy =
    board.isFetching || edit.isPending || reject.isPending || send.isPending;
  const orderCount = new Set(board.data.orders.map((o) => o.id)).size;
  return (
    <View style={s.card}>
      <Text style={s.heading}>Offene Freigaben</Text>
      <Text style={s.text}>
        {board.data.drafts.length} Nachrichten · {board.data.assets.length}{" "}
        Bilder · {orderCount} Aufträge
      </Text>
      <Button label="Aktualisieren" run={refresh} disabled={board.isFetching} />
      {[generate, edit, reject, send, deliver, flags].some(
        (m) => m.isError,
      ) && (
        <Text style={s.warn}>
          Aktion blockiert. Daten aktualisieren und Freigaben prüfen.
        </Text>
      )}
      <Text style={s.heading}>Personas und Freigaben</Text>
      {board.data.personas.map((p) => (
        <View key={p.id} style={s.card}>
          <Text style={s.label}>
            {p.display_name} · {p.is_active ? "aktiv" : "gesperrt"}
          </Text>
          <Text style={s.text}>
            {p.disclosure_mode === "synthetic_character"
              ? "KI-Figur"
              : "KI-assistiert"}{" "}
            · Ohne gültige Freigabe {p.unverified}/{p.total}
          </Text>
          <Text style={s.text}>
            DM {p.outbound_enabled ? "an" : "aus"} · Sonderwünsche{" "}
            {p.custom_requests_enabled ? "an" : "aus"} · Auslieferung{" "}
            {p.digital_delivery_enabled ? "an" : "aus"}
          </Text>
          <Button
            label="Alle drei Funktionen stoppen"
            disabled={
              flags.isPending ||
              (!p.outbound_enabled &&
                !p.custom_requests_enabled &&
                !p.digital_delivery_enabled)
            }
            run={() =>
              flags.mutate({
                id: p.id,
                outbound: false,
                delivery: false,
                custom: false,
              })
            }
          />
        </View>
      ))}
      <Text style={s.heading}>
        Neue Entwürfe · {board.data.threads.length} Gespräche
      </Text>
      {board.data.threads.map((t) => (
        <Button
          key={t.id}
          label={
            "Entwurf erstellen · " +
            t.display_name +
            " · " +
            t.external_channel +
            " · " +
            t.id.slice(0, 8) +
            " · " +
            ageLabel(t.age_gate_status)
          }
          disabled={generate.isPending}
          run={() => generate.mutate({ threadId: t.id })}
        />
      ))}
      <Text style={s.heading}>Nachrichten · {board.data.drafts.length}</Text>
      {board.data?.drafts.map((d) => {
        const ref = { id: d.id, revision: d.revision };
        const value = edits[d.id] ?? d.proposed_body;
        return (
          <View key={d.id} style={s.card}>
            <Text style={s.text}>
              {d.display_name} · {d.thread_id.slice(0, 8)} ·{" "}
              {d.external_channel} · {ageLabel(d.age_gate_status)} ·{" "}
              {d.suggested_offer_code ?? "Ohne Angebot"}
            </Text>
            <Text style={s.text}>{d.prefix}</Text>
            {d.approval_status === "approved" ? (
              <Text style={s.warn}>
                Versand unklar. Kanal manuell abgleichen.
              </Text>
            ) : (
              <>
                <TextInput
                  accessibilityLabel="Nachricht"
                  maxLength={1500}
                  editable={!busy}
                  multiline
                  style={s.text}
                  value={value}
                  onChangeText={(v) => set({ ...edits, [d.id]: v })}
                />
                <Button
                  label="Änderung speichern"
                  disabled={!value.trim() || value === d.proposed_body || busy}
                  run={() => edit.mutate({ ...ref, body: value })}
                />
                <Button
                  label={
                    d.can_send ? "Freigeben und senden" : "Versand gesperrt"
                  }
                  disabled={
                    value !== d.proposed_body ||
                    !d.can_send ||
                    busy ||
                    flags.isPending
                  }
                  run={() =>
                    send.mutate({
                      ...ref,
                      channel: d.external_channel,
                      disclosure: d.prefix,
                    })
                  }
                />
                <Button
                  label="Ablehnen"
                  disabled={busy}
                  run={() => reject.mutate(ref)}
                />
              </>
            )}
          </View>
        );
      })}
      <Text style={s.heading}>Bildprüfung · {board.data.assets.length}</Text>
      {board.data?.assets.map((a) => (
        <Asset key={a.id} a={a} refresh={refresh} />
      ))}
      <Text style={s.heading}>Digitale Aufträge · {orderCount}</Text>
      {board.data?.orders.map((o) => (
        <View key={o.id + (o.asset ?? "")} style={s.card}>
          <Text style={s.text}>
            {o.title} ·{" "}
            {o.order_type === "digital_pack" ? "Digitalpaket" : "Sonderwunsch"}{" "}
            · {ageLabel(o.age_gate_status)} ·{" "}
            {o.delivery_status === "manual_review"
              ? "Prüfung offen"
              : "In Warteschlange"}{" "}
            · {o.id.slice(0, 8)}
          </Text>
          {o.delivery_status === "manual_review" &&
            (o.asset ? (
              <Button
                label={"Kopie V" + o.version + " bereitstellen"}
                disabled={
                  deliver.isPending ||
                  board.isFetching ||
                  o.age_gate_status === "unverified"
                }
                run={() => deliver.mutate({ id: o.id, asset: o.asset })}
              />
            ) : (
              <Text style={s.warn}>Freigegebenes Bild fehlt</Text>
            ))}
        </View>
      ))}
    </View>
  );
}
export function BuyerCopies() {
  const [open, toggle] = useState(false);
  return (
    <View>
      <Button
        label={open ? "Postfach schließen" : "Postfach und digitale Käufe"}
        run={() => toggle(!open)}
      />
      {open && <PurchasePanel />}
    </View>
  );
}

function PurchasePanel() {
  const inbox = trpc.virtual.delivery.inbox.useQuery(undefined, {
    refetchOnMount: "always",
    retry: false,
    gcTime: 0,
  });
  const mine = trpc.virtual.delivery.mine.useQuery(undefined, {
    gcTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
  const claim = trpc.virtual.delivery.claim.useMutation({
    retry: false,
    gcTime: 0,
  });
  return (
    <View style={s.card}>
      <Text style={s.heading}>Nachrichten</Text>
      {inbox.isFetchedAfterMount &&
        !inbox.error &&
        inbox.data?.length === 0 && (
          <Text style={s.text}>Keine Nachrichten.</Text>
        )}
      {inbox.isFetchedAfterMount &&
        !inbox.error &&
        inbox.data?.map((m) => (
          <Text key={m.draft_id} style={s.text}>
            {m.body}
          </Text>
        ))}
      {inbox.error && <Text style={s.text}>Postfach nicht verfügbar</Text>}
      <Text style={s.text}>
        Jeder Link ist 24 Stunden für bis zu drei Abrufe gültig. Speichere ihn
        vor dem Schließen des Postfachs. Er wird nur einmal angezeigt.
      </Text>
      {mine.isFetchedAfterMount &&
        !mine.error &&
        mine.data?.length === 0 &&
        !claim.data && (
          <Text style={s.text}>Keine neuen Kopien verfügbar.</Text>
        )}
      {mine.isFetchedAfterMount &&
        !mine.error &&
        mine.data?.map((o) => (
          <Button
            key={o.id}
            label={o.title + " · Link erstellen"}
            disabled={claim.isPending || !!claim.data || mine.isFetching}
            run={() => claim.mutate({ id: o.id })}
          />
        ))}
      {claim.data && (
        <>
          <Text selectable style={s.text}>
            {getApiBaseUrl() + claim.data}
          </Text>
          <Button
            label="Kopie öffnen"
            run={() => void Linking.openURL(getApiBaseUrl() + claim.data)}
          />
          <Button
            label="Link ausblenden und Liste aktualisieren"
            run={() => {
              claim.reset();
              void mine.refetch();
            }}
          />
        </>
      )}
      {(mine.error || claim.error) && (
        <Text style={s.warn}>Zugriff nicht verfügbar.</Text>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  card: {
    backgroundColor: "#101729",
    borderRadius: 16,
    padding: 12,
    gap: 8,
    marginVertical: 5,
    borderWidth: 1,
    borderColor: "#304459",
  },
  text: { color: "#eef4ff", fontSize: 15, lineHeight: 22 },
  heading: { color: "#eef4ff", fontSize: 17, fontWeight: "700", marginTop: 8 },
  label: { color: "#77eedf", fontWeight: "700" },
  button: {
    backgroundColor: "#1b3444",
    borderRadius: 12,
    padding: 13,
    minHeight: 46,
    justifyContent: "center",
    marginVertical: 3,
  },
  warn: { color: "#ffb18e" },
});
