/** Hosted bridge is opt-in. The existing private loopback mode remains the default. */
export function hostedRevenueBridge(env: NodeJS.ProcessEnv): boolean {
  if (env.REVENUE_OS_INTEGRATION_HOSTED !== '1') return false;
  if (env.REVENUE_OS_INTEGRATION_ONLY !== '1' || env.RENDER !== 'true') {
    throw new Error('Hosted Revenue-Bridge erfordert den expliziten Render-Integrationsmodus');
  }
  return true;
}

/** Never allow the connection string to override verified TLS. */
export function hostedRevenueDatabase(raw: string | undefined, tlsOptions: object) {
  let target: URL;
  try { target = new URL(raw ?? ''); }
  catch { throw new Error('Hosted Revenue-DB: Konfiguration fehlt oder ist ungueltig'); }
  const parameters = [...target.searchParams];
  if (!['postgres:', 'postgresql:'].includes(target.protocol) || !target.hostname ||
      !target.username || !target.password || target.pathname.length < 2 || target.hash ||
      parameters.length !== 1 || parameters[0]?.[0] !== 'sslmode' ||
      parameters[0]?.[1] !== 'verify-full') {
    throw new Error('Hosted Revenue-DB erfordert PostgreSQL mit sslmode=verify-full');
  }
  // pg-connection-string may replace the explicit ssl object if sslmode is present.
  target.search = '';
  return { connectionString: target.toString(), ssl: { ...tlsOptions, rejectUnauthorized: true } };
}
