# Autonomer Deploy (Render-Alternative)

Betrieb ohne Render: Die App laeuft als Docker-Compose-Stack
(`docker-compose.prod.yml`) auf eigenem Docker-Host/VPS, die
Datenbank bleibt Neon. CI-Gate: `.github/workflows/autonomous-deploy.yml`.

## Voraussetzungen

- Docker-Host/VPS mit Docker + Compose-Plugin.
- `.env` aus `.env.example` abgeleitet (nicht einchecken!).
- `DATABASE_URL`: Neon-Projektverbindung (spiegelbildlich zum
  bestehenden GitHub-Secret `DATABASE_URL`, kein neues Secret).
- `APP_BASE_URL`: oeffentliche Basis-URL der Instanz.
- `METRICS_TOKEN`: Token fuer Metrik-Endpunkt (heimlich, stark).

## Start


```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs -f
```

Stoppen: `docker compose -f docker-compose.prod.yml down`

## Health & Deploys

```bash
# Health-Check (Exit 1 bei Fail)
APP_BASE_URL=http://127.0.0.1:8000 node scripts/autonomous-health.mjs

# Deploy-Skript (baut, startet, prueft)
node scripts/autonomous-deploy.mjs
```

CI: Der Workflow laeuft bei Push auf `main` (nur bei
Dockerfile/Compose/Skript/package.json-Aenderungen) sowie manuell
(`workflow_dispatch`).

## Nginx-Reverse-Proxy (Beispiel)

```nginx
server {
    listen 443 ssl;
    server_name app.cybersarah-ki.com;
    # TLS-Zertifikate per certbot (Let's Encrypt) erzeugen/erneuern:
    #   certbot --nginx -d app.cybersarah-ki.com
    ssl_certificate     /etc/letsencrypt/live/app.cybersarah-ki.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/app.cybersarah-ki.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```


- **503**: Service laeuft nicht oder Datenbank fehlt. Pruefen:
  `docker compose -f docker-compose.prod.yml ps` und `logs`,
  `DATABASE_URL` in `.env` gueltig? Health-Skript erneut laufen lassen.
- **Suspendierung**: Betrifft nur Render (Billing-Lock). Hier gibt es
  keine Suspendierung — der Dienst laeuft, solange der Host laeuft.
- **Port belegt**: `lsof -i :8000` — ggf. anderen Port in der
  Compose-Datei/`APP_BASE_URL` setzen.

## Unterschiede zu Render

| Aspekt | Render | Autonom (diese Anleitung) |
|---|---|---|
| Kosten/Billing | Abo, Billing-Lock möglich | Keine Plattform-Billing-Sperre |
| Kontrolle | Eingeschraenkt (Dashboard) | Volle Kontrolle (Host, Nginx, Docker) |
| Datenbank | Neon (wie hier) | Neon (unveraendert, Backups via Neon) |
| Betrieb | Verwaltet | Eigenverantwortlich (Updates, Backups, Monitoring) |

HTTP (Port 80) auf HTTPS weiterleiten; ACME-Challenge ausnehmen.

## Troubleshooting

