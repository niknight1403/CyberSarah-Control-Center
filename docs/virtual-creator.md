# Digitale Creator-Assistenz

Standardmäßig deaktiviert. Kein Versand von Waren, keine Calls, keine automatische DM. Die beiden Schalter VC_ENABLED=true und EXPO_PUBLIC_VC_ENABLED=true erst nach Abnahme setzen. Backend nach Änderung neu starten, Expo neu bauen. Für den Sofortstopp die Persona deaktivieren und den Kanal beim Anbieter sperren. Bereits übertragene Dateien lassen sich nicht zurückholen.

## Einrichtung

1. In einer isolierten Datenbank mit psql -v ON_ERROR_STOP=1 -f server/virtual/schema.sql einmalig das Schema vc installieren. Betriebsrolle auf nötige Rechte begrenzen. Auditdaten gegen Änderung schützen. Vor Produktion Sicherung, Löschfristen und Zugriffsrechte prüfen.
2. VC_PRIVATE_ROOT auf ein dauerhaftes, verschlüsseltes privates Volume außerhalb aller statischen Verzeichnisse setzen. Nur der Dienst hat Zugriff. masters und copies getrennt halten. Alle Instanzen brauchen denselben Speicher. Kein öffentlicher Bucket und kein flüchtiges Containerdateisystem. VC_HMAC_KEY mit mindestens 32 zufälligen Zeichen im Secret Store hinterlegen. Rotation erfordert Migration der Zuordnungen.
3. Identitätsnachweis, Einwilligung, Rechte, KYC, Anbieterbedingungen und Altersnachweis extern prüfen. Nur ein vertrauenswürdiges Backend darf Personas, Angebote, Threads und checkout_bindings anlegen. Den Käufer über pseudonym("buyer", String(user.id)) aus policy.ts binden. Keine Klartext-Handles speichern. Altersstatus niemals aus Chattext oder Zahlung ableiten. Ungeprüfte Threads gesperrt lassen. Nur freigegebene Kanäle verwenden.
4. Vor der Zahlung die Referenz mit Thread, Angebot und Produkt verbinden. Stripe verwendet PaymentIntent-ID und metadata.vc=digital. Separaten Webhook /api/virtual/payment/stripe mit VC_STRIPE_WEBHOOK_SECRET für payment_intent.succeeded, charge.refunded und charge.dispute.created konfigurieren. Digistore24 verwendet order_id und Produktcode über /api/virtual/payment/digistore24 mit VC_D24_PASSPHRASE für on_payment, on_refund und on_chargeback. Zuordnung, Beträge, Währung und Rückabwicklung in isolierter Umgebung prüfen. Kein Checkout oder Abo-Lifecycle enthalten.
5. Als Admin über virtual.assets.upload ein privates Bild mit offer, version, rating, synthetic und data (Base64) hochladen. Bei Sonderwünschen order mitgeben. In der Teamansicht Vorschau und Kennzeichnung prüfen, Identitätsrisiken ausschließen und manuell entscheiden. Je Paket wird eine Bildversion ausgeliefert. Sonderwünsche erfordern zusätzlich manuelle Auftragsfreigabe. Persona-Schalter einzeln aktivieren.
6. Optional VC_DM_BRIDGE als freigegebenes HTTPS-Ziel und VC_DM_KEY als eigenes Bearer-Secret mit mindestens 32 Zeichen setzen. Die Bridge muss thread und channel auf zulässige Empfänger prüfen, den Idempotency-Key dauerhaft deduplizieren und sent=true erst nach bestätigtem Versand liefern. Unklare Zustellung manuell abgleichen. Keine automatischen Wiederholungen.
7. Käufer holen die Kopie nach Anmeldung selbst ab. Delivered bezeichnet Bereitstellung. Der einmal ausgegebene Link ist ein übertragbares Geheimnis mit drei Aufrufen in 24 Stunden. Vor Aktivierung URL-Pfade unter /api/delivery/, Header, tRPC-Inhalte und Antworten in Proxy, APM und Logs ausblenden. Linkvorschauen vermeiden. Keine Zustellung via E-Mail. Widerruf sperrt weitere Abrufe. Alte Kopien und verwaiste Dateien gemäß Löschkonzept bereinigen.

## Prüfung

In der Entwicklungsumgebung mit installierten Projektabhängigkeiten, kompatiblem Node und einer ausschließlich für diesen Test gestarteten lokalen PostgreSQL-Instanz (Benutzer und DB postgres, freies Schema vc) ausführen. Der Test erzeugt und entfernt sein Schema. Ohne VC_TEST_PORT wird der DB-Test übersprungen.

    npm install --prefix /tmp/vc-deps --no-save sharp@0.35.6
    export NODE_PATH=/tmp/vc-deps/node_modules
    VC_TEST_PORT=54837 node --import tsx --test tests/virtual-creator.integration.ts
    npm run check
    npm run build

Vor Freischaltung zusätzlich Expo auf Gerät, Rollen, Proxy-Redaktion, Bridge-Ausfälle, Wiederanlauf und Provider-Signaturen im Zielsystem prüfen.
