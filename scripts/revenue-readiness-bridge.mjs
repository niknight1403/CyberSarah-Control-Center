/** Probe the configured HTTPS proxy prefix or the exact local SSH relay.
 * An authenticated request must never follow a redirect with the bridge key.
 */
export async function probeEngine(raw, key, fetchImpl = globalThis.fetch) {
  if (!key) return false;
  try {
    const base = new URL(raw);
    const local = base.protocol === 'http:' && base.hostname === '127.0.0.1' && base.port === '18741';
    if ((!local && base.protocol !== 'https:') || base.username || base.password || base.search || base.hash) {
      return false;
    }
    const prefix = base.pathname.replace(/\/+$/, '');
    const request = (route, options = {}) => {
      const url = new URL(base.origin);
      url.pathname = `${prefix}/api/${route}`;
      return fetchImpl(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(7000) });
    };
    const health = await request('healthz', { headers: { 'X-Revenue-Internal-Key': key } });
    if (!health.ok || (await health.json()).status !== 'ready') return false;
    const overview = await request('hara/overview', { headers: { 'X-Revenue-Internal-Key': key } });
    if (!overview.ok) return false;
    const rejected = await request('hara/scan', { method: 'POST' });
    return rejected.status === 403;
  } catch {
    return false;
  }
}
