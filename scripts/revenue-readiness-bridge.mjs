/** Authenticated metadata-only proof. Never follows redirects or logs URLs/keys. */
export async function verifyRevenueSchemaBridge({ origin, key, contract }, request = fetch) {
  let endpoint;
  try {
    const base = new URL(origin);
    if (base.protocol !== 'https:' || base.username || base.password || base.port ||
        base.pathname !== '/' || base.search || base.hash || !key || key.length < 32) {
      return { ok: false, code: 'INVALID_CONFIGURATION' };
    }
    endpoint = new URL('/api/internal/revenue-readiness', base);
  } catch {
    return { ok: false, code: 'INVALID_CONFIGURATION' };
  }

  const opts = { method: 'GET', redirect: 'error', cache: 'no-store' };
  try {
    const unauthenticated = await request(endpoint, { ...opts, signal: AbortSignal.timeout(8000) });
    await unauthenticated.body?.cancel();
    if (![401, 403].includes(unauthenticated.status)) return { ok: false, code: 'AUTH_NOT_ENFORCED' };

    const response = await request(endpoint, {
      ...opts,
      headers: { 'X-Revenue-Internal-Key': key, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (response.status !== 200 || response.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' || !response.body) {
      await response.body?.cancel();
      return { ok: false, code: 'READINESS_UNAVAILABLE' };
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '';
    let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 2048) {
          await reader.cancel();
          return { ok: false, code: 'INVALID_SCHEMA_PROOF' };
        }
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    } finally { reader.releaseLock(); }
    const proof = JSON.parse(text);
    const expected = Object.keys(contract.queries);
    if (proof?.status !== 'ready' || proof?.version !== contract.version ||
        !Array.isArray(proof.tables) || proof.tables.length !== expected.length ||
        !expected.every(table => proof.tables.includes(table))) {
      return { ok: false, code: 'INVALID_SCHEMA_PROOF' };
    }
    return { ok: true, code: 'READY_ALL_EIGHT_TABLES' };
  } catch { return { ok: false, code: 'READINESS_UNAVAILABLE' }; }
}
