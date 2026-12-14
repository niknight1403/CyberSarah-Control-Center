# Reichweite zuerst messbar machen

Die öffentliche, auch ohne JavaScript lesbare Seite `/angebote` führt zu
zwei vorhandenen Angeboten: App-Entwicklung (`/landing`) und AI Influenza
Team (`/ai-influenza`). Sie erscheint in der Sitemap und kann ohne Login
geteilt werden. Suchmaschinen entscheiden selbst über die Indexierung;
diese Seite erzeugt weder Besuche noch Verkäufe von allein.

Der öffentliche Tarifkatalog kommt aus dem Server statt aus dem Expo-Bundle.
Er gibt nur Preise, Tarifumfang und den Konfigurationsstatus zurück, keine
Stripe-IDs oder Secrets. Im Testmodus ist der öffentliche Kauf-Einstieg
deaktiviert. Bei Live-Konfiguration wird lediglich der Einstieg angezeigt;
Stripe-Erreichbarkeit, aktiver Preis und erfolgreicher Zahlungseingang sind
damit nicht nachgewiesen. Die Auswahl Lite, Pro oder Expert bleibt über
Login und einmaliges Onboarding erhalten. Die Navigation selbst startet
keine Checkout-Session.

## Erster sinnvoller organischer Versuch

1. **Ein Angebot zuerst:** AI Influenza Team für kleine Marken und Creator,
   die regelmäßig Content brauchen. Ein reales Beispiel mit eigenen oder
   freigegebenen Medien zeigen; keine unbestätigten Reichweiten, Referenzen
   oder Umsatzversprechen.
2. **Kaufweg vor Verteilung prüfen:** Angebotsseite, Preis, mobile Ansicht,
   Kontoübergang und Sandbox-Checkout kontrollieren. Echte Zahlung nur
   aus einem vom Käufer bestätigten Checkout als Erfolg werten.
3. **Einen Kanal messen:** Erst nach Veröffentlichung den öffentlichen Link
   in einem vorhandenen eigenen Kanal teilen. Für die Auswertung tatsächliche
   Besuche und bestätigte Abschlüsse getrennt ansehen. Fehlen Daten, keine
   Conversion-Rate und keinen Umsatz aus Preis oder Konfiguration ableiten.

Das Konto zeigt Admins automatisch den nächsten Schritt aus der vorhandenen
Tarifkonfiguration: Angebot konfigurieren, fehlende Preisanzeige beheben
oder Kaufweg abnehmen und erst dann Reichweite aufbauen. Das legt keine
Kampagnen, Rechnungen, Kontakte, Anzeigen oder bezahlten Dienste an.

## Organischer Start für das KI-Influencer-Team

**Produkt zuerst:** Starter verkauft zwölf Beiträge, vier KI-Bilder und einen
Content-Plan pro Monat. Growth ist eine separate Kaufentscheidung, kein
automatisches Upselling. Vor einer Veröffentlichung verantwortet der Betreiber
Rechte, Kennzeichnung der synthetischen Inhalte und Freigabe. Keine fremden
Stimmen, fremden Markenmotive oder nicht belegten Testimonials einsetzen.

**Vorschlag für einen Beitrag im eigenen Kanal (nicht veröffentlicht):**
„Drei KI-Persönlichkeiten, ein Briefing: Mira erklärt, Jules zeigt, Nika
beantwortet die häufigste Frage. So entsteht aus einer Produktgeschichte eine
erste Content-Serie. Auf der Angebotsseite siehst du die fiktive Arbeitsprobe
und was im Starter-Paket enthalten ist:
https://app.cybersarah-ki.com/ai-influenza“

**Automatisierung ohne neue Ausgaben:** Interessenten wählen selbst Checkout
oder Erstgespräch. Nur bestätigte Stripe-Zahlungen gelten als Umsatz und
können Gastzugang auslösen. Der bestehende Agenten-Workflow darf intern
vorbereiten. Versand oder externe Veröffentlichung erst nach Freigabe und
nachgewiesenem Liefermaterial. Bei fehlender Zahlung, Kostenfreigabe,
Lieferprüfung oder Provider-Zugang bleibt die Aktion stehen.

**Nach sieben Tagen auswerten:** Reichweite im Veröffentlichungs-Kanal,
gestartete Checkouts und tatsächlich bezahlte Bestellungen getrennt betrachten.
Bei fehlenden Daten „unbekannt“ notieren; keine Identifikatoren oder neuen
Tracker dafür einführen und keine Einnahmen aus Klicks hochrechnen.
