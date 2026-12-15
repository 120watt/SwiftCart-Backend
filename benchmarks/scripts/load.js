import { sleep } from 'k6';
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter, Rate, Trend } from 'k6/metrics';

const origin = 'http://127.0.0.1:3100';
const api = origin + '/api/v1';
const name = __ENV.SCENARIO || 'smoke';
const profiles = JSON.parse(open('../configurations/workloads.json'));
if (!Object.prototype.hasOwnProperty.call(profiles, name)) throw new Error('Unknown SCENARIO');
const profile = profiles[name];
const mixed = ['smoke', 'normal', 'soak'].includes(name);
const flash = name === 'flash';

function positive(key, defaultValue) {
  const value = Number(__ENV[key] || defaultValue);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(key + ' must be a positive integer');
  return value;
}

const productId = positive('PRODUCT_ID', flash ? 1 : 2);
const price = positive('PRICE', 10000);
const vus = positive('VUS', profile.vus);
const duration = __ENV.DURATION || profile.duration;
const scenario = flash
  ? { executor: 'shared-iterations', vus, iterations: positive('ITERATIONS', profile.iterations), maxDuration: duration }
  : name === 'arrival'
    ? { executor: 'constant-arrival-rate', rate: positive('RATE', profile.rate), timeUnit: '1s',
        preAllocatedVUs: vus, maxVUs: vus, duration }
    : { executor: 'constant-vus', vus, duration };

const tokens = new SharedArray('synthetic users', () => {
  if (!__ENV.TOKENS_FILE) return [];
  const values = JSON.parse(open(__ENV.TOKENS_FILE));
  if (!Array.isArray(values) || !values.length || values.some(t => typeof t !== 'string' || !t)) {
    throw new Error('TOKENS_FILE must contain a nonempty JSON array of tokens');
  }
  if (mixed && new Set(values.slice(0, vus)).size < vus) throw new Error('Use one synthetic customer per mixed VU');
  return values;
});

const accepted = new Counter('accepted');
const acceptedMs = new Trend('accepted_ms', true);
const dialFailures = new Counter('tcp_refused');
const otherNetwork = new Counter('other_transport_errors');
const httpErrors = new Counter('unexpected_http');
const connects = new Counter('timed_connects');
const wall = new Trend('checkout_wall_ms',true);
const attempts = new Counter('checkout_attempts');
const rejected = new Counter('stock_rejected');
const unexpected = new Counter('unexpected');
const errorRate = new Rate('unexpected_rate');
const requests = new Counter('workload_requests');
const requestMs = new Trend('workload_ms', true);
const productMs = new Trend('product_ms', true);
const completionMs = new Trend('client_completion_ms', true);
const completed = new Counter('client_confirmed');
const poll = __ENV.POLL === 'true';
if (poll && name !== 'checkout') throw new Error('Polling requires the checkout profile');

const thresholds = { unexpected_rate: ['rate<0.01'], workload_requests: ['count>0'] };
if (name !== 'read') thresholds.accepted = ['count>0'];
if (name === 'smoke') thresholds.unexpected = ['count==0'];
if (poll) thresholds.client_confirmed = ['count>0'];
if (flash) {
  const stock = positive('FLASH_STOCK', profile.stock);
  if (scenario.iterations < stock) throw new Error('Supply at least as many attempts as units');
  thresholds.accepted = ['count==' + stock];
  thresholds.checkout_attempts = ['count==' + scenario.iterations];
  thresholds.stock_rejected = ['count==' + (scenario.iterations - stock)];
}

export const options = {
  scenarios: { [name]: scenario },
  thresholds,
  maxRedirects: 0,
  summaryTrendStats: ['avg', 'min', 'p(50)', 'p(90)', 'p(95)', 'p(99)', 'max'],
  // Exclude high-cardinality order IDs from raw output.
  systemTags: ['name', 'status', 'method', 'scenario', 'expected_response', 'error_code'],
};

function parse(response) {
  try { return response.json(); } catch { return null; }
}

