#!/usr/bin/env bash
# Runs only on the GitHub-hosted CI runner; does not use any production credentials.
set -euo pipefail
umask 077
: "${RUNNER_TEMP:?Only run this on a disposable CI runner}"
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
migrations="${1:?Generated migrations directory required}"
shopt -s nullglob
sql=("$migrations"/*.sql)
(( ${#sql[@]} > 0 ))
work=$(mktemp -d "$RUNNER_TEMP/pg-revenue.XXXXXXXX")
container="revenue-ci-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
created=0
cleanup() {
  if (( created )); then docker rm -f -v "$container" >/dev/null 2>&1 || true; fi
  rm -rf "$work"
}
trap cleanup EXIT
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
export REVENUE_RO_PASSWORD="$(openssl rand -hex 32)"
export REVENUE_OS_API_KEY="$(openssl rand -hex 32)"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=localhost' \
  -addext 'subjectAltName=DNS:localhost' -keyout "$work/server.key" -out "$work/server.crt" >/dev/null 2>&1
docker run -d --name "$container" -e POSTGRES_PASSWORD -e POSTGRES_DB=revenue_contract \
  -p 127.0.0.1:15443:5432 postgres:16-bookworm >/dev/null
created=1
await_pg() {
  for i in {1..30}; do
    if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d revenue_contract >/dev/null 2>&1; then return; fi
    sleep 1
  done
  echo 'Isolated PostgreSQL did not reach ready state' >&2
  return 1
}
await_pg
docker cp "$work/server.key" "$container:/var/lib/postgresql/data/server.key"
docker cp "$work/server.crt" "$container:/var/lib/postgresql/data/server.crt"
docker exec -u root "$container" sh -ec '
  cd /var/lib/postgresql/data
  chown postgres:postgres server.key server.crt
  chmod 600 server.key
  { printf "hostnossl all all all reject\n"; cat pg_hba.conf; } > pg_hba.new
  chown postgres:postgres pg_hba.new
  mv pg_hba.new pg_hba.conf
'
docker exec "$container" psql -X -v ON_ERROR_STOP=1 -U postgres -d revenue_contract -c 'ALTER SYSTEM SET ssl = on' >/dev/null
docker restart "$container" >/dev/null
await_pg
for f in "${sql[@]}"; do
  docker exec -i "$container" psql -X -v ON_ERROR_STOP=1 -U postgres -d revenue_contract < "$f" >/dev/null
done
# Synthetic row on disposable schema only; proof that the HTTP route reads the database.
docker exec "$container" psql -X -v ON_ERROR_STOP=1 -U postgres -d revenue_contract \
  -c "INSERT INTO public.hara_proposals (titel, kanal, business_case, roi_erwartung) VALUES ('Isolierter Vertragstest','ci','ci','ci')" >/dev/null
# Run twice to prove the setup can be reapplied without expanding access.
for i in 1 2; do
  if ! docker exec -i -e REVENUE_RO_PASSWORD "$container" psql -X -v ON_ERROR_STOP=1 -U postgres -d revenue_contract \
    < scripts/sql/setup-revenue-readonly.sql >"$work/role.log" 2>&1; then
    echo 'Read-only role bootstrap rejected; verify table and role privileges' >&2
    exit 1
  fi
done
REVENUE_DB_CA_FILE="$work/server.crt" node ops/revenue-readiness/ci-verify.mjs
docker exec "$container" psql -X -v ON_ERROR_STOP=1 -U postgres -d revenue_contract \
  -c 'REVOKE SELECT ON public.subscription_invoices FROM revenue_os_ro' >/dev/null
REVENUE_EXPECT_UNAVAILABLE=1 REVENUE_DB_CA_FILE="$work/server.crt" node ops/revenue-readiness/ci-verify.mjs
