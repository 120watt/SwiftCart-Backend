// Diagnostic only. Exactly one attempt per VU in each wave. No retry loop.
import http from 'k6/http';
import { sleep } from 'k6';
import { Counter } from 'k6/metrics';
const fail = [new Counter('wave1_errors'), new Counter('wave2_errors')];
const dial = [new Counter('wave1_refused'), new Counter('wave2_refused')];
export const options = {
  scenarios: { connect: { executor:'per-vu-iterations', vus:1000, iterations:2, maxDuration:'30s' } },
  noVUConnectionReuse: __ENV.FRESH==='true',
  maxRedirects: 0, thresholds: {http_req_failed:['rate<0.01']}
};
const url='http://127.0.0.1:3100/health';
export function setup(){if(http.get(url).json().service!=='swiftcart')throw Error('Expected Swift Cart')}
export default function(){
  const res=http.get(url);
  fail[__ITER].add(res.status===200?0:1);
  dial[__ITER].add(/actively refused|connection refused/i.test(res.error||'')?1:0);
  sleep(1);
}
