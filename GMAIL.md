# Gmail für CyberSarah

Für den zentralen Transaktionsversand einschließlich Gastkäufen und Aufrufen des Outreach-Workers. Direkte Resend-Aufrufe für Rechnungserinnerungen und separate Marketing-Integrationen bleiben unverändert.

1. In Google Cloud die Gmail API aktivieren und einen OAuth-Webclient mit eigener autorisierter Weiterleitungsadresse verwenden.
2. Mit cybersarah1403@gmail.com den OAuth-Autorisierungscodefluss mit Offlinezugriff für openid, email und https://www.googleapis.com/auth/gmail.send abschließen. Den Code serverseitig gegen ein Refresh-Token tauschen.
3. Im Backend die geheimen Umgebungsvariablen GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET und GMAIL_REFRESH_TOKEN setzen. Keine Zugangsdaten ins Repository oder Chatfenster schreiben.
4. MAIL_PROVIDER=gmail setzen und neu bereitstellen. Ohne diese Einstellung bleibt Resend aktiv.
5. Unter /api/ready den Eintrag checks.email kontrollieren. Die Prüfung bestätigt Konto und Versandrecht. Die tatsächliche Zustellung separat mit einer autorisierten Testnachricht prüfen. Bei unklarem Versandstatus vor Wiederholung den Gesendet-Ordner kontrollieren.

Google-Anleitung https://developers.google.com/identity/protocols/oauth2/web-server

## Manuelles Render-Deployment über GitHub Actions

Alternativ zur direkten Einrichtung in Render unter Settings → Secrets and variables → Actions die drei GMAIL-Werte als Repository Secrets speichern. Erst danach die Repository-Variable MAIL_PROVIDER auf gmail setzen. Den Workflow Render Deploy auf main mit Ziel app ausführen, sobald die Änderung integriert ist. Der automatische Git-Deploy allein übernimmt keine GitHub Secrets.

Eine fehlende Variable behält die vorhandene Render-Konfiguration bei. Für die Rückkehr zu Resend ausdrücklich resend setzen und erneut deployen. Bei unvollständigen Gmail-Daten bricht der App-Deploy vor der ENV-Aktualisierung ab.
