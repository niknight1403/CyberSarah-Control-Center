import { SprintQueue } from "@/components/SprintQueue";
import { VirtualQueue, BuyerCopies } from "@/components/VirtualQueue";
import {useMemo,useState} from "react";
import {Linking,Pressable,ScrollView,StyleSheet,Text,View} from "react-native";
import {ScreenContainer} from "@/components/screen-container";
import { AutonomousDraftsCard } from "@/components/glass/autonomous-drafts";
import { CreatorCapabilitiesCard } from "@/components/glass/creator-capabilities-card";
import { CreatorGrowthFeedbackCard } from "@/components/glass/creator-growth-feedback-card";
import { CreatorCommercialDraftsCard } from "@/components/glass/creator-commercial-drafts-card";
import {GlassBackdrop} from "@/components/glass/glass-backdrop";
import {GlassCard,GlowButton,StatusChip} from "@/components/glass/glass-primitives";
import {NavDrawer,NavDrawerButton,useNavDrawer} from "@/components/responsive/nav-drawer";
import { LegalFooter } from "@/components/legal/legal-footer";
import {glassPalette,glassSurface} from "@/lib/design/future-glass";
import {trpc} from "@/lib/trpc";
import {router,useLocalSearchParams} from "expo-router";
import {resolveRequestedPackage} from "@/lib/post-login-navigation-logic";
import {
  AI_INFLUENZA_DASHBOARD_VIEWS,
  buildAiInfluenzaHealthVerdict,
  formatEuroCents,
  formatPercent,
  readNumber,
  resolveAiInfluenzaDashboardView,
  type AiInfluenzaDashboardViewId,
} from "@/lib/ai-influenza-dashboard-logic";

function money(cents:number){return new Intl.NumberFormat("de-DE",{style:"currency",currency:"EUR",maximumFractionDigits:0}).format(cents/100);}

