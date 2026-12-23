import { useSprintVisit } from "@/lib/use-sprint-visit";
import industries from "@/lib/industry-plans.json";
import { router } from "expo-router";
import { AI_PERSONAS, getAiPersonaId } from "../lib/ai-persona-catalog";
/**
 * Oeffentliche Verkaufsseite des AI Influenza Teams.
 *
 * Diese Seite ist die `salespage_url` fuer Digistore24 und der Einstieg fuer
 * kalte Besucher. Sie ist absichtlich nuechtern: echte Preise aus den Paketen,
 * echte Lieferbestandteile, keine Erfolgsversprechen und keine Frist-Timer.
 *
 * Kaufen ohne Konto: der Checkout laeuft als Gast-Checkout direkt zu Stripe,
 * die E-Mail wird dort erhoben. Vorher war hier ein Login vorgeschaltet — 17
 * gestartete Checkouts und keine einzige Zahlung waren der Beleg, dass diese
 * Huerde mehr kostet als sie schuetzt. Nach der Zahlung kommt der Anmeldelink
 * per Mail, das Konto entsteht also nach dem Kauf, nicht davor.
 *
 * Wer vor dem Kauf sprechen will, kann ein Erstgespraech anfragen. Die Anfrage
 * ist ein Kontaktwunsch (Grundlage: Selbstauskunft), landet in der Lead-Pipeline
 * und loest keinen automatischen Versand aus.
 */
