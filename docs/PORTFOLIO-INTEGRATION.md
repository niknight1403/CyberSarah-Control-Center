# Portfolio-Integration: erste geprüfte Übernahmen

Ausgangspunkt: CyberSarah hat bereits einen Multi-Provider-Router, einen
Fähigkeitenkatalog, Swarm-/Subagenten-Funktionen, Revenue-OS, Content-Module
und ein eigenes Veröffentlichungsverfahren. Eine zweite Control Plane
würde bestehende Berechtigungen und Betriebswege verdoppeln. Übernommen werden
kleine nachprüfbare Bausteine, keine fremden Daten, Schlüssel oder Workflows
mit produktiven Schreibrechten.

| Geprüfter Quellbereich | Entscheidung |
| --- | --- |
| [Free Route Hunter](https://github.com/niknight1403/Free-Route-hunter/tree/d1ccc85) | OpenAI-kompatiblen Nur-Gratis-Vertrag übernommen: festes Modell `free`, `X-Route-Hunter-Free-Only: 1`, kein direkter Provider-Fallback. |
| [OpenHands Devbox](https://github.com/niknight1403/openhands-devbox/releases/tag/v1.4.0-android) | Getrennte Nachweise für Chat und Werkzeuge mit Ablaufzeit sowie APK-Signatur- und Prüfsummenkontrolle in CyberSarah übernommen. Kein zweiter Workspace-Dienst. |
| [Faceless Shorts Engine](https://github.com/niknight1403/Faceless-Shorts-Engine/tree/40ed596) | Begrenzte Provider-Aufrufe und Abkühlzeit als Muster übernommen. Keine zweite Videopipeline neben dem bestehenden Faceless-/Medien-Modul. |
| [NexusForge](https://github.com/niknight1403/Nexusforge/tree/49ddb02), [Agentforge2](https://github.com/niknight1403/Agentforge2/tree/48ac5ab) | Keine parallelen Go-/Hub-Runtimes oder neuen Zugriffsrechte. Der Agenten- und Fähigkeitenkatalog bleibt in der vorhandenen CyberSarah-Control-Plane. |
| [CyberSarah Revenue OS](https://github.com/niknight1403/cybersarah-revenue-os/tree/9e76cc2), [AutoMonetize Marketplace](https://github.com/niknight1403/villaforge-automonetize-ai-marketplace/tree/0a96682) | Kein zweites Billing, kein Import von Testzahlungen oder Kundendaten. Die vorhandenen Abrechnungs- und Freigabewege bleiben maßgeblich. |

## Eigene Free-Route-Hunter-Instanz prüfen

Die Karte **Plugins → Free Route Hunter** ist nur für Administratoren sichtbar.
Optional auf dem CyberSarah-Server `FREE_ROUTE_HUNTER_API_BASE` (exakt
`https://<vertrauenswürdiger-eigener-host>/v1`) und den separaten
`FREE_ROUTE_HUNTER_ROUTER_KEY` im Secret-Store setzen. Beides bleibt serverseitig.
Der Betreiber muss sicherstellen, dass der eigene Router den `free`-Vertrag
erfüllt und der verwendete Anbieteraccount keine bezahlten Ausweichrouten hat.
Die Prüfung ist standardmäßig nicht konfiguriert und startet erst über
**Gratis-Route prüfen**. Sie sendet ausschließlich zwei feste Testaufgaben,
führt kein Werkzeug aus und ändert kein produktives Routing. Umleitungen
werden abgelehnt. Pro Prozess werden parallele Prüfungen zusammengefasst und
Wiederholungen für 60 Sekunden begrenzt. Nach sechs Stunden gilt der Nachweis
als veraltet; ein Neustart setzt ihn auf „noch nicht geprüft“ zurück.

Im freien Android-Debug-Workflow enthält jedes neue APK-Artefakt außerdem
`SHA256SUMS.txt` und `BUILD-PROVENANCE.txt` (Commit, CI-Lauf, APK-Variante).
Mit `sha256sum -c SHA256SUMS.txt` lässt sich ein Download prüfen. Dieser
Build ist debug-signiert, kein neuer Produktionsrelease.
