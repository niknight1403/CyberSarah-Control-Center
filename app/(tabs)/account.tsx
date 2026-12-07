/**
 * Sprint 173 — Konto-Screen auf "CyberSarah Future Glass" umgebaut.
 *
 * Logik (Auth, Session-Expiry-Handling, Billing-Checkout/Portal/Kündigung,
 * Rechnungsliste) bleibt unveraendert; ausschliesslich die visuelle Schicht
 * wird auf das verbindliche Glass-System (Sprint 168) uebertragen:
 * GlassBackdrop statt flachem Hintergrund, GlassCard statt Ad-hoc-Karte,
 * GlowButton statt handgebauter Buttons, StatusChip statt Role-Badge,
 * Typography/Tokens aus lib/design/future-glass statt Hartkodierungen.
 */
import { ScreenContainer } from "@/components/screen-container";
import { NavDrawer, NavDrawerButton, useNavDrawer } from "@/components/responsive/nav-drawer";
import { GlassBackdrop } from "@/components/glass/glass-backdrop";
import { GlassCard, GlowButton, StatusChip } from "@/components/glass/glass-primitives";
import { LegalFooter } from "@/components/legal/legal-footer";
import { trpc } from "@/lib/trpc";
import * as Auth from "@/lib/_core/auth";
import { accentAlpha, glassDepth, glassPalette, glassRadii, glassSpacing, glassSurface, glassType } from "@/lib/design/future-glass";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";

import { requestedOffer } from "@/lib/offer-navigation";
import { canStartNewAccountSubscription, shouldOfferAccountCheckout } from "@/lib/account-subscription-logic";
import { TIER_LABELS } from "@/lib/subscription-tiers-logic";

