const key = (process.env.STRIPE_TEST_SECRET_KEY ?? '').trim();
const tag = 'cs-pro-sandbox-' + (process.env.GITHUB_RUN_ID ?? 'local') + '-' + (process.env.GITHUB_RUN_ATTEMPT ?? '1');
const origin = 'https://api.stripe.com';
let phase = 'test credential guard';
let stepIndex = 0;
const cleanup = [];
let exit = 0;

async function request(method, path, values) {
  const url = new URL(path, origin);
  if (url.origin !== origin || !url.pathname.startsWith('/v1/')) throw new Error('Stripe origin invariant');
  const response = await fetch(url, {
    method,
    redirect: 'error',
    headers: {
      authorization: 'Bearer ' + key,
      ...(method === 'POST' ? {
        'content-type': 'application/x-www-form-urlencoded',
        'idempotency-key': tag + '-' + (++stepIndex),
      } : {}),
    },
    body: values ? new URLSearchParams(values) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Stripe HTTP ' + response.status);
  }
  return response.json();
}

function tracked(result, prefix, close) {
  if (result.livemode !== false || typeof result.id !== 'string' ||
      !result.id.startsWith(prefix) || !/^[a-zA-Z0-9_]+$/.test(result.id)) {
    throw new Error('Object is not confirmed as belonging to test mode');
  }
  cleanup.push({ id: result.id, close });
  return result.id;
}

try {
  if (!/^(sk|rk)_test_[a-zA-Z0-9]+$/.test(key)) throw new Error('Test credential missing or invalid; no request sent');
  phase = 'test catalog read';
  const catalog = await request('GET', '/v1/prices?limit=1');
  if (!Array.isArray(catalog.data) || catalog.data.some(price => price.livemode !== false)) {
    throw new Error('Test-mode confirmation failed');
  }
  console.log('PASS: Stripe test credential accepted; no catalog data printed.');

  phase = 'isolated test product';
  const product = tracked(await request('POST', '/v1/products', {
    name: 'CyberSarah Pro – CI Test Only',
    'metadata[diagnostic]': tag,
  }), 'prod_', id => request('POST', '/v1/products/' + id, { active: 'false' }));

  phase = 'isolated Pro test price';
  const price = tracked(await request('POST', '/v1/prices', {
    product, currency: 'eur', unit_amount: '1990', 'recurring[interval]': 'month',
    'metadata[diagnostic]': tag,
  }), 'price_', id => request('POST', '/v1/prices/' + id, { active: 'false' }));

  phase = 'isolated test customer';
  const customer = tracked(await request('POST', '/v1/customers', {
    name: 'CyberSarah Pro – CI Test Only',
    'metadata[diagnostic]': tag,
  }), 'cus_', id => request('DELETE', '/v1/customers/' + id));

  // Import the actual app checkout only after the Stripe test key and all
  // fixture IDs have been verified. This CI process has no production credentials.
  phase = 'open test checkout through CyberSarah';
  process.env.STRIPE_MODE = 'test';
  process.env.STRIPE_SECRET_KEY = key;
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_ci_no_incoming_webhooks';
  process.env.APP_BASE_URL = 'https://example.com';
  process.env.STRIPE_PRICE_ID_PRO = price;
  delete process.env.STRIPE_PRICE_ID;
  const { createTierCheckoutSession } = await import('../server/billing.ts');
  const app = await createTierCheckoutSession({ id: 1, name: null, email: null, stripeCustomerId: customer }, 'pro');
  if (app.tier !== 'pro' || !/^cs_test_[a-zA-Z0-9]+$/.test(app.sessionId)) throw new Error('Checkout is not test-only Pro');
  // Record this ID for cleanup before the follow-up read can fail.
  cleanup.push({ id: app.sessionId, close: id => request('POST', '/v1/checkout/sessions/' + id + '/expire') });
  const session = await request('GET', '/v1/checkout/sessions/' + app.sessionId);
  if (session.livemode !== false || session.id !== app.sessionId ||
      session.customer !== customer || session.url !== app.url ||
      session.success_url !== 'https://example.com/account?checkout=success&tier=pro&session_id={CHECKOUT_SESSION_ID}' ||
      session.cancel_url !== 'https://example.com/account?checkout=cancelled&tier=pro') throw new Error('Unexpected app checkout contract');
  const checkout = new URL(session.url);
  if (session.status !== 'open' || session.mode !== 'subscription' || session.payment_status !== 'unpaid' ||
      session.amount_total !== 1990 || session.currency !== 'eur' || session.metadata?.tier !== 'pro' ||
      checkout.protocol !== 'https:' || checkout.hostname !== 'checkout.stripe.com') {
    throw new Error('Unexpected checkout response');
  }
  console.log('PASS: CyberSarah opened an unpaid Stripe sandbox Checkout Session for Pro, 19.90 EUR/month.');

} catch (error) {
  const message = error instanceof Error ? error.message : '';
  const safe = /^(Stripe HTTP \d{3}|Test credential missing or invalid; no request sent)$/.test(message) ? message : 'response or connection did not meet the safety gate';
  console.error('FAIL [' + phase + ']: ' + safe);
  exit = 1;
} finally {
  for (const { id, close } of cleanup.reverse()) {
    try {
      const result = await close(id);
      if (id.startsWith('cus_') ? result.deleted !== true || result.id !== id : result.livemode !== false) throw new Error('Cleanup mode mismatch');
    } catch {
      console.error('FAIL: site-isolated test object could not be retired; no live changes were attempted.');
      exit = 1;
    }
  }
  if (exit === 0) console.log('PASS: test session expired, test customer deleted, fixture price and product archived. No payment submitted.');
}
process.exitCode = exit;
