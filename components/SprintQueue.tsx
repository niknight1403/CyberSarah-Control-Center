import { useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  Platform,
} from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { trpc } from "@/lib/trpc";
const api = trpc.aiInfluenzaTeam.sprint;
const colors: Record<string, string> = {
  mira: "#c3a2ff",
  jules: "#47f3e5",
  nika: "#ffac65",
};
const advice: Record<string, string> = {
  collect_more_data: "Weitere Daten sammeln",
  recut_hook: "Einstieg neu schneiden",
  move_payoff_forward: "Auflösung vorziehen",
  sharpen_comment_cta: "Konkretere Kommentarfrage stellen",
  check_dm_template_transition: "Übergang von Antwort zu Link prüfen",
  audit_offer_page: "Angebotsseite prüfen",
  audit_stripe_checkout_and_objections: "Checkout und Einwände prüfen",
};
function Button({
  label,
  run,
  disabled = false,
  primary = false,
}: {
  label: string;
  run: () => void;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={run}
      style={[
        s.button,
        primary && { backgroundColor: "#53efdd" },
        disabled && { opacity: 0.4 },
      ]}
    >
      <Text
        style={{ fontWeight: "700", color: primary ? "#071215" : "#edf4ff" }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
function Copy({ value }: { value: string }) {
  const [note, setNote] = useState("Kopieren");
  return (
    <View style={s.box}>
      <Text selectable style={s.copy}>
        {value}
      </Text>
      {Platform.OS === "web" ? (
        <Button
          label={note}
          run={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setNote("Kopiert");
            } catch {
              setNote("Text lange drücken");
            }
          }}
        />
      ) : (
        <Text style={s.dim}>Zum Kopieren lange drücken</Text>
      )}
    </View>
  );
}
const euro = (n: number) => (n / 100).toFixed(2).replace(".", ",") + " €";
export function SprintQueue() {
  const q = api.board.useQuery(undefined, {
    refetchInterval: 60000,
    retry: false,
  });
  const action = api.review.useMutation({
    onSuccess: async () => {
      await q.refetch();
    },
  });
  const batch = api.approveDay.useMutation({
    onSuccess: async () => {
      action.reset();
      await q.refetch();
    },
  });
  const permission = api.permitReply.useMutation({
    onSuccess: async () => {
      await q.refetch();
    },
  });
  const busy = permission.isPending || action.isPending || batch.isPending;
  const [index, select] = useState<number>();
  const [open, expand] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const refresh = (
    <Button
      label="Daten & Empfehlungen prüfen"
      run={() => void q.refetch()}
      disabled={q.isFetching}
    />
  );
  if (!q.data?.days.length || q.error)
    return (
      <View style={s.panel}>
        <Text style={s.copy}>
          {q.isPending
            ? "Sprint wird geladen …"
            : "Sprint nicht verfügbar. Migration und Zugriff prüfen."}
        </Text>
        {refresh}
      </View>
    );
  const { items, days } = q.data;
  const pos = index ?? days.findIndex((d) => d.today);
  const day = days[pos < 0 ? (days[0].past ? days.length - 1 : 0) : pos];
  const pending = items.filter(
    (x) =>
      x.day_number === day.day_number &&
      ["pending_approval", "needs_edit"].includes(x.approval_status),
  );
  const sum = (
    k:
      | "starts"
      | "visits"
      | "initial"
      | "renewals"
      | "payments"
      | "gross"
      | "refunds",
  ) => items.reduce((a, b) => a + b[k], 0);
  return (
    <View style={s.panel}>
      <Text style={s.dim}>CYBERSARAH / SPRINT APPROVAL QUEUE</Text>
      <Text style={s.title}>
        {day.today ? "Heute freigeben" : "Tagesplan"} · {day.day_number}/14
      </Text>
      <Text style={s.copy}>
        Gesamt · {sum("visits")} Besuche · {sum("starts")} Starts{"\n"}
        {sum("payments")} Live-Zahlungen · {sum("initial")} Erstzahlungen ·{" "}
        {sum("renewals")} Verlängerungen{"\n"}Brutto {euro(sum("gross"))} ·
        Erstattet {euro(sum("refunds"))}
      </Text>
      {["ig", "tt", "yt"].map((platform) => {
        const rows = items.filter(
          (x) => x.platform === platform && x.views !== null,
        );
        return (
          <Text key={platform} style={s.dim}>
            {platform.toUpperCase()} ·{" "}
            {rows.length ? rows.reduce((a, b) => a + (b.views ?? 0), 0) : "—"}{" "}
            Aufrufe ·{" "}
            {rows.length
              ? rows.reduce((a, b) => a + (b.comments ?? 0), 0)
              : "—"}{" "}
            Kommentare · {rows.length}/9 erfasst
          </Text>
        );
      })}
      {refresh}
      <View style={s.row}>
        <Button
          label="‹ Zurück"
          disabled={day.day_number === 1}
          run={() => select(day.day_number - 2)}
        />
        <Button
          label="Heute"
          disabled={!days.some((x) => x.today)}
          run={() => select(undefined)}
        />
        <Button
          label="Weiter ›"
          disabled={day.day_number === 14}
          run={() => select(day.day_number)}
        />
      </View>
      <Text style={s.title}>
        {day.date} · {day.task_json[0]}
      </Text>
      <Text style={s.copy}>{day.task_json.slice(1).join(" ")}</Text>
      <Text style={s.dim}>
        Nur interner Plan · Kein Versand oder automatischer Post
      </Text>
      {(permission.error || action.error || batch.error) && (
        <Text style={s.flag}>
          Änderung fehlgeschlagen. Daten aktualisieren und Status prüfen.
        </Text>
      )}
      {pending.length === 3 && day.status === "active" && !day.past && (
        <Button
          label="Alle 3 Beiträge intern freigeben"
          disabled={busy}
          run={() =>
            batch.mutate({
              day: day.day_number,
              entries: pending.map((x) => ({
                post: x.post_id,
                revision: x.revision,
              })),
            })
          }
        />
      )}
      {items
        .filter((x) => x.day_number === day.day_number)
        .map((x) => {
          const id = x.post_id;
          const edit = ["pending_approval", "needs_edit"].includes(
            x.approval_status,
          );
          const run = (
            operation: Parameters<typeof action.mutate>[0]["operation"],
          ) => action.mutate({ post: id, revision: x.revision, operation });
          const field = (key: string, label: string) => (
            <TextInput
              key={key}
              style={[s.button, s.copy]}
              placeholderTextColor="#a5b4ca"
              placeholder={label}
              accessibilityLabel={label}
              value={fields[id + key] ?? ""}
              onChangeText={(value) =>
                setFields({ ...fields, [id + key]: value })
              }
            />
          );
          const num = (k: string) =>
            fields[id + k]?.trim()
              ? Number(fields[id + k].replace(",", "."))
              : null;
          return (
            <View
              key={id}
              style={[
                s.box,
                { borderLeftWidth: 3, borderColor: colors[x.persona] },
              ]}
            >
              <Text style={[s.title, { color: colors[x.persona] }]}>
                <Ionicons
                  size={19}
                  name={
                    x.platform === "ig"
                      ? "logo-instagram"
                      : x.platform === "tt"
                        ? "logo-tiktok"
                        : "logo-youtube"
                  }
                />{" "}
                {x.persona.toUpperCase()} · {x.trigger_code} ·{" "}
                {x.platform.toUpperCase()}
              </Text>
              <Text style={s.dim}>
                {x.approval_status} · {x.visits} Besuche · {x.starts} Starts ·{" "}
                {x.payments} bezahlt
              </Text>
              {x.reply && (
                <View style={s.box}>
                  <Text style={s.dim}>
                    Private Erstantwort ·{" "}
                    {x.reply.enabled
                      ? "Freigegeben, Kanalprüfung vor Versand"
                      : !x.reply.configured
                        ? "Anbieterzugang fehlt"
                        : "Gesperrt"}
                  </Text>
                  <Text style={s.copy}>{x.reply.body}</Text>
                  {x.approval_status === "published" && (
                    <Button
                      disabled={
                        busy || (!x.reply.configured && !x.reply_digest)
                      }
                      label={
                        x.reply_digest
                          ? "Automatische Antwort sperren"
                          : "Diese Antwort freigeben"
                      }
                      run={() =>
                        permission.mutate({
                          post: id,
                          revision: x.revision,
                          hash: x.reply!.hash,
                          enable: !x.reply_digest,
                        })
                      }
                    />
                  )}
                </View>
              )}
              {x.flags.map((f) => (
                <Text key={f} style={s.flag}>
                  {advice[f]}
                </Text>
              ))}
              <Text style={s.copy}>{x.script_json.beats[0][1]}</Text>
              <Button
                label={
                  open === id ? "Details schließen" : "Skript, Antworten & Link"
                }
                run={() => expand(open === id ? "" : id)}
              />
              {open === id && (
                <>
                  <Text style={s.dim}>
                    {x.script_json.disclosure} · Cover „{x.script_json.cover}“
                  </Text>
                  {x.script_json.beats.map(([time, voice, shot, overlay]) => (
                    <View key={time}>
                      <Text style={s.copy}>
                        {time}s · {voice}
                      </Text>
                      <Text style={s.dim}>
                        {shot} · „{overlay}“
                      </Text>
                    </View>
                  ))}
                  <Text style={s.title}>Kommentar</Text>
                  <Copy value={x.comment_reply_template} />
                  <Text style={s.title}>DM · nur auf Wunsch</Text>
                  {x.dm_funnel_template.steps.map((v, i) => (
                    <View key={i}>
                      <Text style={s.dim}>Stufe {i + 1}</Text>
                      <Copy value={v} />
                    </View>
                  ))}
                  <Text style={s.title}>Einwände</Text>
                  {x.dm_funnel_template.objections.map((v) => (
                    <Copy key={v} value={v} />
                  ))}
                  <Copy value={x.tracking_url} />
                  {x.approval_status === "approved" &&
                    (day.past || day.today) && (
                      <>
                        {field("external", "Veröffentlichte Plattform-ID")}
                        <Button
                          label="Veröffentlichung bestätigen"
                          disabled={!fields[id + "external"] || busy}
                          run={() =>
                            run({
                              type: "published",
                              external: fields[id + "external"],
                            })
                          }
                        />
                      </>
                    )}
                  {x.approval_status === "published" && (
                    <>
                      <Text style={s.dim}>
                        {x.external_post_id} · {x.views ?? "—"} Aufrufe ·{" "}
                        {x.comments ?? "—"} Kommentare · 3 s{" "}
                        {x.retention3 ?? "—"} % · 15 s {x.retention15 ?? "—"} %
                      </Text>
                      {field("v", "Aufrufe")}
                      {field("c", "Kommentare")}
                      {field("r3", "3 s in % (optional)")}
                      {field("r15", "15 s in % (optional)")}
                      <Button
                        label="Plattformwerte übernehmen"
                        disabled={busy || num("v") == null || num("c") == null}
                        run={() =>
                          run({
                            type: "metrics",
                            views: num("v")!,
                            comments: num("c")!,
                            r3: num("r3"),
                            r15: num("r15"),
                          })
                        }
                      />
                    </>
                  )}
                </>
              )}
              {edit && day.status === "active" && (
                <>
                  <Button
                    label="Freigeben & Einplanen"
                    primary
                    disabled={day.past || busy}
                    run={() => run({ type: "approve" })}
                  />
                  <Button
                    label="Bearbeiten / Regenerieren"
                    disabled={busy}
                    run={() => run({ type: "regenerate" })}
                  />
                  <Button
                    label="Ablehnen"
                    disabled={busy}
                    run={() => run({ type: "reject" })}
                  />
                </>
              )}
            </View>
          );
        })}
    </View>
  );
}
const s = StyleSheet.create({
  panel: {
    backgroundColor: "#030509",
    padding: 15,
    gap: 11,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#294457",
  },
  box: { padding: 10, borderRadius: 12, gap: 9, backgroundColor: "#0b1019" },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  title: { fontSize: 18, fontWeight: "700", color: "#f5f8ff" },
  copy: { color: "#e3ecff", fontSize: 15, lineHeight: 22 },
  dim: { color: "#a6bed6", fontSize: 13, lineHeight: 19 },
  flag: { color: "#ffce81", fontWeight: "600" },
  button: {
    minHeight: 46,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 13,
    borderRadius: 12,
    backgroundColor: "#1b273b",
  },
});
