# Local load-test method

The [k6 script](../benchmarks/scripts/load.js) uses a single target, `http://127.0.0.1:3100`. It disables redirects and verifies the SwiftCart service name and health before any credentials or workload are sent. Only run this on disposable local data. Checkout consumes stock and mixed scenarios add and remove cart items. Use synthetic customers with empty carts.

See the [performance report](performance-report.md) for the actual runs and their limitations. The settings below describe reproducible workloads. Each example run is independent of the published evidence.

## Reproduce a small run

Start the local stack and seed it using the [README](../README.md). Check `/ready` and start the outbox publisher and worker for asynchronous processing. Use PowerShell 7 from the repository root. First check the executor configuration offline.

```powershell
k6 inspect --execution-requirements -e SCENARIO=flash benchmarks/scripts/load.js
```

For checkout, provide an unexpired customer JWT in the process environment as `TOKEN`. Alternatively set `EMAIL` and `PASSWORD` for a synthetic account. In that case k6 logs in once during setup. Avoid putting tokens in command arguments, logs or Git. For a single-user smoke run, this PowerShell example prompts for a token from the [login endpoint](api-reference.md) without echoing it.

```powershell
$env:TOKEN = Read-Host 'Local synthetic customer token' -MaskInput
$run = [guid]::NewGuid().ToString('N')
New-Item -ItemType Directory -Force -Path .local | Out-Null
try {
    k6 run --no-usage-report --new-machine-readable-summary=false --summary-export ".local/$run.json" -e SCENARIO=smoke -e RUN_ID=$run benchmarks/scripts/load.js
} finally {
    Remove-Item Env:TOKEN
}
```

For mixed scenarios with several users, provide `TOKENS_FILE=../../.local/tokens.json` via the process environment. This path is relative to the script, and the UTF-8 JSON array holds one token string per distinct synthetic customer. The array takes precedence over a single token. Each virtual user (VU) takes one slot. A single token can be reused by multiple VUs for pure checkout loads, which concentrates writes on one account. Report which model you used.

## Workloads

[Profile defaults](../benchmarks/configurations/workloads.json) can be overridden with k6 script variables such as `-e VUS=10 -e DURATION=15s`. Use `-e SCENARIO=...` to select a profile. Use a fresh alphanumeric `RUN_ID` for each measured or warm-up run. Hyphens and underscores are allowed. If omitted, setup generates a timestamp-based ID. The checkout key combines this ID with k6's scenario-wide iteration number.

| Profile | Default execution | Work in one iteration |
| --- | --- | --- |
| smoke | 1 VU, 3 s | Product detail, cart add and remove, buy one, fetch the order once, pause 500 ms |
| normal | 10 VUs, 30 s | Same operations, pause 250 ms |
| checkout | 10 VUs, 15 s | Buy one unit with a fresh key, immediately start the next attempt |
| flash | 50 VUs, 1,000 attempts, 2 min deadline | Buy one unit of the product with 100 initial units |
| read | 10 VUs, 15 s | Repeat the same product detail lookup |
| arrival | 50 starts/s for 20 s with 20 VUs available | Buy one unit at a scheduled iteration start |
| soak | 10 VUs, 5 min | Repeat the normal mix and sample resource use over time |

The flash workload targets product 1. All others use product 2. The expected unit price is 10,000 paise. `PRODUCT_ID` and `PRICE` override these values. Set `ITERATIONS` and `FLASH_STOCK` for a different contention experiment. The latter sets the expected number of accepted checkouts. It does **not** modify inventory. Set `RATE` for arrival tests. In flash mode, `DURATION` bounds the entire run. In the other profiles it controls how long to start iterations, after which k6 allows outstanding ones to finish.

The default application limit of 600 requests per IP per minute will interfere with a 1,000-attempt burst from one machine. For larger runs, use the [benchmark runner](../scripts/bench.mjs) with its documented local settings. If launching the API manually, set its process-local `RATE_LIMIT` high enough for the intended traffic on loopback only. Keep authentication limits in place. Re-seeding an existing product preserves its current stock.

## Comparing implementations