import { useLocalSearchParams } from "expo-router";
import { useMemo, useRef, useState } from "react";
import { ActivityIndicator, Platform, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";

import { GlassBackdrop } from "@/components/glass/glass-backdrop";
import { GlassCard, GlowButton, StatusChip } from "@/components/glass/glass-primitives";
import { ScreenContainer } from "@/components/screen-container";
import {
  AI_INFLUENZA_INTRO_LIMITS,
  PUBLIC_PACKAGES,
  PUBLIC_INTERESTS,
  initialInterest,
  validIntroEmail,
  AI_INFLUENZA_INTRO_PACKAGE_LABELS,
  AI_INFLUENZA_INTRO_WINDOWS,
  AI_INFLUENZA_INTRO_WINDOW_LABELS,
  introRequestConfirmationText,
  type AiInfluenzaIntroPackageChoice,
  type AiInfluenzaIntroWindow,
} from "@/lib/ai-influenza-intro-request-logic";
import {
  AI_INFLUENZA_ENTRY_PACKAGE_ID,
  AI_INFLUENZA_GROWTH_PILOT,
  aiInfluenzaBookingMode,
  AI_INFLUENZA_PACKAGES,
  type AiInfluenzaPackageId,
} from "@/lib/ai-influenza-team-logic";
import { getApiBaseUrl } from "@/constants/oauth";
import { LegalFooter } from "@/components/legal/legal-footer";
import { glassDepth, glassPalette, glassRadii, glassSurface } from "@/lib/design/future-glass";
import { trpc } from "@/lib/trpc";

function euro(cents: number) {
  return new Intl.NumberFormat("de-DE", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

const ABLAUF: readonly { step: string; detail: string }[] = [
  { step: "1 · Analyse", detail: "Wir prüfen, wen du mit deinen Kanälen erreichst und wie sich dein Angebot von der Konkurrenz unterscheidet." },
  { step: "2 · Aufbau", detail: "Wir stimmen Zielgruppe, Angebot und Preise mit dir ab und planen die passenden Beiträge." },
  { step: "3 · Betrieb", detail: "Das Team bereitet die vereinbarten Inhalte vor. Du prüfst die Entwürfe vor der Veröffentlichung." },
  { step: "4 · Auswertung", detail: "Wir vergleichen Reichweite und belegte Ergebnisse mit deinen Zielen und leiten die nächsten Schritte ab." },
];

export default function AiInfluenzaVerkaufsseite() {
  const styles = useMemo(() => createStyles(), []);
  const scroll = useRef<ScrollView>(null);
  const packageOffset = useRef(0);
  const introOffset = useRef(0);

  const starting = useRef(false);
  const getVisit = useSprintVisit();
  const startGuestCheckout = async (packageId: AiInfluenzaPackageId) => {
    if (aiInfluenzaBookingMode(packageId) !== "checkout" || guestCheckout.isPending || starting.current) return;
    starting.current = true;
    setCheckoutError("");
    try {
      const result = await guestCheckout.mutateAsync({ packageId, persona: persona ?? undefined, visit: await getVisit() });
      if (Platform.OS === "web") {
        window.location.assign(result.url);
      } else {
        await Linking.openURL(result.url);
      }
    } catch {
      setCheckoutError(
        "Stripe konnte nicht geöffnet werden. Versuche es erneut oder frage ein Gespräch an.",
      );
    } finally {
      starting.current = false;
    }
  };
  const [checkoutError, setCheckoutError] = useState("");
  const [planError, setPlanError] = useState(false);
  async function openCafePlan(path = "/content-plan-cafe") {
    setPlanError(false);
    try {
      await Linking.openURL(`${getApiBaseUrl()}${path}`);
    } catch {
      setPlanError(true);
    }
  }
  const [briefError, setBriefError] = useState("");
  async function openPilotBrief() {
    setBriefError("");
    try {
      await Linking.openURL(`${getApiBaseUrl()}/growth-pilot.pdf`);
    } catch {
      setBriefError("Das Leistungsblatt konnte nicht geöffnet werden. Bitte versuche es erneut.");
    }
  }
  const sales = trpc.aiInfluenzaTeam.publicSales.useQuery(undefined, { retry: false, staleTime: 30_000 });
  const starterAvailable = !sales.isError && sales.data?.packages.some((p) => p.id === "starter" && p.checkoutConfigured);
  const guestCheckout = trpc.aiInfluenzaTeam.guestCheckout.useMutation();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [goal, setGoal] = useState("");
  const { interest, checkout, topic, persona: rawPersona } = useLocalSearchParams<{ topic?: string; persona?: string; interest?: string; checkout?: string }>();
  const persona = getAiPersonaId(rawPersona);
  const recommendation = persona ? AI_PERSONAS[persona] : null;
  const industry = industries.find((item) => item.slug === topic);
  const cafe = topic === "cafe";
  const [packageChoice, setPackageChoice] = useState<AiInfluenzaIntroPackageChoice>(
    initialInterest(interest ?? recommendation?.packageId),
  );
  function chooseInquiry(packageId: AiInfluenzaPackageId) {
    setPackageChoice(packageId);
    scroll.current?.scrollTo({ y: introOffset.current, animated: true });
  }
  const [preferredWindow, setPreferredWindow] = useState<AiInfluenzaIntroWindow>("flexibel");
  const [consent, setConsent] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");

  const requestIntro = trpc.aiInfluenzaTeam.introRequest.useMutation({
    onSuccess: (result) => {
      setError("");
      setConfirmation(
        result.confirmation ??
          introRequestConfirmationText({ preferredWindow }),
      );
      setGoal("");
      setConsent(false);
    },
    onError: (mutationError) => {
      setConfirmation("");
      setError(mutationError.message || "Anfrage konnte nicht gesendet werden.");
    },
  });

  const canSubmit =
    name.trim().length >= AI_INFLUENZA_INTRO_LIMITS.name.min &&
    validIntroEmail(email) &&
    consent &&
    !requestIntro.isPending;

  function submitIntroRequest() {
    if (!canSubmit) return;
    setError("");
    requestIntro.mutate({
      name: name.trim(),
      email: email.trim(),
      company: company.trim() || undefined,
      packageId: packageChoice,
      persona: persona ?? undefined,
      preferredWindow,
      goal: goal.trim() || undefined,
      consent,
    });
  }

  return (
    <GlassBackdrop accent="magenta">
      <ScreenContainer edges={["top", "left", "right"]} containerClassName="bg-transparent" safeAreaClassName="bg-transparent">
        <ScrollView ref={scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <View style={styles.header}>
            <Text style={styles.eyebrow}>CYBERSARAH · AI INFLUENZA TEAM</Text>
            <Text style={styles.title}>{cafe ? "Vom Frühstücksangebot zum fertigen Café-Beitrag" : industry ? `Social Media für ${industry.name}` : "Was möchtest du auf Social Media erreichen?"}</Text>
            <Text style={styles.lead}>
              {cafe
                ? "Du lieferst Speisekarte, Öffnungszeiten und Tonfall. Wir erstellen daraus Texte und Bildideen für deine Gäste."
                : industry ? industry.hook + " " + industry.show : "Für regelmäßige Beiträge gibt es Starter. Für eine Kampagne mit Kurzvideos kannst du den Growth-Piloten anfragen."}
            </Text>
            {recommendation && <Text style={styles.stepDetail}>
              {recommendation.name} · {recommendation.format} · Empfehlung für dich – {AI_INFLUENZA_INTRO_PACKAGE_LABELS[recommendation.packageId]}
            </Text>}
            <StatusChip label="Veröffentlichung nach Freigabe" accent="magenta" />
            <GlowButton label={`Pakete ab ${euro(AI_INFLUENZA_PACKAGES.starter.monthlyPriceCents)} im Monat vergleichen`}
              accent="magenta" onPress={() => scroll.current?.scrollTo({ y: packageOffset.current, animated: true })} />
            <GlowButton label="Unverbindlich beraten lassen" accent="cyan" variant="secondary"
              onPress={() => scroll.current?.scrollTo({ y: introOffset.current, animated: true })} />
          </View>

          <GlassCard accent="magenta" style={styles.card}>
            <Text style={styles.kicker}>SO LÄUFT ES</Text>
            {ABLAUF.map((item) => (
              <View key={item.step} style={styles.row}>
                <Text style={styles.stepLabel}>{item.step}</Text>
                <Text style={styles.stepDetail}>{item.detail}</Text>
              </View>
            ))}
          </GlassCard>

          <GlassCard accent="cyan" style={styles.card}>
            <Text style={styles.kicker}>ARBEITSPROBE · FIKTIVES BRIEFING</Text>
            <Text style={styles.small}>Eine kleine Kaffeerösterei möchte ihre neue Bohne erklären, ohne mit Rabatten oder Leistungsversprechen zu werben.</Text>
            <Text style={styles.deliverable}>· Persona „Mira“: erklärt den Geschmack in einem kurzen Clip.</Text>
            <Text style={styles.deliverable}>· Persona „Jules“: zeigt im Bild-Post Bohne, Mahlgrad und Zubereitung.</Text>
            <Text style={styles.deliverable}>· Persona „Nika“: beantwortet die Frage „Für welche Brühmethode passt sie?“</Text>
            <Text style={styles.tinyNote}>Redaktionelles Beispiel, keine Kundenreferenz und keine Aussage über erzielte Reichweite.</Text>
            <GlowButton label="Wochenpläne für sieben Branchen" accent="cyan" variant="secondary" onPress={() => void openCafePlan("/branchen")} />
            <GlowButton label="Café-Wochenplan ansehen" accent="cyan" variant="secondary" onPress={() => void openCafePlan()} />
            {planError ? <Text style={styles.error} accessibilityRole="alert">Der Wochenplan konnte nicht geöffnet werden.</Text> : null}
          </GlassCard>

          <GlowButton label="Persona-Kits in der App öffnen" accent="cyan" variant="secondary"
            onPress={() => router.push({ pathname: "/persona-kit", params: persona ? { persona } : {} })} />
          <Text style={styles.sectionTitle} onLayout={(event) => { packageOffset.current = event.nativeEvent.layout.y; }}>Pakete</Text>
          {PUBLIC_PACKAGES.map((packageId) => {
            const pkg = AI_INFLUENZA_PACKAGES[packageId];
            const pilot = packageId === "growth" ? AI_INFLUENZA_GROWTH_PILOT : null;
            return (
              <GlassCard key={pkg.id} accent="magenta" style={styles.card}>
                {recommendation?.packageId === packageId && <StatusChip label={`Passend zu ${recommendation.name}`} accent="cyan" />}
                <View style={styles.packageHead}>
                  <Text style={styles.packageName}>{AI_INFLUENZA_INTRO_PACKAGE_LABELS[packageId]}</Text>
                  <Text style={styles.price}>{packageId === "elite" ? "Auf Anfrage" : euro(pilot?.priceCents ?? pkg.monthlyPriceCents)}</Text>
                </View>
                <Text style={styles.priceNote}>{pilot ? "Einmalig für 30 Tage, inkl. gesetzlicher USt. · keine automatische Verlängerung" : packageId === "elite" ? "Leistung, Kapazität und Preis nach gemeinsamer Abstimmung. Kein Direktkauf." : "pro Monat, inkl. gesetzlicher USt. · monatlich kündbar"}</Text>
                <Text style={styles.small}>{pilot ? "Für einen 30-Tage-Test mit Videos auf einem Kanal." : packageId === "starter" ? "Für einen regelmäßigen Redaktionsplan mit Bildern und Texten." : "Für individuelle Anforderungen nach einem Erstgespräch."}</Text>
                <View style={styles.deliverables}>
                  {(pilot?.deliverables ?? pkg.deliverables).map((item) => (
                    <Text key={item} style={styles.deliverable}>· {item}</Text>
                  ))}
                </View>
                <GlowButton
                  label={packageId === "growth" ? "Growth-Pilot anfragen" : packageId === "elite" ? "Elite anfragen" : !starterAvailable ? "Starter anfragen" : `Für ${euro(pkg.monthlyPriceCents)} im Monat zu Stripe`}
                  accent="magenta"
                  variant={pkg.id === AI_INFLUENZA_ENTRY_PACKAGE_ID ? "primary" : "secondary"}
                  disabled={packageId === "starter" && guestCheckout.isPending}
                  onPress={() => packageId === "starter" && starterAvailable ? void startGuestCheckout("starter") : chooseInquiry(packageId)}
                />
                {packageId === "starter" && !sales.isLoading && !starterAvailable ? (
                  <Text style={styles.small}>Die Online-Buchung ist aktuell nicht verfügbar. Du kannst uns unverbindlich anfragen.</Text>
                ) : null}
                {packageId === "starter" && starterAvailable && !checkoutError && checkout !== "cancelled" ? (
                  <GlowButton label="Fragen zu Starter stellen" accent="cyan" variant="secondary" onPress={() => chooseInquiry("starter")} />
                ) : null}
                {packageId === "starter" && starterAvailable && (checkoutError || checkout === "cancelled") ? (
                  <View>
                    <Text style={styles.checkoutError} accessibilityRole="alert">
                      {checkoutError || "Du bist von Stripe zurückgekehrt. Hast du noch Fragen zum Starter-Paket?"}
                    </Text>
                    <GlowButton label="Starter-Gespräch anfragen" accent="cyan" variant="secondary" onPress={() => chooseInquiry("starter")} />
                  </View>
                ) : null}
                {pilot ? <>
                  <GlowButton label="Leistungsblatt als PDF" accent="cyan" variant="secondary" onPress={() => void openPilotBrief()} />
                  {briefError ? <Text style={styles.error} accessibilityRole="alert">{briefError}</Text> : null}
                </> : null}
              </GlassCard>
            );
          })}

          <View onLayout={(event) => { introOffset.current = event.nativeEvent.layout.y; }}>
          <GlassCard accent="cyan" style={styles.card}>
            <Text style={styles.kicker}>ERSTGESPRÄCH ANFRAGEN</Text>
            <Text style={styles.small}>
              Du willst vor der Paketwahl sprechen? Schreib uns hier. Die Anfrage ist ein Kontaktwunsch von dir,
              kein Abo und keine Zahlung. Wir antworten per E-Mail zur Terminabstimmung.
            </Text>

            <TextInput
              style={styles.input}
              value={name}
              maxLength={AI_INFLUENZA_INTRO_LIMITS.name.max}
              onChangeText={setName}
              placeholder="Name"
              placeholderTextColor={glassSurface.textMuted}
              autoCapitalize="words"
              accessibilityLabel="Name"
              testID="intro-name"
            />
            <TextInput
              style={styles.input}
              value={email}
              maxLength={AI_INFLUENZA_INTRO_LIMITS.email.max}
              onChangeText={setEmail}
              placeholder="E-Mail-Adresse"
              placeholderTextColor={glassSurface.textMuted}
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              accessibilityLabel="E-Mail-Adresse"
              testID="intro-email"
            />
            <TextInput
              style={styles.input}
              value={company}
              maxLength={AI_INFLUENZA_INTRO_LIMITS.company.max}
              onChangeText={setCompany}
              placeholder="Unternehmen (optional)"
              placeholderTextColor={glassSurface.textMuted}
              autoCapitalize="words"
              accessibilityLabel="Unternehmen"
              testID="intro-company"
            />

            <Text style={styles.fieldLabel}>Paket, das dich interessiert</Text>
            <View style={styles.chipRow}>
              {PUBLIC_INTERESTS.map((choice) => {
                const active = packageChoice === choice;
                return (
                  <Pressable
                    key={choice}
                    onPress={() => setPackageChoice(choice)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={[styles.chip, active ? styles.chipActive : null]}
                  >
                    <Text style={[styles.chipLabel, active ? styles.chipLabelActive : null]}>
                      {AI_INFLUENZA_INTRO_PACKAGE_LABELS[choice]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.fieldLabel}>Wann passt es dir?</Text>
            <View style={styles.chipRow}>
              {AI_INFLUENZA_INTRO_WINDOWS.map((window) => {
                const active = preferredWindow === window;
                return (
                  <Pressable
                    key={window}
                    onPress={() => setPreferredWindow(window)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={[styles.chip, active ? styles.chipActive : null]}
                  >
                    <Text style={[styles.chipLabel, active ? styles.chipLabelActive : null]}>
                      {AI_INFLUENZA_INTRO_WINDOW_LABELS[window]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {industry && !goal && <GlowButton label="Beispiel für meine Branche übernehmen" accent="cyan" variant="secondary"
              onPress={() => setGoal(`Ich interessiere mich für den Wochenplan für ${industry.name}. Mein Ziel sind mehr ${industry.metric}. Welches Paket passt dazu?`)} />}
            <TextInput
              style={[styles.input, styles.inputMultiline]}
              value={goal}
              onChangeText={setGoal}
              placeholder="Worum geht es? (optional, max. 1200 Zeichen)"
              placeholderTextColor={glassSurface.textMuted}
              multiline
              numberOfLines={4}
              maxLength={AI_INFLUENZA_INTRO_LIMITS.goal.max}
              accessibilityLabel="Anliegen"
              testID="intro-goal"
            />

            <Pressable
              onPress={() => setConsent((current) => !current)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: consent }}
              style={styles.consentRow}
              testID="intro-consent"
            >
              <View style={[styles.checkbox, consent ? styles.checkboxActive : null]}>
                {consent ? <Text style={styles.checkMark}>✓</Text> : null}
              </View>
              <Text style={styles.consentText}>
                Ich bin einverstanden, dass meine Angaben zur Kontaktaufnahme gespeichert werden. Keine Weitergabe
                an Dritte, kein automatischer Werbeversand.
              </Text>
            </Pressable>

            {requestIntro.isPending ? (
              <View style={styles.busyRow}>
                <ActivityIndicator color={glassPalette.cyan} />
              </View>
            ) : (
              <GlowButton
                label="Erstgespräch anfragen"
                accent="cyan"
                variant="primary"
                disabled={!canSubmit}
                onPress={submitIntroRequest}
                testID="intro-submit"
              />
            )}

            {email.length > 0 && !validIntroEmail(email) ? <Text style={styles.error}>Bitte prüfe deine E-Mail-Adresse.</Text> : null}
            {confirmation ? <Text style={styles.success}>{confirmation}</Text> : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <Text style={styles.tinyNote}>
              Pflicht sind Name, E-Mail und die Einwilligung. Ohne Einwilligung wird nichts gespeichert.
            </Text>
          </GlassCard>
          </View>

          <GlassCard accent="purple" style={styles.card}>
            <Text style={styles.kicker}>WAS HIER NICHT PASSIERT</Text>
            <Text style={styles.small}>
              Keine Erfolgsgarantie und keine Reichweitenversprechen. Eine Anfrage löst keine Zahlung aus. Beim Growth-Pilot stimmen wir Kanal, Leistungen und Starttermin vor der Buchung ab. Werbebudget und laufende Kanalbetreuung sind nicht enthalten.
            </Text>
          </GlassCard>

          <LegalFooter />
        </ScrollView>
      </ScreenContainer>
    </GlassBackdrop>
  );
}

function createStyles() {
  return StyleSheet.create({
    content: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 48, gap: 16 },
    header: { gap: 12 },
    eyebrow: { color: glassPalette.magenta, fontSize: 11, letterSpacing: 2, fontWeight: "700" },
    title: { color: glassSurface.textPrimary, fontSize: 30, fontWeight: "800", lineHeight: 36 },
    lead: { color: glassSurface.textMuted, fontSize: 15, lineHeight: 22 },
    card: { padding: 18, gap: 10 },
    checkoutError: { color: glassPalette.amber, fontSize: 13, lineHeight: 19, fontWeight: "700" },
    kicker: { color: glassPalette.magenta, fontSize: 11, letterSpacing: 1.6, fontWeight: "700" },
    row: { gap: 2, paddingTop: 6 },
    stepLabel: { color: glassSurface.textPrimary, fontSize: 14, fontWeight: "700" },
    stepDetail: { color: glassSurface.textMuted, fontSize: 13, lineHeight: 19 },
    sectionTitle: { color: glassSurface.textPrimary, fontSize: 20, fontWeight: "800", paddingTop: 8 },
    packageHead: { flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "baseline", justifyContent: "space-between" },
    packageName: { color: glassSurface.textPrimary, fontSize: 18, fontWeight: "800" },
    price: { color: glassPalette.magenta, fontSize: 22, fontWeight: "800" },
    priceNote: { color: glassSurface.textMuted, fontSize: 12 },
    deliverables: { gap: 4, paddingVertical: 4 },
    deliverable: { color: glassSurface.textMuted, fontSize: 13, lineHeight: 19 },
    small: { color: glassSurface.textMuted, fontSize: 13, lineHeight: 20 },
    input: {
      backgroundColor: glassDepth.layer,
      borderColor: glassSurface.border,
      borderRadius: glassRadii.md,
      borderWidth: 1,
      color: glassSurface.textPrimary,
      fontSize: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    inputMultiline: { minHeight: 88, textAlignVertical: "top" },
    fieldLabel: { color: glassSurface.textMuted, fontSize: 12, letterSpacing: 0.6, paddingTop: 4 },
    chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: { minHeight: 44, justifyContent: "center",
      borderColor: glassSurface.border,
      borderRadius: glassRadii.pill,
      borderWidth: 1,
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    chipActive: { borderColor: glassPalette.cyan },
    chipLabel: { color: glassSurface.textMuted, fontSize: 12, fontWeight: "600" },
    chipLabelActive: { color: glassSurface.textPrimary },
    consentRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 4 },
    checkbox: {
      alignItems: "center",
      borderColor: glassSurface.border,
      borderRadius: 6,
      borderWidth: 1,
      height: 22,
      justifyContent: "center",
      width: 22,
    },
    checkboxActive: { borderColor: glassPalette.cyan },
    checkMark: { color: glassSurface.textPrimary, fontSize: 13, fontWeight: "800" },
    consentText: { color: glassSurface.textMuted, flex: 1, fontSize: 12, lineHeight: 18 },
    busyRow: { alignItems: "center", paddingVertical: 12 },
    success: { color: glassPalette.green, fontSize: 13, lineHeight: 19 },
    error: { color: glassPalette.red, fontSize: 13, lineHeight: 19 },
    tinyNote: { color: glassSurface.textMuted, fontSize: 11, lineHeight: 16 },
  });
}
