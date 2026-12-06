import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";

const key = (process.env.STRIPE_TEST_SECRET_KEY ?? '').trim();
const tag = 'cs-pro-sandbox-' + (process.env.GITHUB_RUN_ID ?? 'local') + '-' + (process.env.GITHUB_RUN_ATTEMPT ?? '1');
const origin = 'https://api.stripe.com';
let phase = 'test credential guard';
let stepIndex = 0;
const cleanup = [];
let exit = 0;
let pool;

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
  phase = 'local database guard';
  const dbUrl = process.env.PRO_CHECKOUT_TEST_DB ?? '';
  if (dbUrl !== 'postgresql://postgres:postgres@127.0.0.1:5432/pro_checkout_ci') throw new Error('test database must be the isolated CI service');
  process.env.DATABASE_URL = dbUrl;
  const { Pool } = await import('pg');
  pool = new Pool({ connectionString: dbUrl, max: 2 });
  await pool.query(await readFile('tests/fixtures/stripe-pro-entitlements-ci.sql', 'utf8'));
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
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_' + randomBytes(24).toString('hex');
  process.env.APP_BASE_URL = 'https://example.com';
  process.env.STRIPE_PRICE_ID_PRO = price;
  delete process.env.STRIPE_PRICE_ID;
  const { createTierCheckoutSession, getBillingOverview, processStripeWebhook, StripeWebhookSignatureError } = await import('../server/billing.ts');
  const user = { id: 1, name: null, email: null, stripeCustomerId: customer, role: 'user' };
  const before = await getBillingOverview(user);
  if (before.tierActive || before.entitlements.includes('agent')) throw new Error('Unpaid user must not have Pro');
  const app = await createTierCheckoutSession(user, 'pro');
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
  
  // The hosted page above remains unpaid. Drive a separate real TEST
  // subscription using Stripe's documented test payment token.
  phase = 'activate Stripe test subscription';
  const method = await request('POST', '/v1/payment_methods', { type: 'card', 'card[token]': 'tok_visa' });
  if (method.livemode !== false || !/^pm_[A-Za-z0-9]+$/.test(method.id)) throw new Error('Test payment method required');
  const attached = await request('POST', '/v1/payment_methods/' + method.id + '/attach', { customer });
  if (attached.livemode !== false || attached.customer !== customer) throw new Error('Test customer confirmation missing');
  const sub = await request('POST', '/v1/subscriptions', {
    customer, default_payment_method: method.id,
    'items[0][price]': price, payment_behavior: 'error_if_incomplete',
    'metadata[cyberSarahUserId]': '1', 'metadata[tier]': 'pro',
  });
  const subId = tracked(sub, 'sub_', id => request('DELETE', '/v1/subscriptions/' + id));
  if (sub.status !== 'active' || !/^in_[A-Za-z0-9]+$/.test(sub.latest_invoice)) throw new Error('Test subscription not active');
  const invoice = await request('GET', '/v1/invoices/' + sub.latest_invoice);
  if (invoice.livemode !== false || invoice.status !== 'paid' || invoice.amount_paid !== 1990 || invoice.currency !== 'eur') {
    throw new Error('A paid test invoice for exactly 19.90 EUR is required');
  }
  console.log('PASS: Stripe returned a paid sandbox Pro invoice.');
  
  // Deliver real sandbox objects through the actual webhook handler. An
  // ephemeral signing secret simulates delivery locally, never to production.
  phase = 'signature, entitlement and replay gates';
  const { default: Stripe } = await import('stripe');
  const signer = new Stripe(key);
  async function deliver(id, type, object, created, badSignature = false) {
    const payload = JSON.stringify({ id, object: 'event', created, livemode: false, type, data: { object } });
    const header = signer.webhooks.generateTestHeaderString({
      payload, secret: badSignature ? 'whsec_intentionally_wrong' : process.env.STRIPE_WEBHOOK_SECRET,
    });
    return processStripeWebhook(Buffer.from(payload), header);
  }
  const created = Math.floor(Date.now() / 1000);
  const eventId = 'evt_' + tag.replaceAll('-', '_');
  let rejected = false;
  try { await deliver(eventId, 'invoice.paid', invoice, created, true); }
  catch (error) { rejected = error instanceof StripeWebhookSignatureError; }
  if (!rejected || (await getBillingOverview(user)).entitlements.includes('agent')) {
    throw new Error('Bad webhook signature altered entitlements');
  }
  const first = await deliver(eventId, 'invoice.paid', invoice, created);
  const updated = await getBillingOverview(user);
  if (!first.received || first.duplicate || updated.tier !== 'pro' || !updated.tierActive ||
      !updated.entitlements.includes('agent') || !updated.entitlements.includes('preview') ||
      updated.entitlements.includes('ki_provider')) throw new Error('Paid Pro entitlements incorrect');
  const again = await deliver(eventId, 'invoice.paid', invoice, created);
  if (!again.duplicate) throw new Error('Webhook replay was not deduplicated');
  const ledger = await pool.query('SELECT count(*)::int AS n FROM "billingSubscriptions" WHERE "userId" = 1');
  if (ledger.rows[0].n !== 1) throw new Error('Duplicate subscription row');
  console.log('PASS: Invalid signature rejected; signed paid event unlocked Pro once, with no Expert privilege.');
  
  phase = 'cancel sandbox subscription and revoke Pro';
  const ended = await request('DELETE', '/v1/subscriptions/' + subId);
  if (ended.livemode !== false || ended.status !== 'canceled') throw new Error('Test cancellation not confirmed');
  const itemIndex = cleanup.findIndex(record => record.id === subId);
  if (itemIndex >= 0) cleanup.splice(itemIndex, 1);
  await deliver(eventId + '_deleted', 'customer.subscription.deleted', ended, created + 1);
  const canceled = await getBillingOverview(user);
  const endMs = canceled.subscription?.currentPeriodEnd?.getTime();
  if (canceled.subscription?.status !== 'canceled' || !Number.isFinite(endMs) || endMs <= Date.now() ||
      !canceled.tierActive || !canceled.entitlements.includes('agent')) {
    throw new Error('Canceled subscription did not preserve the already paid term');
  }
  console.log('PASS: Canceled sandbox subscription retains Pro through the paid term.');
  const realNow = Date.now;
  try {
    Date.now = () => endMs + 1;
    const expired = await getBillingOverview(user);
    if (expired.tierActive || expired.entitlements.includes('agent') || !expired.entitlements.includes('chat')) {
      throw new Error('End of the paid term must revoke only Pro features');
    }
  } finally { Date.now = realNow; }
  console.log('PASS: Advancing the local test clock past the paid term removes Pro and keeps free chat.');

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
  await pool?.end();
  if (exit === 0) console.log('PASS: Test objects retired. No live payment or production webhook submitted.');
}
process.exitCode = exit;
