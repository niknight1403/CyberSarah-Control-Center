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

  phase = 'open test checkout';
  const session = await request('POST', '/v1/checkout/sessions', {
    mode: 'subscription',
    'line_items[0][price]': price, 'line_items[0][quantity]': '1',
    'metadata[tier]': 'pro', 'subscription_data[metadata][tier]': 'pro',
    'metadata[diagnostic]': tag,
    success_url: 'https://example.com/checkout-test/success',
    cancel_url: 'https://example.com/checkout-test/cancel',
  });
  tracked(session, 'cs_test_', id => request('POST', '/v1/checkout/sessions/' + id + '/expire'));
  const checkout = new URL(session.url);
  if (session.status !== 'open' || session.mode !== 'subscription' || session.payment_status !== 'unpaid' ||
      session.amount_total !== 1990 || session.currency !== 'eur' || session.metadata?.tier !== 'pro' ||
      checkout.protocol !== 'https:' || checkout.hostname !== 'checkout.stripe.com') {
    throw new Error('Unexpected checkout response');
  }
  console.log('PASS: Stripe opened an unpaid sandbox Checkout Session for Pro, 19.90 EUR/month.');

} catch (error) {
  const message = error instanceof Error ? error.message : '';
  const safe = /^(Stripe HTTP \d{3}|Test credential missing or invalid; no request sent)$/.test(message) ? message : 'response or connection did not meet the safety gate';
  console.error('FAIL [' + phase + ']: ' + safe);
  exit = 1;
} finally {
  for (const { id, close } of cleanup.reverse()) {
    try {
      const result = await close(id);
      if (result.livemode !== false) throw new Error('Cleanup mode mismatch');
    } catch {
      console.error('FAIL: site-isolated test object could not be retired; no live changes were attempted.');
      exit = 1;
    }
  }
  if (exit === 0) console.log('PASS: test session expired, fixture price and product archived. No payment submitted.');
}
process.exitCode = exit;
