# CyberSarah Starter und Growth in Betrieb nehmen

## Domain und Mail

1. Im DNS-Konto die öffentliche App-Domain mit Render verbinden und das ausgestellte TLS-Zertifikat prüfen. Erst danach die kanonische HTTPS-Adresse als `APP_BASE_URL` für Stripe-Rückleitungen setzen. Mail-Domain und App-Domain können getrennt sein.
2. In Resend die tatsächlich kontrollierte Absenderdomain hinzufügen. Die von Resend angezeigten SPF-, DKIM- und gegebenenfalls MX-Einträge exakt am angegebenen DNS-Namen hinterlegen. Bestehende SPF-Einträge desselben Namens berücksichtigen. DMARC am passenden `_dmarc`-Namen mit der vorhandenen Richtlinie abstimmen und die Ausrichtung anhand realer Header prüfen. Keine Provider-DNS-Werte aus Beispielen übernehmen.
3. `RESEND_API_KEY`, `RESEND_FROM_EMAIL` und `RESEND_WEBHOOK_SECRET` im Host hinterlegen. Der Domain-Check braucht Zugriff auf die Resend-Domainliste. `GET /api/email-health` muss `domainVerified: true` melden. Die neue Verkaufswarteschlange verwendet Resend. Andere vorhandene Mail-Flows behalten ihren bisherigen Provider.
4. Resend-Webhooks `email.delivered`, `email.bounced`, `email.complained` an `POST /api/billing/resend/webhook` senden. Im Control Center Zustellstatus und Versuche prüfen. Bei `review` den Anbieter anhand des Versandnachweises prüfen, bevor eine Nachricht erneut ausgelöst wird.

[Resend-Domains](https://resend.com/docs/dashboard/domains/introduction) · [Webhook-Signatur](https://resend.com/docs/webhooks/verify-webhooks-requests) · [Idempotenz](https://resend.com/docs/dashboard/emails/idempotency-keys)

## Stripe und erste bezahlte Lieferung

1. Test und Produktion in getrennten Deployments mit jeweils eigener Datenbank prüfen. `STRIPE_MODE`, API-Schlüssel und Webhook-Secret müssen dieselbe Stripe-Umgebung verwenden.
2. Stripe an `POST /api/billing/stripe/webhook` anbinden. Vorhandene Event-Abonnements erhalten und mindestens `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted` und `charge.refunded` in der Prüfung berücksichtigen. Signaturfehler müssen 400 liefern. Infrastrukturfehler müssen einen Retry auslösen. `stripe_webhook_events` enthält den Verarbeitungsbeleg.
3. Starter mit einem zu 299 EUR monatlich passenden Preis prüfen. In der Testumgebung die Checkout-Ereignisse und Zustellversuche verfolgen. Der produktive Gast-Checkout und die bestehende Live-Freigabe der Auslieferung bleiben auf echte Zahlungen beschränkt. `invoice.paid` allein ist kein Geldnachweis. Das neue Verkaufsjournal erwartet eine zugeordnete, erfasste EUR-Kartenzahlung mit gleicher Rechnungssumme. Mehrere Teilzahlungen, außerhalb von Stripe bezahlte Rechnungen und Einträge ohne eindeutigen Charge bleiben zur manuellen Abstimmung offen. Keine Auszahlung aus Testereignissen ableiten.
4. Growth im Control Center unter **AI Influenza Team → Growth-Piloten verwalten** öffnen. Eine echte Growth-Anfrage übernehmen und Branche, Herkunft und Kanal dokumentieren. Angebot, Umfang, Nutzungsrechte, Kundenzusage und Liefertermin festhalten. Erst dann die 999-EUR-Einmalrechnung bestätigen. Rechnung, PDF und Zahlungsbeleg in Stripe abstimmen.
5. Nach der Zahlung die Lieferung starten, Zeit und direkte Kosten erfassen und freigegebene Inhalte an den Kunden übergeben. Abnahme per Ticket oder dokumentierter Kundenfreigabe festhalten. Nach einem bezahlten Starter-Abschluss dessen Auftrags-ID zuordnen.

[Stripe-Webhooks](https://docs.stripe.com/webhooks/signature)

## Deckungsbeitrag und Betriebsgrenzen

`serviceSales.economics` rechnet pro Growth-Pilot. `serviceSales.saveStarterCosts` und `serviceSales.starterMonth` erfassen Starter-Kosten pro Auftrag und UTC-Kalendermonat. Letzterer liefert dokumentierte Kündigungen und Beiträge pro Auftrag. Rückerstattungen mindern hier den Beitrag im Monat des ursprünglichen Zahlungseingangs. Die Auswertung beginnt mit den im neuen Journal belegten Zahlungen. Vergangene Umsätze werden nicht rückwirkend importiert.

`SALES_STRIPE_ESTIMATED_FEE_BPS` ist ein gekennzeichneter Ersatz für eine fehlende EUR-Balance-Transaction-Gebühr. Die USt-Rücklage wird aus dem eingegangenen Bruttobetrag herausgerechnet. Die weitere Rücklage wird separat auf einen positiven Deckungsbeitrag angewandt. Die Sätze sind betriebliche Eingaben. Fehlende Werte lassen den betroffenen Beitrag offen. Gutschriften außerhalb des Stripe-Charge-Refunds sind manuell abzugleichen.
