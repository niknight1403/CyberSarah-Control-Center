# Persona Studio: Angebote und Weg zur ersten echten Bestellung

## Was diese Lieferung enthält

- **Persona-Kits ohne Konto:** Mira (zwei getaktete Produktclip-Skripte), Jules (ein vollständiges Karussell), Nika (drei FAQ und ein Kurzvideo). Die Originaltexte liegen unter `public/persona-kits/` und sind direkt bearbeitbar. Die fiktiven Beispielbranchen sind keine Kundenreferenzen.
- **Bestehende Produktion:** Die Persona-Seiten führen zu Starter (299 € monatlich) oder Growth (999 € monatlich) aus dem bestehenden Katalog. Keine automatische Preisänderung und kein neuer Live-Stripe-Preis. Erst die Paketwahl öffnet den konfigurierten Checkout; Kundinnen und Kunden bestätigen bei Stripe.
- **Messung ohne neuen Tracker:** Die feste Persona-ID ist ein Angebots-Label, keine Personendaten. Das Admin-Dashboard unterscheidet zuordenbare Checkout-Starts von über Stripe bestätigten Erstkäufen. Kein Monatsumsatz, Nettoerlös oder Bankeingang aus diesen Zahlen ableiten. Unbekannte oder nicht passende Persona-IDs ändern das Paket nicht.

## Reihenfolge ohne neue Fixkosten

| Modell | Nächster konkreter Schritt | Nicht automatisch aktivieren |
| --- | --- | --- |
| Content-Abo für kleine Betriebe und Marken | Eigene redaktionelle Arbeitsproben zeigen; Paket und Turnaround mit einem realen Pilotauftrag prüfen; erst danach nach Kapazität ausbauen | Kontingente oberhalb gemessener Lieferung, Anzeigen, fremde Testimonials |
| Fertiges digitales Persona-Kit | Das vorhandene Gratis-Kit als Arbeitsprobe verwenden. Ein separat bezahltes Vollpaket erst nach fertigem Lieferartefakt, Rechten, Rückerstattungsweg und eigener Sandbox-Abnahme anbieten | Ungeprüfte Einmalpreis-ID, bestellbare leere Downloads, internationaler Checkout ohne geklärte Eignung |
| Eigene Persona-Kanäle | Für einen vorhandenen Kanal echte Clips aus den Kits produzieren, kennzeichnen und zum Persona-Studio verlinken | Ungeprüfte öffentliche Uploads, Massenvarianten, Werbeeinnahmen vor Kanalzulassung |

**Technik:** Stripe Checkout samt bestehenden Webhooks bleibt der Zahlungsweg. FFmpeg nutzt den vorhandenen Render-/Exportpfad für Schnitt, Untertitel und Größenkontrolle. Lokale Transkription mit whisper.cpp kann später optional zugeschaltet werden; kein dauerhaft laufender weiterer Dienst. Geplante Inhalte zuerst als Entwurf prüfen; externer Upload nur nach Freigabe und explizit privat, öffentliche Sichtbarkeit separat freigeben. Standalone-Plattformen oder KI-Abos werden nicht allein wegen einer Featureliste installiert.

**Rechenbeispiel, keine Prognose:** 5 Growth + 1 Starter = 5.294 € monatliches Bruttovolumen. 9 Growth + 4 Starter = 10.187 €. Beides vor Steuern, Zahlungsgebühren, Rückerstattungen und Produktionsaufwand. Es setzt aktive bezahlte Abos und nachgewiesene Lieferkapazität voraus. Freigegeben wird nicht nach einer Modellrechnung, sondern nach realen Rechnungen und Lieferbelegen. Den vollständigen Stripe-Sandbox-Weg einschließlich Lieferung vor dem Live-Start prüfen.

**Primärquellen:** [Stripe-Preise](https://stripe.com/de/pricing), [Stripe Billing](https://stripe.com/de/billing/pricing), [Stripe Fulfillment](https://docs.stripe.com/checkout/fulfillment), [FFmpeg](https://ffmpeg.org/legal.html), [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [YouTube-Regeln](https://support.google.com/youtube/answer/1311392), [EU-Transparenzleitlinien](https://digital-strategy.ec.europa.eu/en/policies/guidelines-ai-transparency-obligations).
