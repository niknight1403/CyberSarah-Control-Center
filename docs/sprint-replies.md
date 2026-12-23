# Private Antwort auf ausdrückliche Anfrage

Die Integration benötigt einen autorisierten Vermittlungsdienst. Direkt von
Instagram oder TikTok gesendete Webhooks passen nicht zu diesem internen Vertrag.
Ohne freigeschaltete private Kommentarantwort auf dem jeweiligen Konto bleibt
der Kanal aus. Keine Ersatznachricht an einen Nutzernamen senden.

## Einrichtung

- VC_ENABLED=true, vorhandenes Schema vc, aktive synthetische Persona mit
  outbound_enabled, verifizierter offener Thread (instagram oder tiktok),
  gültige Identitäts-, Alters- und Kanalnachweise und Risikowert unter 50.
- VC_DM_BRIDGE als HTTPS-Endpunkt und VC_DM_KEY als Bearer-Secret einrichten.
  Für die Eingangsprüfung VC_DM_SIGNING_KEY getrennt hinterlegen. Beide
  Schlüssel müssen mindestens 32 Zeichen haben. Nur verifizierte Konten über
  VC_DM_IG_ACCOUNT bzw. VC_DM_TT_ACCOUNT verbinden. Keine Schlüssel in Git.
- Nach Freigabe und tatsächlicher Veröffentlichung in der Sprintansicht die
  Plattform-ID bestätigen. Angezeigte Antwort je Beitrag prüfen und freigeben.
  Über dieselbe Karte sperren. Änderungen an Text, Zielkonto, URL oder Beitrag
  entwerten die Freigabe. Bereits versandte Nachrichten bleiben bestehen.

## Vertrag des Vermittlungsdienstes

Vor der Übergabe muss der Dienst das Originalereignis, den Eigentümer des
Posts, den Autor und seine Zuordnung zum Thread verifizieren. Nur bei expliziter
Bitte um eine private Antwort, erlaubtem Zeitfenster und Plattformberechtigung
fortfahren. Keine Eigenkommentare, Widerrufe oder Anfragen mit mehreren Codes.
Keine direkten Nutzerdaten oder Kommentartexte übertragen.

POST /api/sprint/comment mit application/json. X-CS-Signature enthält
HMAC-SHA256 über die unveränderten JSON-Bytes mit VC_DM_SIGNING_KEY als
kleingeschriebenen Hexwert. Felder sind platform (ig oder tt), account
(Konto-ID), media (Plattform-ID des Posts), comment (Kommentar-ID), thread
(interne UUID), code (BROT1, SCHNITT1 oder MASS1), requested und
privateReplyAllowed (beide true), issuedAt (Unix-Sekunden, höchstens 5 Minuten
Abweichung). Pro Beitrag zählt nur der zugehörige Code.

Die ausgehende HTTPS-Anfrage enthält kind=private_comment_reply, channel,
account, media, comment, thread und body sowie einen Idempotency-Key. Der Dienst
muss diese Zuordnung und die Berechtigung vor Versand erneut kontrollieren und
darf nur nach Bestätigung durch die Plattform mit HTTP 2xx und {"sent":true}
antworten. Keine automatische Wiederholung bei unklarem Status. Höchstens eine
Antwort je Beitrag und Empfänger, keine weiteren Nachrichten oder Verkaufslinks.