export default function AiInfluenzaTeamScreen(){
  const nav=useNavDrawer();
  const me=trpc.account.me.useQuery(undefined,{retry:false});
  const isAdmin=me.data?.role==="admin";
  const eliteAccess=trpc.aiInfluenzaTeam.adminEliteAccess.useQuery(undefined,{enabled:isAdmin,retry:false});
  const catalog=trpc.aiInfluenzaTeam.catalog.useQuery(undefined,{retry:false});
  const overview=trpc.aiInfluenzaTeam.overview.useQuery(undefined,{enabled:isAdmin,retry:false,refetchInterval:60_000});
  const leads=trpc.aiInfluenzaTeam.leadPipeline.useQuery(undefined,{enabled:isAdmin,retry:false,refetchInterval:60_000});
  const profit=trpc.aiInfluenzaTeam.profit.useQuery({windowDays:30},{enabled:isAdmin,retry:false,refetchInterval:60_000});
  const agents=trpc.aiInfluenzaTeam.agents.useQuery(undefined,{enabled:isAdmin,retry:false});
  const pilotReview=trpc.aiInfluenzaTeam.growthPilotReview.useQuery(undefined,{enabled:isAdmin,retry:false});
  const [growthOnly,setGrowthOnly]=useState(false);
  const introRequests=trpc.aiInfluenzaTeam.introRequests.useQuery({limit:20},{enabled:isAdmin,retry:false,refetchInterval:60_000});
  const industry=trpc.aiInfluenzaTeam.industryToday.useQuery(undefined,{enabled:isAdmin,retry:false,refetchInterval:300_000});
  const daily=industry.data;
  const personaSales=trpc.aiInfluenzaTeam.personaSales.useQuery(undefined,{enabled:isAdmin,retry:false,staleTime:60_000});
  const weekly=trpc.aiInfluenzaTeam.weeklyKpis.useQuery({weeks:8},{enabled:isAdmin,retry:false,refetchInterval:60_000});
  const priority=trpc.aiInfluenzaTeam.leadPriority.useQuery(undefined,{enabled:isAdmin,retry:false,refetchInterval:60_000});
  const media=trpc.mediaPipeline.status.useQuery(undefined,{enabled:Boolean(me.data),retry:false});
  const checkout=trpc.aiInfluenzaTeam.checkout.useMutation({
    onSuccess:result=>{void Linking.openURL(result.url);},
  });
  const sandbox=trpc.aiInfluenzaTeam.adminSandboxOrder.useMutation({
    onSuccess:()=>{void overview.refetch();},
  });
  const markIntro=trpc.aiInfluenzaTeam.markIntroRequestHandled.useMutation({
    onSuccess:()=>{void introRequests.refetch();},
  });
  const portal=trpc.aiInfluenzaTeam.portal.useMutation({
    onSuccess:result=>{void Linking.openURL(result.url);},
  });
  const visibleRequests=(introRequests.data?.requests??[]).filter(request=>!growthOnly || request.packageId==="growth");
  const packages=useMemo(()=>catalog.data?.packages??[],[catalog.data]);
  // Kommt der Besucher von der Verkaufsseite, ist sein Paket schon gewaehlt.
  const navParams=useLocalSearchParams<{package?:string}>();
  const requestedPackage=useMemo(
    ()=>resolveRequestedPackage(navParams.package,packages.map(p=>p.id)),
    [navParams.package,packages],
  );
  const [viewId,setViewId]=useState<AiInfluenzaDashboardViewId>("revenue");
  const activeView=resolveAiInfluenzaDashboardView(viewId);
  const health=buildAiInfluenzaHealthVerdict({
    databaseAvailable:Boolean(overview.data)&&!overview.error,
    openOrders:readNumber(overview.data?.counts,"orders"),
    waitingApprovals:readNumber(overview.data?.counts?.steps,"approval"),
  });

  return <GlassBackdrop accent="magenta">
    <ScreenContainer edges={["top","left","right"]} containerClassName="bg-transparent" safeAreaClassName="bg-transparent">
      <View style={s.topBar}>
        <NavDrawerButton {...nav.hamburgerProps} tint={glassPalette.magenta}/>
        <View style={{flex:1}}>
          <Text style={s.eyebrow}>CYBERSARAH · STUDIO</Text>
          <Text style={s.title}>AI Influenza Team</Text>
        </View>
        <StatusChip label="Mit Freigabe" accent="magenta"/>
      </View>
      <ScrollView contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
        {process.env.EXPO_PUBLIC_VC_ENABLED==="true" && me.data && <>
          {isAdmin && <VirtualQueue key={`review-${me.data.id}`}/>}
          <BuyerCopies key={`copies-${me.data.id}`}/>
        </>}
        <GlassCard accent="magenta" glow={2} style={s.card}>
          <Text style={s.kicker}>MARKETING UND UMSATZ</Text>
          <Text style={s.hero}>Vom ersten Entwurf bis zur Auslieferung</Text>
          <Text style={s.copy}>Hier siehst du die verfügbaren Pakete und den Stand deiner Aufträge. Externe Veröffentlichungen brauchen eine Freigabe.</Text>
          <View style={s.row}>
            <StatusChip label={media.data?.video.available?"Video bereit":"Video prüfen"} accent={media.data?.video.available?"green":"amber"}/>
            <StatusChip label={isAdmin?"Admin Control":"Customer View"} accent={isAdmin?"cyan":"blue"}/>
          </View>
          {isAdmin && <GlowButton label="Growth-Piloten verwalten" accent="cyan" onPress={()=>router.push("/growth-pilots")}/>}
          <GlowButton label="Persona-Kits öffnen" accent="cyan" variant="secondary" onPress={()=>router.push("/persona-kit")}/>
        </GlassCard>

        {isAdmin?<GlassCard accent="green" style={s.card}>
          <Text style={s.sectionTitle}>Elite · Administrator</Text>
          <Text style={s.copy}>{eliteAccess.data?.enabled?"Alle AI-Influenza-Adminfunktionen freigeschaltet – kostenlos, ohne Stripe und ohne Umsatzbuchung.":"Elite-Berechtigung wird geprüft …"}</Text>
          <StatusChip label={eliteAccess.data?.enabled?"ELITE AKTIV":"PRÜFUNG"} accent={eliteAccess.data?.enabled?"green":"amber"}/>
          {eliteAccess.error?<Text style={s.error}>{eliteAccess.error.message}</Text>:null}
          <Text style={s.notice}>Externe Veröffentlichungen, Kundennachrichten und kostenpflichtige Aktionen benötigen weiterhin Freigaben.</Text>
        </GlassCard>:null}

        <Text style={s.sectionTitle}>Ansichten</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.viewTabs}>
          {AI_INFLUENZA_DASHBOARD_VIEWS.map(view=><Pressable
            key={view.id}
            accessibilityRole="tab"
            accessibilityState={{selected:view.id===activeView.id}}
            onPress={()=>setViewId(view.id)}
            style={[s.viewTab,view.id===activeView.id&&s.viewTabActive]}>
            <Text style={[s.viewTabText,view.id===activeView.id&&s.viewTabTextActive]}>{view.title}</Text>
          </Pressable>)}
        </ScrollView>
        <GlassCard accent="cyan" style={s.card}>
          <Text style={s.kicker}>{activeView.title.toUpperCase()}</Text>
          <Text style={s.copy}>{activeView.purpose}</Text>
          {activeView.requiresAdmin&&!isAdmin?<Text style={s.notice}>Diese Ansicht ist nur für Administratoren freigegeben.</Text>:null}
        </GlassCard>

        <Text style={s.sectionTitle}>Pakete und Anfragen</Text>
        {packages.map(pkg=><GlassCard key={pkg.id} accent={pkg.id==="business"?"magenta":pkg.id==="growth"?"cyan":"blue"} style={s.card}>
          <View style={s.packageHead}><View style={{flex:1}}><Text style={s.packageName}>{pkg.name}</Text><Text style={s.price}>{pkg.pilot ? `${money(pkg.pilot.priceCents)} einmalig · ${pkg.pilot.durationDays} Tage` : pkg.bookingMode === "inquiry" ? "Auf Anfrage" : pkg.bookingMode === "unavailable" ? "Nicht buchbar" : `${money(pkg.monthlyPriceCents)} / Monat`}</Text></View><StatusChip label={pkg.id===requestedPackage?"deine Wahl":pkg.bookingMode==="checkout"?"Abo":pkg.bookingMode==="inquiry"?"Anfrage":"Gesperrt"} accent={pkg.id===requestedPackage?"magenta":"green"}/></View>
          {pkg.id===requestedPackage?<Text style={s.notice}>Dieses Paket hattest du auf der Verkaufsseite gewählt.</Text>:null}
          {(pkg.pilot?.deliverables ?? pkg.deliverables).map(item=><Text key={item} style={s.line}>• {item}</Text>)}
          <Text style={s.notice}>{pkg.hypothesisNotice}</Text>
          {isAdmin?<GlowButton
            label={sandbox.isPending?"Testauftrag wird erstellt …":`Admin-Testauftrag: ${pkg.name}`}
            accent="green"
            variant="secondary"
            disabled={sandbox.isPending}
            onPress={()=>sandbox.mutate({packageId:pkg.id})}
          />:null}
          {pkg.bookingMode==="checkout"?<GlowButton
            label={checkout.isPending?"Checkout wird vorbereitet …":`${pkg.name} buchen`}
            accent={pkg.id==="business"?"magenta":"cyan"}
            variant={pkg.id===requestedPackage?"primary":"secondary"}
            disabled={!me.data||checkout.isPending}
            onPress={()=>checkout.mutate({packageId:pkg.id})}
          />:pkg.bookingMode==="inquiry"?<GlowButton
            label={pkg.pilot?"Growth-Pilot anfragen":"Elite anfragen"}
            accent="cyan" variant="secondary"
            onPress={()=>router.push({pathname:"/ai-influenza",params:{interest:pkg.id}})}
          />:null}
        </GlassCard>)}
        {sandbox.data?<Text style={s.notice}>Admin-Testauftrag erstellt: {sandbox.data.orderId} · Testmodus, keine Zahlung, kein Umsatz.</Text>:null}
        {sandbox.error?<Text style={s.error}>{sandbox.error.message}</Text>:null}
        {checkout.error?<Text style={s.error}>{checkout.error.message}</Text>:null}

        <GlassCard accent="cyan" style={s.card}>
          <Text style={s.sectionTitle}>Stripe & Subscriptions</Text>
          <Text style={s.copy}>Checkout und Zahlungsstatus laufen über die vorhandene signaturgeprüfte CyberSarah-Stripe-Integration. Rechnungen, Kündigungen und Upgrades bleiben im Stripe-Kundenportal nachvollziehbar.</Text>
          <GlowButton label={portal.isPending?"Portal öffnet …":"Kundenportal öffnen"} accent="cyan" variant="secondary" disabled={!me.data||portal.isPending} onPress={()=>portal.mutate()}/>
          {portal.error?<Text style={s.error}>{portal.error.message}</Text>:null}
        </GlassCard>

                {isAdmin?<>
          {activeView.id==="revenue"?<>
            <Text style={s.sectionTitle}>Revenue Dashboard</Text>
            <View style={s.metrics}>
              <Metric label="Aufträge" value={overview.data?.counts.orders??"—"}/>
              <Metric label="Agent Tasks" value={overview.data?.counts.tasks??"—"}/>
              <Metric label="Leads" value={leads.data?.counts.total??"—"}/>
              <Metric label="Hot Leads" value={leads.data?.counts.hot??"—"}/>
              <Metric label="Kunden" value={leads.data?.counts.customers??"—"}/>
              <Metric label="Revenue 30d" value={formatEuroCents(profit.data?profit.data.recognizedRevenueCents:null)}/>
              <Metric label="Kosten 30d" value={formatEuroCents(profit.data?profit.data.totalCostCents:null)}/>
              <Metric label="Deckungsbeitrag" value={formatEuroCents(profit.data?profit.data.contributionCents:null)}/>
            </View>
          </>:null}

          <GlassCard accent="green" style={s.card}>
            <Text style={s.sectionTitle}>Die Woche im Funnel</Text>
            <Text style={s.copy}>{weekly.data?`Letzte ${weekly.data.report.weeks} Wochen · Stand ${weekly.data.report.generatedAt.slice(0,10)}`:"Kennzahlen werden geladen …"}</Text>
            <View style={s.metrics}>
              <Metric label="Checkouts gestartet" value={weekly.data?.report.totals.checkouts_started??"—"}/>
              <Metric label="Checkouts bezahlt" value={weekly.data?.report.totals.checkouts_completed??"—"}/>
              <Metric label="Anfragen" value={weekly.data?.report.totals.intro_requests??"—"}/>
              <Metric label="Gespräche" value={weekly.data?.report.totals.intro_calls_held??"—"}/>
              <Metric label="Rate Checkout" value={weekly.data?.report.rates.checkoutToPaid==null?"—":`${Math.round((weekly.data.report.rates.checkoutToPaid??0)*100)} %`}/>
              <Metric label="Rate Anfrage" value={weekly.data?.report.rates.requestToCall==null?"—":`${Math.round((weekly.data.report.rates.requestToCall??0)*100)} %`}/>
            </View>
            {weekly.data?<Text style={s.notice}>
              {`Prognose auf ${weekly.data.forecast.basis === "gemessen" ? "gemessenen Raten" : weekly.data.forecast.basis === "gemischt" ? "teils gemessenen Raten" : "Annahmen"} · Monat 1: ${formatEuroCents(weekly.data.forecast.scenarios[0]?.mrrCents??null)} · Monat 6: ${formatEuroCents(weekly.data.forecast.scenarios[2]?.mrrCents??null)}`}
            </Text>:null}
            {(weekly.data?.report.warnings??[]).map((warning)=><Text key={warning} style={s.notice}>{warning}</Text>)}
            {(weekly.data?.forecast.notes??[]).slice(0,2).map((note)=><Text key={note} style={s.notice}>{note}</Text>)}
            {weekly.error?<Text style={s.error}>{weekly.error.message}</Text>:null}
          </GlassCard>

          <GlassCard accent="green" style={s.card}>
            <Text style={s.sectionTitle}>Persona-Kaufwege · 30 Tage</Text>
            <Text style={s.notice}>Nur zuordenbare Erstkäufe. Der bezahlte Bruttobetrag ist kein Gewinn, keine Auszahlung und kein wiederkehrender Umsatz.</Text>
            {personaSales.isPending ? <Text style={s.copy}>Belege werden geladen …</Text> : null}
            {personaSales.isError || personaSales.data?.available === false ? <Text style={s.error}>Kaufdaten nicht verfügbar.</Text> : null}
            {personaSales.data?.personas.map((persona)=><View key={persona.id} style={s.agent}>
              <Text style={s.agentName}>{persona.name}</Text>
              <Text style={s.copy}>{persona.checkoutStarts} gestartete Checkouts · {persona.paidCheckouts} bestätigt bezahlt</Text>
              <Text style={s.notice}>{persona.paidCheckouts ? formatEuroCents(persona.paidCents) : "Noch kein zuordenbarer Zahlungsbeleg"}</Text>
            </View>)}
          </GlassCard>

          <GlassCard accent="cyan" style={s.card}>
            <Text style={s.sectionTitle}>Wen zuerst anrufen</Text>
            <Text style={s.copy}>{priority.data?`${priority.data.summary.hot} heiß · ${priority.data.summary.warm} warm · ${priority.data.summary.kalt} kalt · modelliertes Paketpotenzial ${formatEuroCents(priority.data.summary.expectedMonthlyCents)}/Monat`:"Priorisierung wird geladen …"}</Text>
            {priority.data?<Text style={s.notice}>Modellwert aus Lead-Priorität und Paketpreisen, ohne Abschlusswahrscheinlichkeit. Kein gebuchter Umsatz, keine Zahlungsbestätigung.</Text>:null}
            {(priority.data?.leads??[]).slice(0,3).map(lead=><View key={String(lead.id)} style={s.agent}>
              <Text style={s.agentName}>#{lead.rank} {lead.company||lead.email||"ohne Firma"} · {lead.band} ({lead.priorityScore})</Text>
              <Text style={s.line}>{lead.reason}</Text>
              <Text style={s.notice}>{lead.recommendedAction}</Text>
            </View>)}
            {priority.data&&priority.data.leads.length===0?<Text style={s.notice}>Noch keine Anfrage, die sich priorisieren ließe.</Text>:null}
            {priority.error?<Text style={s.error}>{priority.error.message}</Text>:null}
          </GlassCard>

          <GlassCard accent="cyan" style={s.card}>
            <Text style={s.sectionTitle}>Branchenplan für heute</Text>
            {daily ? <>
              <Text style={s.copy}>{daily.plan.date} · {daily.plan.product.name}</Text>
              <Text style={s.notice}>Produktagent · {daily.local ? "Katalogeintrag vorhanden" : "Vorschlag"} · {daily.stripe}</Text>
              <Text style={s.copy}>Reichweite · {daily.plan.metric}</Text>
              <Text style={s.copy}>Social Media · {daily.plan.personaId} · {daily.plan.platform}</Text>
              <Text style={s.copy}>{daily.plan.content}</Text>
              <Text style={s.notice}>{daily.draft ? daily.draft.title + " · " +
                (daily.draft.status==="pending"?"Freigabe offen":daily.draft.status==="approved"?"Freigegeben":"Abgelehnt") :
                "Vorschau · kein Beitrag eingereiht"}</Text>
              {daily.blocked && <Text style={s.error}>{daily.blocked}</Text>}
              <GlowButton label="Branchenplan ansehen" accent="cyan" onPress={()=>void Linking.openURL(daily.plan.product.url)} />
            </> : <Text style={s.notice}>{industry.error?"Tagesstatus nicht verfügbar":"Tagesstatus wird geladen …"}</Text>}
          </GlassCard>
          {/* Content-Entwuerfe des Funnels: Freigabe bleibt beim Menschen. */}
          {isAdmin && <SprintQueue />}
          <AutonomousDraftsCard kinds={["content"]} accent="cyan" />
          <CreatorCommercialDraftsCard />
          <CreatorCapabilitiesCard />
          <CreatorGrowthFeedbackCard />

          <GlassCard accent="magenta" style={s.card}>
            <Text style={s.sectionTitle}>Erstgespräche von der Verkaufsseite</Text>
            <Text style={s.copy}>{introRequests.data?`${introRequests.data.summary.open} offen · ${introRequests.data.summary.handled} erledigt · ${introRequests.data.summary.total} gesamt`:"Anfragen werden geladen …"}</Text>
            <GlowButton
              label={growthOnly?"Alle Anfragen anzeigen":"Nur Growth-Pilot anzeigen"}
              accent="cyan" variant="secondary" onPress={()=>setGrowthOnly(current=>!current)}
            />
            {growthOnly && introRequests.data && visibleRequests.length===0
              ? <Text style={s.notice}>Unter den zuletzt geladenen Anfragen ist kein Growth-Pilot.</Text> : null}
            {visibleRequests.slice(0,5).map(request=><View key={request.id} style={s.agent}>
              <Text style={s.agentName}>{request.name} · {request.company}</Text>
              <Text style={s.line}>{request.email} · Paket: {request.packageLabel} · Wunsch: {request.preferredWindowLabel}</Text>
              {request.goal?<Text style={s.line}>{request.goal}</Text>:null}
              <Text style={s.notice}>{request.handled?`erledigt${request.handledAt?" · "+request.handledAt.slice(0,10):""}`:"offen"} · Lead-Score {request.leadScore??"—"} ({request.leadTier??"—"})</Text>
              {request.handled?null:<GlowButton
                label="Als erledigt markieren"
                accent="green"
                variant="secondary"
                disabled={markIntro.isPending}
                onPress={()=>markIntro.mutate({requestId:request.id,handled:true})}
              />}
            </View>)}
            {introRequests.data&&introRequests.data.requests.length===0?<Text style={s.notice}>Noch keine Anfrage über die Verkaufsseite. Ein Eintrag entsteht nur durch eine echte Anfrage.</Text>:null}
            {introRequests.error?<Text style={s.error}>{introRequests.error.message}</Text>:null}
          </GlassCard>

          <GlassCard accent="cyan" style={s.card}>
            <Text style={s.sectionTitle}>Growth-Pilot · Interne Abnahme</Text>
            {pilotReview.isPending ? <Text style={s.notice}>Checkliste wird geladen …</Text> : null}
            {pilotReview.error ? <Text style={s.error}>Die interne Checkliste konnte nicht geladen werden.</Text> : null}
            {pilotReview.data?.steps.map(step => <View key={step.id} style={s.agent}>
              <Text style={s.agentName}>{step.title}</Text>
              <Text style={s.line}>{step.detail}</Text>
            </View>)}
          </GlassCard>

          {activeView.id==="agents"?<GlassCard accent="purple" style={s.card}>
            <Text style={s.sectionTitle}>AI Agent Team</Text>
            {(agents.data??[]).map(agent=><View key={agent.id} style={s.agent}>
              <Text style={s.agentName}>{agent.name}</Text>
              <Text style={s.copy}>{agent.mission}</Text>
              <Text style={s.notice}>Externe Aktionen: {agent.externalActionAllowed?"erlaubt":"nur mit Freigabe"}</Text>
            </View>)}
          </GlassCard>:null}

          {activeView.id==="leads"?<GlassCard accent="green" style={s.card}>
            <Text style={s.sectionTitle}>Lead Pipeline</Text>
            <Text style={s.copy}>Hot {leads.data?.counts.hot??0} · Warm {leads.data?.counts.warm??0} · Opt-out {leads.data?.counts.optedOut??0}</Text>
            <Text style={s.notice}>Externe Kontaktaufnahme ist nicht automatisch freigegeben. Quellen, Rechtsgrundlage und Opt-outs bleiben Bestandteil jedes Lead-Datensatzes.</Text>
          </GlassCard>:null}

          {activeView.id==="customers"?<GlassCard accent="cyan" style={s.card}>
            <Text style={s.sectionTitle}>Customer Management</Text>
            <Text style={s.copy}>Offene Aufträge: {overview.data?.counts.orders??"—"} · Agent Tasks: {overview.data?.counts.tasks??"—"} · Kunden im Netzwerk: {leads.data?.counts.customers??"—"}</Text>
            <Text style={s.notice}>Auftragsdetails, Workflow-Schritt und Lieferplan je Kunde liegen in der Auftrags-Engine; der Kundenweg ist gegen PostgreSQL getestet.</Text>
          </GlassCard>:null}

          {activeView.id==="content"?<GlassCard accent="purple" style={s.card}>
            <Text style={s.sectionTitle}>Content Factory</Text>
            <Text style={s.copy}>Video-Pipeline: {media.data?.video.available?"verfügbar":"nicht verfügbar"} · Entwürfe werden erst nach Qualitätsprüfung veröffentlicht.</Text>
            <GlowButton label="Studio: Creator Posting-Pack" accent="magenta" onPress={()=>router.push("/(tabs)/media-studio")}/>
            <Text style={s.notice}>Kein automatisches Publishing: Entwürfe laufen über die bestehenden Draft-/Freigabe-Gates.</Text>
          </GlassCard>:null}

          {activeView.id==="campaigns"?<GlassCard accent="amber" style={s.card}>
            <Text style={s.sectionTitle}>Campaign Manager</Text>
            <Text style={s.notice}>Noch keine Datenquelle für Kampagnen. Kanalplanung je Kunde folgt mit der Content-Pipeline (Sprint 6); hier wird keine Zahl angezeigt, solange sie nicht belegt ist.</Text>
          </GlassCard>:null}

          {activeView.id==="billing"?<GlassCard accent="cyan" style={s.card}>
            <Text style={s.sectionTitle}>Stripe & Subscriptions</Text>
            <Text style={s.copy}>Paketpreise: {packages.map(pkg=>`${pkg.name} ${pkg.pilot ? formatEuroCents(pkg.pilot.priceCents) + " einmalig" : pkg.bookingMode === "checkout" ? formatEuroCents(pkg.monthlyPriceCents) : pkg.bookingMode === "inquiry" ? "auf Anfrage" : "nicht buchbar"}`).join(" · ")||"—"}</Text>
            <Text style={s.notice}>Erkannter Umsatz stammt ausschließlich aus verifizierten Stripe-Events, nicht aus Paketpreisen.</Text>
          </GlassCard>:null}

          {activeView.id==="profit"?<GlassCard accent="green" style={s.card}>
            <Text style={s.sectionTitle}>Profit Analytics</Text>
            <Text style={s.copy}>Erkannter Umsatz: {formatEuroCents(profit.data?profit.data.recognizedRevenueCents:null)} · Kosten: {formatEuroCents(profit.data?profit.data.totalCostCents:null)} · Marge: {formatPercent(profit.data?profit.data.marginPct:null)}</Text>
            <Text style={s.notice}>Quelle: verifizierte Stripe-Invoices minus separat erfasste Cost-Events. Paketpreise werden nicht als Umsatz angenommen.</Text>
          </GlassCard>:null}

          {activeView.id==="autopilot"?<GlassCard accent="amber" style={s.card}>
            <Text style={s.sectionTitle}>Autopilot Control Center</Text>
            <Text style={s.copy}>Standardmodus: Assisted. Interne Analyse, Planung und Drafts dürfen autonom laufen. Zahlungen, Verträge, externe Sends, Veröffentlichungen und sensible Kundenaktionen benötigen bestehende Freigabe-/Policy-Gates.</Text>
            <Text style={s.notice}>Der Tages-Autopilot führt die Sparte mit aus und schaltet nur Guard-erlaubte Schritte weiter.</Text>
          </GlassCard>:null}

          {activeView.id==="health"?<GlassCard accent={health.level==="ok"?"green":health.level==="warn"?"amber":"magenta"} style={s.card}>
            <Text style={s.sectionTitle}>System Health & QA</Text>
            <View style={s.row}>
              <StatusChip label={health.label} accent={health.level==="ok"?"green":health.level==="warn"?"amber":"magenta"}/>
              <StatusChip label={media.data?.video.available?"Video bereit":"Video prüfen"} accent={media.data?.video.available?"green":"amber"}/>
            </View>
            {health.notes.map(note=><Text key={note} style={s.notice}>• {note}</Text>)}
          </GlassCard>:null}
        </>:null}
      
          <LegalFooter context="AI Influenza Team" />
        </ScrollView>
    </ScreenContainer>
    <NavDrawer {...nav.drawerProps}/>
  </GlassBackdrop>;
}