export default function AccountScreen() {
  const params = useLocalSearchParams<{ offer?: string; checkout?: string }>();
  const selectedOffer = requestedOffer(params.offer);
  const checkoutStarted = useRef(false);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [stripeProductQuery, setStripeProductQuery] = useState("");
  const [stripeShowInactive, setStripeShowInactive] = useState(false);
  // Sprint 30 — mobile Katalogpruefung: Filter, Befunde, manuelle Freigabe.
  const [stripeOnlyWithIssues, setStripeOnlyWithIssues] = useState(false);
  const [stripeVerdict, setStripeVerdict] = useState<"freigabefaehig" | "pruefen" | "blockiert" | undefined>(undefined);
  const [localUser, setLocalUser] = useState<Awaited<ReturnType<typeof Auth.getUserInfo>>>(null);
  const accountQuery = trpc.account.me.useQuery(undefined, { retry: false });
  const registerMutation = trpc.account.register.useMutation();
  const loginMutation = trpc.account.login.useMutation();
  const logoutMutation = trpc.auth.logout.useMutation();
  const billingQuery = trpc.billing.status.useQuery(undefined, { enabled: Boolean(localUser) || Boolean(accountQuery.data), retry: false });
  const checkoutMutation = trpc.billing.checkoutTier.useMutation();
  const publicOffers = trpc.billing.publicOffers.useQuery(undefined, { retry: false });
  const billingStatusKnown = !!billingQuery.data && !billingQuery.isError;
  const subscription = billingQuery.data?.subscription;
  const canBook = shouldOfferAccountCheckout({
    statusKnown: billingStatusKnown,
    status: subscription?.status,
    subscriptionExists: !!subscription,
    catalogAvailable: !!publicOffers.data && !publicOffers.isError,
  });
  const canManage = billingStatusKnown && !!billingQuery.data?.customerConfigured;
  const canCancel = canManage && !!subscription && !canStartNewAccountSubscription(subscription.status);
  const refetchBilling = billingQuery.refetch;
  const hasAccount = Boolean(localUser || accountQuery.data);
  useEffect(() => {
    if (!hasAccount) return;
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void refetchBilling();
    });
    if (typeof window !== "undefined") {
      const onFocus = () => { void refetchBilling(); };
      window.addEventListener("focus", onFocus);
      return () => { listener.remove(); window.removeEventListener("focus", onFocus); };
    }
    return () => listener.remove();
  }, [hasAccount, refetchBilling]);

  useEffect(() => {
    if (!hasAccount || params.checkout !== "success") return;
    // A redirect is not a payment receipt. Give Stripe time to sync the server state.
    const timers = [0, 2500, 6000, 12000].map((delay) =>
      setTimeout(() => { void refetchBilling(); }, delay));
    return () => timers.forEach(clearTimeout);
  }, [hasAccount, params.checkout, refetchBilling]);
  const portalMutation = trpc.billing.portal.useMutation();
  const cancelMutation = trpc.billing.cancel.useMutation();
  const invoicesQuery = trpc.billing.invoices.useQuery(undefined, { enabled: Boolean(localUser) || Boolean(accountQuery.data), retry: false });

  const [sessionExpired, setSessionExpired] = useState(false);

  useEffect(() => {
    void Auth.getUserInfo().then(setLocalUser);
  }, []);

  // Sprint 108 — Ehrliche Session-Anzeige: Lehnt der Server die Sitzung mit
  // UNAUTHORIZED ("Please login (10001)") ab, waehrend lokal noch ein Profil
  // liegt, ist der gespeicherte Token ungueltig (z. B. JWT-Rotation oder
  // abgelaufen). Der Stumpf-Zustand wird entfernt, statt einen aktiven
  // Administrator-Status aus dem Cache vorzutaeuschen.
  useEffect(() => {
    const error = accountQuery.error;
    if (!error) return;
    const code = (error as { data?: { code?: string } }).data?.code ?? "";
    const unauthorized = code === "UNAUTHORIZED" || error.message.includes("10001");
    if (!unauthorized || !localUser) return;
    let active = true;
    void (async () => {
      await Auth.removeSessionToken();
      await Auth.clearUserInfo();
      if (!active) return;
      setLocalUser(null);
      setSessionExpired(true);
      setMode("login");
      setMessage("Sitzung abgelaufen — bitte mit deinem Zugang neu anmelden.");
    })();
    return () => {
      active = false;
    };
  }, [accountQuery.error, localUser]);

  const user = accountQuery.data ?? localUser;
  const launch = trpc.billing.launchChecklist.useQuery(undefined, { enabled: accountQuery.data?.role === "admin", retry: false });
  const stripeAdminQuery = trpc.appStatus.integrationStatus.useQuery(undefined, { enabled: accountQuery.data?.role === "admin", retry: false, staleTime: 120_000 });
  const stripeCatalog = trpc.appStatus.stripeCatalog.useQuery(undefined, { enabled: false, retry: false });
  const stripeCampaign = trpc.appStatus.stripeCampaignDraft.useMutation();
  const stripeCatalogView = trpc.appStatus.stripeCatalogView.useQuery(
    {
      search: stripeProductQuery.trim() || undefined,
      activeOnly: !stripeShowInactive,
      onlyWithIssues: stripeOnlyWithIssues,
      verdict: stripeVerdict,
      limit: 20,
    },
    { enabled: false, retry: false },
  );
  const stripeProductRelease = trpc.appStatus.stripeProductRelease.useMutation();
  const stripeReleases = trpc.appStatus.stripeProductReleases.useQuery(undefined, {
    enabled: accountQuery.data?.role === "admin",
    retry: false,
    staleTime: 60_000,
  });
  const busy = registerMutation.isPending || loginMutation.isPending || logoutMutation.isPending;

  const persistAccount = async (result: { sessionToken: string; user: NonNullable<typeof user> }) => {
    await Auth.setSessionToken(result.sessionToken);
    await Auth.setUserInfo(result.user);
    setLocalUser(result.user);
    setPassword("");
    setMessage(result.user.role === "admin" ? "Administratorzugang ist vollständig aktiv." : "Anmeldung erfolgreich.");
    await accountQuery.refetch();
  };

  const submit = async () => {
    setMessage("");
    try {
      if (mode === "register") {
        await persistAccount(await registerMutation.mutateAsync({ email, password, ...(name.trim() ? { name: name.trim() } : {}) }));
      } else {
        await persistAccount(await loginMutation.mutateAsync({ email, password }));
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Die Anmeldung konnte nicht abgeschlossen werden.");
    }
  };

  const openCheckout = async (tier: "lite" | "pro" | "expert") => {
    if (checkoutStarted.current || !canBook ||
        !publicOffers.data?.offers.some((offer) => offer.tier === tier && offer.checkoutConfigured)) return;
    checkoutStarted.current = true;
    setMessage("");
    try {
      const result = await checkoutMutation.mutateAsync({ tier });
      await Linking.openURL(result.url);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Der Live-Checkout konnte nicht geöffnet werden.");
      void billingQuery.refetch();
    } finally {
      checkoutStarted.current = false;
    }
  };

  const openPortal = async () => {
    setMessage("");
    try {
      const result = await portalMutation.mutateAsync();
      await Linking.openURL(result.url);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Das Kundenportal konnte nicht geöffnet werden.");
    }
  };

  const logout = async () => {
    await logoutMutation.mutateAsync();
    await Auth.removeSessionToken();
    await Auth.clearUserInfo();
    setLocalUser(null);
    setMessage("Du wurdest sicher abgemeldet.");
    await accountQuery.refetch();
  };

  const navDrawer = useNavDrawer();
  return (
    <GlassBackdrop accent="purple">
      <ScreenContainer style={styles.transparent} containerClassName="bg-transparent" edges={["top", "left", "right", "bottom"]}>
        <ScrollView contentContainerStyle={styles.pageContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={styles.page}>
          <View style={styles.menuRow}>
            <NavDrawer {...navDrawer.drawerProps} />
            <NavDrawerButton {...navDrawer.hamburgerProps} />
          </View>
          <Text style={styles.eyebrow}>CYBERSARAH · KONTO</Text>
          <Text style={styles.title}>{sessionExpired && !user ? "Sitzung abgelaufen" : user ? "Dein Zugang" : mode === "login" ? "Anmelden" : "Konto erstellen"}</Text>
          <Text style={styles.lead}>{user ? "Sitzung, Berechtigungen und Verwaltungszugang werden hier sicher verwaltet." : "Melde dich an, um den Entwicklungsraum, KI-Provider und Verwaltungsfunktionen zu nutzen."}</Text>

          {user ? (
            <GlassCard accent="purple" glow={1} style={styles.card}>
              <Text style={styles.name}>{user.name || user.email || "CyberSarah Nutzer"}</Text>
              <Text style={styles.email}>{user.email || "Keine E-Mail-Adresse hinterlegt"}</Text>
              <View style={styles.roleRow}>
                <StatusChip label={user.role === "admin" ? "ADMINISTRATOR · VOLLER ZUGRIFF" : "STANDARDZUGANG"} accent={user.role === "admin" ? "purple" : "blue"} />
              </View>
              {user.role === "admin" ? <Text style={styles.adminCopy}>Alle Skills, Steuerungselemente und Administrationsfunktionen sind für dieses Konto freigeschaltet.</Text> : null}
              {user.role === "admin" ? (
                <>
                  <GlassCard accent="cyan" style={styles.billingCard}>
                    <Text style={styles.billingTitle}>STRIPE · DAUERVERBINDUNG</Text>
                    <Text style={styles.billingCopy}>
                      {stripeAdminQuery.data?.stripe?.message ??
                        (stripeAdminQuery.error ? "Stripe-Status momentan nicht erreichbar." : "Gespeicherte Server-Verbindung wird geprueft.")}
                    </Text>
                    <Text style={styles.billingCopy}>
                      Modus: {stripeAdminQuery.data?.stripe?.mode ?? "—"} · API-Schluessel: {stripeAdminQuery.data?.stripe?.keyConfigured ? "serverseitig gespeichert" : "nicht hinterlegt"}
                    </Text>
                    <Text style={styles.billingCopy}>
                      Katalogzugriff: {stripeAdminQuery.data?.stripe?.catalogReadable ? "verifiziert" : "noch nicht verifiziert"} · Webhook-Secret: {stripeAdminQuery.data?.stripe?.webhookSecretConfigured ? "hinterlegt" : "fehlt"}
                    </Text>
                    <GlowButton label="Stripe-Verbindung erneut pruefen" onPress={() => void stripeAdminQuery.refetch()} accent="cyan" variant="secondary" />
                    <GlowButton label="Stripe-Produktkatalog lesen" onPress={() => void stripeCatalog.refetch()} accent="cyan" variant="secondary" disabled={stripeCatalog.isFetching} />
                    {stripeCatalog.isFetching ? <Text style={styles.billingCopy}>Lese Stripe-Produkte und Preisvarianten …</Text> : null}
                    {stripeCatalog.error ? <Text style={styles.billingCopy}>Katalog nicht abrufbar. Admin-Leserechte und Render-Stripe-Konfiguration prüfen.</Text> : null}
                    {stripeCatalog.data ? (
                      <>
                        <Text style={styles.billingCopy}>
                          {stripeCatalog.data.productCount} Produkte · {stripeCatalog.data.priceCount} Preisvarianten ·
                          {stripeCatalog.data.complete ? " Katalog vollständig" : " Katalog unvollständig"}
                          {" · "}{stripeCatalog.data.mode === "test" ? "TESTDATEN" : "LIVE-DATEN"}
                        </Text>
                        <Text style={styles.billingCopy}>
                          Importierte lokale Angebote: {
                            stripeCatalog.data.localOfferStatus === "checked"
                              ? stripeCatalog.data.localOfferReconciliation?.importedOffersChecked ?? 0
                              : "Datenbank-Abgleich nicht verfügbar"
                          }
                          {" · "}Dubletten: {stripeCatalog.data.localOfferReconciliation?.duplicateProductIds.length ?? "—"}
                          {" · "}Verwaiste IDs: {stripeCatalog.data.localOfferReconciliation?.comparisonComplete
                            ? stripeCatalog.data.localOfferReconciliation.orphanProductIds.length
                            : "nicht vollständig verifiziert"}
                        </Text>
                        {stripeCatalog.data.problems.map(problem => (
                          <Text key={problem} style={styles.billingCopy}>Prüfen: {problem}</Text>
                        ))}
                        <TextInput
                          value={stripeProductQuery}
                          onChangeText={setStripeProductQuery}
                          placeholder="Stripe-Produkt suchen"
                          accessibilityLabel="Stripe-Produktkatalog durchsuchen"
                          style={styles.input}
                          autoCapitalize="none"
                        />
                        <GlowButton
                          label={stripeShowInactive ? "Nur aktive Produkte" : "Auch inaktive Produkte anzeigen"}
                          accent="cyan" variant="secondary"
                          onPress={() => setStripeShowInactive(!stripeShowInactive)}
                        />
                        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                          <GlowButton
                            label="Katalog mobil pruefen"
                            accent="cyan" variant="secondary"
                            disabled={stripeCatalogView.isFetching}
                            testID="stripe-catalog-view"
                            onPress={() => void stripeCatalogView.refetch()}
                          />
                          <GlowButton
                            label={stripeOnlyWithIssues ? "Alle Produkte" : "Nur mit Befunden"}
                            accent="cyan" variant="ghost"
                            onPress={() => setStripeOnlyWithIssues(!stripeOnlyWithIssues)}
                          />
                          <GlowButton
                            label="Filter: blockiert"
                            accent="red" variant={stripeVerdict === "blockiert" ? "primary" : "ghost"}
                            onPress={() => setStripeVerdict(stripeVerdict === "blockiert" ? undefined : "blockiert")}
                          />
                          <GlowButton
                            label="Filter: freigabefaehig"
                            accent="green" variant={stripeVerdict === "freigabefaehig" ? "primary" : "ghost"}
                            onPress={() => setStripeVerdict(stripeVerdict === "freigabefaehig" ? undefined : "freigabefaehig")}
                          />
                        </View>
                        {stripeCatalogView.isFetching ? <Text style={styles.billingCopy}>Pruefe Katalog …</Text> : null}
                        {stripeCatalogView.error ? <Text style={styles.billingCopy}>Katalogpruefung nicht verfuegbar.</Text> : null}
                        {stripeCatalogView.data ? (
                          <>
                            <Text style={styles.billingCopy}>
                              {stripeCatalogView.data.matched} Treffer · freigabefaehig {stripeCatalogView.data.facets.freigabefaehig} ·
                              {" "}Pruefung {stripeCatalogView.data.facets.pruefen} · blockiert {stripeCatalogView.data.facets.blockiert}
                              {" · "}{stripeCatalogView.data.mode === "test" ? "TESTDATEN" : "LIVE-DATEN"}
                            </Text>
                            {stripeCatalogView.data.note ? <Text style={styles.billingCopy}>{stripeCatalogView.data.note}</Text> : null}
                            {stripeCatalogView.data.rows.map(row => (
                              <View key={row.id} style={{ gap: 6, marginBottom: 12 }}>
                                <Text style={styles.billingCopy}>
                                  {row.name} · {row.priceCount} Preise · {row.active ? "aktiv" : "inaktiv"} ·
                                  {" "}{row.verdict}
                                  {row.defaultPrice ? ` · ${row.defaultPrice.currency.toUpperCase()} ${row.defaultPrice.amountMinor ?? "?"}` : ""}
                                </Text>
                                {row.blockers.slice(0, 3).map(blocker => (
                                  <Text key={`${row.id}-b-${blocker}`} style={styles.billingCopy}>Blockiert: {blocker}</Text>
                                ))}
                                {row.warnings.slice(0, 2).map(warning => (
                                  <Text key={`${row.id}-w-${warning}`} style={styles.billingCopy}>Pruefen: {warning}</Text>
                                ))}
                                <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
                                  <GlowButton
                                    label={
                                      stripeProductRelease.isPending && stripeProductRelease.variables?.productId === row.id
                                        ? "Speichere …"
                                        : row.verdict === "freigabefaehig"
                                          ? "Manuell freigeben"
                                          : "Freigabe blockiert"
                                    }
                                    accent="green"
                                    variant={row.verdict === "freigabefaehig" ? "primary" : "ghost"}
                                    disabled={!row.active || row.verdict === "blockiert" || stripeProductRelease.isPending}
                                    testID={`stripe-release-${row.id}`}
                                    onPress={() => void stripeProductRelease
                                      .mutateAsync({ productId: row.id, action: "approved" })
                                      .then(result => setMessage(`Freigabe gespeichert: ${result.verdict}. ${result.evidenceNote}`))
                                      .catch(error => setMessage(error instanceof Error ? error.message : "Freigabe nicht moeglich."))}
                                  />
                                  <GlowButton
                                    label="Freigabe zurueckziehen"
                                    accent="red" variant="ghost"
                                    disabled={stripeProductRelease.isPending}
                                    onPress={() => void stripeProductRelease
                                      .mutateAsync({ productId: row.id, action: "withdrawn" })
                                      .then(() => setMessage("Freigabe zurueckgezogen. Ereignis bleibt im Verlauf."))
                                      .catch(() => setMessage("Ruecknahme nicht moeglich."))}
                                  />
                                  <GlowButton
                                    label="Content-Paket vorbereiten"
                                    accent="cyan" variant="ghost"
                                    disabled={stripeCampaign.isPending || !row.active}
                                    onPress={() => void stripeCampaign.mutateAsync({ productId: row.id }).then(result => {
                                      setMessage(result.reason);
                                    }).catch(() => setMessage("Produktkampagnen-Entwurf konnte nicht gespeichert werden."))}
                                  />
                                </View>
                              </View>
                            ))}
                            {stripeReleases.data?.available && stripeReleases.data.events.length > 0 ? (
                              <Text style={styles.billingCopy}>
                                Letzte Freigaben: {stripeReleases.data.events.slice(0, 3)
                                  .map(event => `${event.productName} (${event.action}, ${event.verdict})`).join(" · ")}
                              </Text>
                            ) : null}
                          </>
                        ) : null}
                        <Text style={styles.billingCopy}>
                          Stripe bleibt read-only; Medienrechte und Affiliate-Freigabe sind nicht automatisch verifiziert.
                          {stripeCatalog.data.productCount > 12 ? " Es werden maximal zwölf passende Produkte angezeigt." : ""}
                        </Text>
                      </>
                    ) : null}
                  </GlassCard>
                  <GlassCard accent="green" style={styles.billingCard}>
                    <Text style={styles.billingTitle}>EXPERT-ZUGANG AKTIV</Text>
                    <Text style={styles.billingCopy}>
                      Dein Administratorzugang umfasst dauerhaft alle Expert-Funktionen.
                      Ein Abonnement oder Stripe-Checkout ist nicht erforderlich.
                    </Text>
                  </GlassCard>
                  <GlassCard accent="cyan" style={styles.billingCard}>
                    <Text style={styles.billingTitle}>NÄCHSTER UMSATZSCHRITT</Text>
                    <Text style={styles.billingCopy}>{launch.data ? launch.data.next.title : launch.isError ? "Prüfung nicht erreichbar." : "Konfiguration wird geprüft …"}</Text>
                    {launch.data ? <Text style={styles.billingCopy}>{launch.data.next.detail}</Text> : null}
                    <Text style={styles.billingCopy}>Konfigurationsprüfung. Kein Kauf-, Reichweiten- oder Umsatznachweis.</Text>
                  </GlassCard>
                  <GlowButton label="Admin-Control-Center öffnen" onPress={() => router.push("/admin")} accent="cyan" variant="secondary" testID="account-open-admin" />
                </>
              ) : (
                <GlassCard accent="green" style={styles.billingCard}>
                  <Text style={styles.billingTitle}>LIVE-ABRECHNUNG</Text>
                  {billingQuery.isError ? <Text style={styles.billingCopy} accessibilityRole="alert">Abostatus nicht verfügbar. Solange er nicht geprüft ist, startet kein neuer Checkout.</Text> : !billingStatusKnown
                    ? <Text style={styles.billingCopy}>Abostatus wird geladen …</Text>
                    : <Text style={styles.billingCopy}>{subscription
                      ? `Stufe: ${billingQuery.data?.tierLabel ?? "Lite"}${billingQuery.data?.tierActive ? "" : " (ruht)"} · Status: ${subscription.status}${subscription.cancelAtPeriodEnd ? " · Kündigung vorgemerkt" : ""}`
                      : "Kein Konto-Abonnement hinterlegt."}</Text>}
                  {params.checkout === "success" ? <Text style={styles.billingCopy}>Rückkehr vom Checkout. Für den Zugriff zählt die von Stripe bestätigte Freischaltung im Abostatus.</Text> : null}
                  {params.checkout === "cancelled" ? <Text style={styles.billingCopy}>Checkout abgebrochen. Hier wird keine Zahlung als bestätigt angezeigt.</Text> : null}
                  {billingStatusKnown && billingQuery.data?.lifecycle ? <Text style={styles.billingCopy}>
                    {billingQuery.data.lifecycle.reason}
                    {billingQuery.data.lifecycle.accessUntil ? ` · Zugriff bis ${new Date(billingQuery.data.lifecycle.accessUntil).toLocaleDateString("de-DE")}` : ""}
                  </Text> : null}
                  <GlowButton label="Abostatus aktualisieren" onPress={() => void billingQuery.refetch()} disabled={billingQuery.isFetching} accent="cyan" variant="secondary" />
                  {selectedOffer ? <Text style={styles.billingCopy}>Ausgewählter Tarif: {TIER_LABELS[selectedOffer]}. {canBook ? "Checkout erst nach Tarifwahl." : "Bestehende Abos bitte im Portal verwalten."}</Text> : null}
                  {publicOffers.isError ? <GlowButton label="Tarife erneut laden" onPress={() => void publicOffers.refetch()} accent="cyan" variant="secondary" /> : null}
                  {!publicOffers.isError && publicOffers.data?.offers.map((offer) => (
                    <View key={offer.tier} style={styles.billingCard}>
                      <Text style={styles.billingCopy}>{offer.label} · {offer.priceLabel}</Text>
                      <GlowButton
                        label={checkoutMutation.isPending && checkoutMutation.variables?.tier === offer.tier
                          ? "Checkout wird geöffnet …" : !offer.checkoutConfigured ? "Nicht online buchbar" : `${offer.label} wählen`}
                        onPress={() => void openCheckout(offer.tier)}
                        disabled={!canBook || !offer.checkoutConfigured || checkoutMutation.isPending || portalMutation.isPending}
                        accent="green"
                        variant={(selectedOffer ?? billingQuery.data?.tier) === offer.tier ? "primary" : "secondary"}
                      />
                    </View>
                  ))}
                  {canManage ? <GlowButton label={portalMutation.isPending ? "Portal wird geöffnet …" : "Abonnement verwalten"}
                    onPress={() => void openPortal()} disabled={portalMutation.isPending || cancelMutation.isPending || checkoutMutation.isPending}
                    accent="green" variant="secondary" testID="account-open-portal" /> : null}
                  {canCancel && subscription ? <GlowButton
                      label={subscription.cancelAtPeriodEnd ? "Kündigung vorgemerkt" : "Zum Periodenende kündigen"}
                      onPress={() => void (async () => {
                        try {
                          await cancelMutation.mutateAsync();
                          setMessage("Abostatus wurde aktualisiert. Prüfe unten, ob die Kündigung vorgemerkt ist.");
                          await billingQuery.refetch();
                        } catch (error) {
                          setMessage(error instanceof Error ? error.message : "Die Kündigung ist fehlgeschlagen.");
                        }
                      })()}
                      disabled={cancelMutation.isPending || subscription.cancelAtPeriodEnd}
                      accent="amber" variant="ghost" testID="account-cancel-subscription"
                    /> : null}
                  {(invoicesQuery.data?.invoices?.length ?? 0) > 0 ? (
                    <View style={styles.invoiceBlock}>
                      <Text style={styles.billingCopy}>Rechnungen:</Text>
                      {invoicesQuery.data!.invoices.slice(0, 5).map((invoice) => (
                        <Pressable key={invoice.id} disabled={!invoice.hostedInvoiceUrl} onPress={() => (invoice.hostedInvoiceUrl ? Linking.openURL(invoice.hostedInvoiceUrl) : undefined)} style={styles.invoiceRow}>
                          <Text style={styles.invoiceText}>{invoice.created ? new Date(invoice.created).toLocaleDateString("de-DE") : "—"} · {(invoice.amountTotal / 100).toFixed(2)} € · {invoice.status === "paid" ? "bezahlt" : invoice.status === "open" ? "offen" : "storniert"}</Text>
                        </Pressable>
                      ))}
                    </View>
                  ) : null}
                </GlassCard>
              )}
              <View style={styles.logoutRow}>
                <GlowButton label={busy ? "Abmeldung läuft …" : "Abmelden"} onPress={() => void logout()} disabled={busy} accent="red" variant="ghost" testID="account-logout" />
              </View>
            </GlassCard>
          ) : (
            <GlassCard accent="cyan" glow={1} style={styles.card}>
              <View style={styles.switchRow}>
                <Pressable onPress={() => setMode("login")} style={[styles.switchButton, mode === "login" && styles.switchButtonActive]} accessibilityRole="button">
                  <Text style={[styles.switchText, mode === "login" && styles.switchTextActive]}>Login</Text>
                </Pressable>
                <Pressable onPress={() => setMode("register")} style={[styles.switchButton, mode === "register" && styles.switchButtonActive]} accessibilityRole="button">
                  <Text style={[styles.switchText, mode === "register" && styles.switchTextActive]}>Registrieren</Text>
                </Pressable>
              </View>
              {mode === "register" ? <TextInput autoCapitalize="words" onChangeText={setName} placeholder="Name" placeholderTextColor={glassSurface.textMuted} style={styles.input} value={name} /> : null}
              <TextInput autoCapitalize="none" autoComplete="email" keyboardType="email-address" onChangeText={setEmail} placeholder="E-Mail-Adresse" placeholderTextColor={glassSurface.textMuted} style={styles.input} value={email} />
              <TextInput autoCapitalize="none" autoComplete={mode === "login" ? "current-password" : "new-password"} onChangeText={setPassword} placeholder="Passwort (mindestens 12 Zeichen)" placeholderTextColor={glassSurface.textMuted} secureTextEntry style={styles.input} value={password} />
              {busy ? (
                <View style={styles.busyRow}>
                  <ActivityIndicator color={glassPalette.cyan} />
                </View>
              ) : (
                <GlowButton label={mode === "login" ? "Sicher anmelden" : "Konto erstellen"} onPress={() => void submit()} disabled={busy || !email.trim() || !password} accent="cyan" variant="primary" testID="account-submit" />
              )}
            </GlassCard>
          )}
          {message ? <Text style={styles.message}>{message}</Text> : null}
        </View>
        
          <LegalFooter context="Konto" />
        </ScrollView>
      </ScreenContainer>
    </GlassBackdrop>
  );
}

const styles = StyleSheet.create({
  transparent: { backgroundColor: "transparent" },
  menuRow: { marginBottom: glassSpacing.md },
  page: { flexGrow: 1, paddingTop: glassSpacing.xl, width: "100%" },
  pageContent: { paddingBottom: glassSpacing.xl, paddingHorizontal: glassSpacing.md },
  eyebrow: { ...glassType.label, color: accentAlpha("cyan", 0.9), marginTop: glassSpacing.sm },
  title: { ...glassType.display, color: glassSurface.textPrimary, marginTop: glassSpacing.sm },
  lead: { ...glassType.body, color: glassSurface.textSecondary, lineHeight: 20, marginTop: glassSpacing.sm },
  card: { marginTop: glassSpacing.xl, padding: glassSpacing.lg },
  name: { ...glassType.headline, color: glassSurface.textPrimary },
  email: { ...glassType.body, color: glassSurface.textSecondary, marginTop: glassSpacing.xs },
  roleRow: { marginTop: glassSpacing.md },
  adminCopy: { ...glassType.caption, color: accentAlpha("cyan", 0.85), lineHeight: 18, marginTop: glassSpacing.md },
  billingCard: { marginTop: glassSpacing.lg, padding: glassSpacing.md },
  billingTitle: { ...glassType.label, color: glassPalette.green },
  billingCopy: { ...glassType.caption, color: glassSurface.textSecondary, lineHeight: 18, marginTop: glassSpacing.xs },
  tierRow: { flexDirection: "row", gap: glassSpacing.sm, marginTop: glassSpacing.md },
  invoiceBlock: { marginTop: glassSpacing.md },
  invoiceRow: { paddingVertical: 6 },
  invoiceText: { ...glassType.caption, color: glassSurface.textMuted },
  logoutRow: { marginTop: glassSpacing.lg },
  switchRow: { backgroundColor: glassDepth.layer, borderRadius: glassRadii.md, flexDirection: "row", marginBottom: glassSpacing.md, padding: 3 },
  switchButton: { alignItems: "center", borderRadius: glassRadii.sm, flex: 1, paddingVertical: 10 },
  switchButtonActive: { backgroundColor: accentAlpha("cyan", 0.16) },
  switchText: { ...glassType.caption, color: glassSurface.textSecondary },
  switchTextActive: { color: glassPalette.cyan },
  input: {
    backgroundColor: glassDepth.layer,
    borderColor: glassSurface.border,
    borderRadius: glassRadii.md,
    borderWidth: 1,
    color: glassSurface.textPrimary,
    fontSize: 14,
    marginTop: glassSpacing.sm,
    minHeight: 48,
    paddingHorizontal: glassSpacing.md,
  },
  busyRow: { alignItems: "center", justifyContent: "center", marginTop: glassSpacing.lg, minHeight: 48 },
  message: { ...glassType.caption, color: glassPalette.green, lineHeight: 18, marginTop: glassSpacing.md },
});
