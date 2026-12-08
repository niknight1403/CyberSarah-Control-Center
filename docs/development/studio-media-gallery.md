# Fertige Medien im Studio
Der Studio-Tab zeigt drei bestehende Persona-Vorschauen zuerst: Mira, Jules und Nika. Die Fotos und Original-MP4s aus dem Persona Studio (PR #353, Head `34e5449`) werden mit der App gebündelt. Die historischen SHA-256-Prüfsummen stehen in `assets/persona-media/verified-previews.json`. Es gibt keinen externen Abruf, keine Renderaktion beim Öffnen und keine Freigabe zur Kundenlieferung. Die Clips enthalten Text und Animation, aber keinen Ton.

Studio-Renderaufträge benötigen weiterhin eine manuelle Freigabe. Ein zurückgeliefertes MP4 kann im Browser oder im nativen Player geöffnet werden; die native Vorschau verwendet eine temporäre Datei im privaten App-Cache. Beim Verlassen des Tabs wird der Player freigegeben. Das ist weder ein serverseitiges Medienarchiv noch eine Publishing-Anbindung.

Prüfung: `npx vitest run tests/studio-finished-media.test.ts`; Dateien zusätzlich mit FFmpeg dekodieren. Für die Bundling-Prüfung: `npm run check` und `EXPO_OFFLINE=1 EXPO_NO_DOTENV=1 CI=1 npx expo export --platform web`.

## Creator Posting-Pack
Im Studio ein Foto oder einen Clip öffnen, Instagram, TikTok oder LinkedIn wählen, Caption und Kennzeichnung prüfen und beide Prüfpunkte bestätigen. Danach ist die Originaldatei als Web-Download bzw. über das native Teilen-Menü (inklusive Capacitor-APK) verfügbar. Die Caption ist separat kopier-/teilbar. Die vorgefertigten Clips sind echte H.264-MP4-Dateien (432 × 768, 7 Sekunden, stumm). Zuschnitt, Plattformvorgaben, tatsächlicher Upload und finale Kennzeichnung sind in der Ziel-App zu prüfen; der Export löst keinen Social- oder Zahlungsaufruf aus.

In der serverseitigen Creator-Registry ergänzt das Pack den Katalog „Creator Publishing-Check“ und verwendet die bestehenden Werkzeuge für Formatentwürfe und UTM-Links sowie die Briefing- und KI-Kennzeichnungs-Plugins. Individuell aktivierte Manifeste werden nicht automatisch überschrieben.

## Optionale Veröffentlichung
`STUDIO_PUBLISHING_ENABLED=1` ist ein separates Opt-in auf dem Server. Der Publishing-Autopilot muss ebenfalls aktiv sein. Die Redaktion prüft und bestätigt den genauen Beitrag, die Kanäle und den Termin. Dafür ist eine menschliche Admin-Sitzung erforderlich. Mehrfaches Bestätigen desselben Medien/Plattform/Termin-Tupels erzeugt keine doppelten Jobs. Die vorhandene verteilte Versandreservierung und Quarantäne für unbestätigten Versand bleiben aktiv.

Instagram versendet JPG oder MP4, TikTok benötigt MP4; LinkedIn, Threads, X und Bluesky nutzen in dieser Integration ausschließlich den sichtbaren Text. Bei Medienversand prüft der Worker vor dem Provider-Aufruf den exakten öffentlichen Studio-Assetpfad, Content-Type, Größe und SHA-256. Die Domain muss unter `PUBLIC_APP_ORIGIN` bzw. bestehender serverseitiger Public-Origin-Konfiguration hinterlegt sein. Eine gültige Verbindung wird nicht aus einem gesetzten Token abgeleitet: Die UI bezeichnet diese Vorprüfung nur als Konfiguration, nicht als verifizierten Live-Zugriff. Reale Posts werden erst nach Anbieterquittung als veröffentlicht angezeigt. Es werden keine Accounts automatisch verbunden und keine Posts für einen Test verschickt.