function Metric({label,value}:{label:string;value:string|number}){
  return <View style={s.metric}><Text style={s.metricValue}>{String(value)}</Text><Text style={s.metricLabel}>{label}</Text></View>;
}

const s=StyleSheet.create({
  topBar:{alignItems:"center",flexDirection:"row",gap:12,paddingHorizontal:16,paddingTop:10,paddingBottom:8},
  eyebrow:{color:glassPalette.magenta,fontSize:10,fontWeight:"900",letterSpacing:1.4},
  title:{color:glassSurface.textPrimary,fontSize:24,fontWeight:"900",marginTop:2},
  content:{gap:14,padding:16,paddingBottom:48},
  card:{gap:10},
  kicker:{color:glassPalette.magenta,fontSize:10,fontWeight:"900",letterSpacing:1.3},
  hero:{color:glassSurface.textPrimary,fontSize:22,fontWeight:"900",lineHeight:28},
  copy:{color:glassSurface.textSecondary,fontSize:12,lineHeight:18},
  row:{flexDirection:"row",flexWrap:"wrap",gap:8},
  sectionTitle:{color:glassSurface.textPrimary,fontSize:18,fontWeight:"900"},
  packageHead:{alignItems:"center",flexDirection:"row",gap:10},
  packageName:{color:glassSurface.textPrimary,fontSize:20,fontWeight:"900"},
  price:{color:glassPalette.cyan,fontSize:16,fontWeight:"900",marginTop:3},
  line:{color:glassSurface.textSecondary,fontSize:12,lineHeight:18},
  notice:{color:glassSurface.textMuted,fontSize:10,lineHeight:15},
  error:{color:glassPalette.amber,fontSize:12,lineHeight:18},
  metrics:{flexDirection:"row",flexWrap:"wrap",gap:8},
  metric:{backgroundColor:`${glassSurface.border}44`,borderColor:glassSurface.border,borderRadius:12,borderWidth:1,minWidth:96,flexGrow:1,padding:10},
  metricValue:{color:glassPalette.cyan,fontSize:17,fontWeight:"900"},
  metricLabel:{color:glassSurface.textMuted,fontSize:10,marginTop:3},
  agent:{borderTopColor:glassSurface.border,borderTopWidth:1,paddingTop:9,gap:4},
  agentName:{color:glassSurface.textPrimary,fontSize:13,fontWeight:"900"},
  viewTabs:{flexDirection:"row",gap:8,paddingVertical:2},
  viewTab:{borderColor:glassSurface.border,borderRadius:999,borderWidth:1,paddingHorizontal:12,paddingVertical:7},
  viewTabActive:{backgroundColor:`${glassPalette.cyan}22`,borderColor:glassPalette.cyan},
  viewTabText:{color:glassSurface.textMuted,fontSize:11,fontWeight:"800"},
  viewTabTextActive:{color:glassPalette.cyan},
});