1. Record the revision, resource limits, seed, starting stock, process counts, pool size, worker prefetch, mock delay, failure rates and per-IP limit. The load generator shares the host with the application. Single-IP rate limits may become the bottleneck. Classify every 429 as unexpected.
2. Exercise the measured path briefly with a separate run ID. Wait for outstanding orders to reach a terminal state. Use a separate product for warm-up when stock is scarce. Reproduce the same starting conditions for every variant.
3. Change one setting at a time. Compare SQL and Redis admission on the same hot product. Compare synchronous and asynchronous processing with the same payment delay. Compare reads on the same product with caching enabled and disabled. Record three or more trials where practical. Include failures and preserve original exports.
4. Increase VUs gradually. A fixed set of VUs naturally slows down as responses take longer. The arrival profile keeps scheduling starts during slow responses. If every VU is busy, k6 can drop iterations. Check generator utilization, application CPU, pool waiters and queue backlog before drawing conclusions. Stop increasing demand when the host is constrained or accepted orders accumulate faster than they drain.
5. Wait for both the outbox and consumer to catch up. A ready queue depth of zero can coexist with unacknowledged deliveries. Compare the order and reservation rows with the starting inventory. With successful payments and no other writers, a 100-unit flash run requires 100 distinct confirmed units, zero available units, no outstanding holds and one durable order per accepted key. The k6 thresholds alone only verify HTTP outcomes.

## Reading an export

| Metric | Definition |
| --- | --- |
| `workload_requests`, `workload_ms` | Counter and client-side duration trend across workload requests. Built-in `http_reqs` also includes setup. |
| `checkout_attempts` | Number of buy requests started. Interrupted requests may lack a response sample. |
| `accepted`, `accepted_ms` | Count, per-second rate and latency for HTTP 202 with a positive order ID and `replayed=false`. A subsequent payment can still fail. |
| `stock_rejected` | HTTP 409 with `OUT_OF_STOCK`. Only flash treats these as expected. |
| `unexpected`, `unexpected_rate` | Failed status or response checks across workload requests, as count and fraction. A malformed 409 still fails the application-level check. |
| `product_ms` | Product read duration when HTTP status, product ID and price match. |
| `dropped_iterations` | Scheduled iterations k6 could not start. A missing series means the export contains no recorded drops. |

Duration trends use k6 request timing in milliseconds, covering send, wait and receive. Connection setup and application processing after the response fall outside that interval. Each trend includes mean, minimum, p50, p90, p95, p99 and maximum. Treat a trend without samples as unavailable. Counter rates use k6's elapsed-time denominator, which can include setup or finishing work. Inspect the actual summary and wall clock before comparing very short runs.

Use server-side in-flight request gauges for simultaneous work, database timestamps for durable completion and worker metrics for service time. The API's peak gauge covers the process lifetime, including any warm-up. Compare API event-loop utilization and event-loop delay separately. Each metrics scrape starts a new loop measurement interval, so use a single sampler for comparisons. A shorter HTTP response alone says nothing about how long JavaScript blocked the event loop.

## Automated suites

Run from the repository root with healthy infrastructure, compiled Node code and no other application processes. [The runner](../scripts/bench.mjs) overrides the defaults in the profile file. It sets a high per-IP limit only on the local test API and uses short-lived JWTs for synthetic customers. It creates a different trial SKU with the same price and starting inventory for each run. Warm-up traffic uses product 2.

| npm command | Workload |
|---|---|
| `npm run bench -- smoke` | One mixed VU for three seconds, without warm-up |
| `npm run bench -- normal` | Ten mixed VUs for 20 seconds |
| `npm run bench -- compare` | Three rounds of nine variants covering admission, payment timing, pools, prefetch, reads and flash |
| `npm run bench -- verify` | Three rounds covering sync, async, both client-observed profiles and flash |
| `npm run bench -- tune` | Three alternating pairs of prefetch 8 and 16 |
| `npm run bench -- capacity` | Eight seconds each at 10, 50, 100 and 250 VUs, then 150 scheduled checkouts/s for 15 seconds using 30 VUs |
| `npm run bench -- soak` | Ten mixed VUs for two minutes |

In the `verify` group, only the two client-observed profiles enable `POLL=true`. Each uses five VUs for four seconds and polls order status after acceptance with 20 ms between further requests. `client_completion_ms` measures elapsed wall time from submission through the first confirmed response. The harness checks that the number of client confirmations equals fresh acceptances. Polling adds extra HTTP operations. A latest status other than CONFIRMED at the 15-second cutoff fails the count comparison.

Run `npm run report` to regenerate the Markdown tables from raw exports. The published comparison graphic uses the two named historical capacity groups. Additional trials get their own timestamped table and remain separate from that graphic.