export function setup() {
  const run = __ENV.RUN_ID || 'local-' + Date.now();
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(run)) throw new Error('Invalid RUN_ID');
  if (mixed && vus > 1 && !tokens.length) throw new Error('Set TOKENS_FILE for multiple mixed users');
  const health = http.get(origin + '/health', { redirects: 0, tags: { name: 'health' } });
  const data = parse(health);
  if (health.status !== 200 || data?.service !== 'swiftcart' || data.status !== 'ok') {
    throw new Error('Local SwiftCart identity or health check failed');
  }
  if (name === 'read' || tokens.length) return { run };
  if (__ENV.TOKEN) return { run, token: __ENV.TOKEN };
  if (!__ENV.EMAIL || !__ENV.PASSWORD) throw new Error('Provide a synthetic customer for checkout');
  const login = http.post(api + '/auth/login', JSON.stringify({ email: __ENV.EMAIL, password: __ENV.PASSWORD }), {
    headers: { 'Content-Type': 'application/json' }, redirects: 0, tags: { name: 'login' },
  });
  const token = parse(login)?.token;
  if (login.status !== 200 || !token) throw new Error('Local login failed');
  return { run, token };
}

function record(response, ok) {
  requests.add(1);
  requestMs.add(response.timings.duration);
  unexpected.add(ok ? 0 : 1);
  errorRate.add(!ok);
}

function readProduct() {
  const response = http.get(api + '/products/' + productId, { tags: { name: 'product' } });
  const data = parse(response);
  const ok = response.status === 200 && data?.id === productId && data.price === price;
  record(response, ok);
  if (ok) productMs.add(response.timings.duration);
  return ok;
}

const expectedCheckout = flash ? http.expectedStatuses(202, 409) : http.expectedStatuses(202);

function buy(headers, run) {
  const key = run + '-' + exec.scenario.iterationInTest;
  attempts.add(1);
  const begin = Date.now();
  const response = http.post(api + '/checkout', JSON.stringify({ productId, quantity: 1, expectedPrice: price }), {
    headers: { ...headers, 'Idempotency-Key': key },
    responseCallback: expectedCheckout, tags: { name: 'checkout' },
  });
  wall.add(Date.now() - begin);
  if (response.timings.connecting > 0) connects.add(1);
  if (response.status === 0) {
    if (response.error_code === 1212 || /actively refused|connection refused/i.test(response.error || '')) dialFailures.add(1);
    else otherNetwork.add(1);
  }
  const order = parse(response);
  const ok = response.status === 202 && Number.isInteger(order?.id) && order.id > 0 && order.replayed === false;
  const soldOut = response.status === 409 && order?.error === 'OUT_OF_STOCK';
  if (response.status && !ok && !(flash && soldOut)) httpErrors.add(1);
  record(response, ok || (flash && soldOut));
  accepted.add(ok ? 1 : 0);
  rejected.add(soldOut ? 1 : 0);
  if (ok) {
    acceptedMs.add(response.timings.duration);
    return order.id;
  }
}

export default function (data) {
  if (name === 'read') {
    readProduct();
    return;
  }
  const token = tokens.length ? tokens[(exec.vu.idInTest - 1) % tokens.length] : data.token;
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
  if (!mixed) {
    const start = Date.now();
    const id = buy(headers, data.run);
    if (poll && id) {
      // An explicit client-observed measurement includes HTTP, any time waiting
      // for a pool connection, and the final status read. Separate from throughput.
      while (Date.now() - start < 15000) {
        const status = http.get(api + '/orders/' + id, { headers, tags: { name: 'poll' } });
        const result = parse(status);
        const ok = status.status === 200 && result?.id === id;
        record(status, ok);
        if (!ok) break;
        if (result.status === 'CONFIRMED') {
          completed.add(1);
          completionMs.add(Date.now() - start);
          return;
        }
        if (!['PROCESSING', 'PENDING'].includes(result.status)) break;
        sleep(0.02);
      }
      completed.add(0);
    }
    return;
  }
  if (readProduct()) {
    // Cart edits and buy-now checkout are independent operations on the same product.
    const add = http.post(api + '/cart/items', JSON.stringify({ productId, quantity: 1 }), {
      headers, tags: { name: 'cart-add' },
    });
    record(add, add.status === 200);
    if (add.status === 200) {
      const remove = http.del(api + '/cart/items/' + productId, null, { headers, tags: { name: 'cart-remove' } });
      record(remove, remove.status === 204);
      const id = buy(headers, data.run);
      if (id) {
        const status = http.get(api + '/orders/' + id, { headers, tags: { name: 'order' } });
        record(status, status.status === 200 && parse(status)?.id === id);
      }
    }
  }
  sleep(profile.thinkSeconds);
}
