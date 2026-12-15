# Swift Cart checkout capacity investigation

15 December 2026 · Windows 11 build 26300 · AMD Ryzen AI 9 HX 370 · 24 logical processors · 23.1 GiB usable host RAM · Docker Desktop Linux VM with 11.24 GiB. All traffic stayed on this laptop. [The measurement ledger](../benchmarks/results/stress-ledger.md) links each timed run to the k6 export, terminal log, resource samples and consistency checks. [Earlier experiments](performance-report.md) cover other workloads.

## Why the initial stress tests failed

1. **Connection burst.** The supplied [500-VU log](../benchmarks/results/capacity-1797298180584/vu-500.k6.txt) contains 8,947 refusals in one wall-clock second. All 16,077 refusals in the [1,000-VU log](../benchmarks/results/capacity-1797297430790/vu-1000.k6.txt) occur in the first two one-second buckets. The API continued serving accepted orders after that burst and reached 1,000 simultaneous in-flight requests. A failed dial frees a closed-loop VU to try again immediately. That amplifies the count of failed attempts. The smoke workload includes sleeps and cart operations, so its 16.776 ms checkout p95 is not a load baseline.
2. **Database contention.** Once connected, all buyers target one inventory row. The old path held that row until a separate COMMIT for each order. With 16 pool slots, the 1,000-VU baseline reached 984 pool waiters and 15 blocked PostgreSQL sessions. An instrumented 30-second Windows control counted 699 HTTP errors and 699 pool acquisition timeouts. The corresponding Linux control counted 987 of each. Both had zero connection refusals. The five-second acquisition deadline accounts for those errors. The mock payment runs in a different process after the order has been accepted.
3. **Worker lag.** Faster admission moved work into RabbitMQ. An early Windows batch trial accepted 8,297 orders without errors but needed another 9.48 seconds to finish. Report both HTTP and durable completion timings. An empty ready queue alone cannot establish completion because deliveries may already be in flight.

### Isolating the Windows transport

- [The health-only k6 probe](../benchmarks/results/dial-1797298790192.json) ran two waves of 1,000 GETs, one request per VU per wave, without checkout, SQL, Redis or RabbitMQ. At 24 Go scheduler slots, the first waves refused 733 connections with listen backlog 511 and 737 with 8,192. One scheduler slot produced zero errors in all four waves with reuse enabled. Disabling reuse left the issue in both waves. Normal checkout trials kept connection reuse enabled.
- [The independent Node HTTP client](../benchmarks/results/tcp-1797298669939.json) opened 1,000 sockets successfully on each listener and reused them on the next wave. Its dial timing differs from k6. Windows reported a dynamic IPv4 port range of 49,152–65,535. There was no evidence of address exhaustion. Refusals happen before Express can return an HTTP status. The findings isolate pressure from concurrent Windows loopback connection establishment. They do not establish a specific kernel queue limit or driver defect.
- Native Windows k6 to a Docker-published port still saw 64,376 refusals in an eight-second control. Running the same k6 revision directly in the Linux API's network namespace kept the literal 127.0.0.1:3100 target and removed the Windows connection path. This is the primary topology. A separate Windows sensitivity check constrains only the generator's Go scheduling with `GOMAXPROCS=1`. It retains the VU count, executor, duration, requests, thresholds and retry behavior, but changes connection timing. Neither workaround establishes that a default Windows cold connection burst is fixed.
- Comparing Windows to Linux also changes Node versions, the Docker port-forwarding path and the k6 Go toolchain. Attribute backend gains to matched trials within a topology. The first six diagnostics were instrumented working-tree runs based on `d174920`. The 30-second controls used `3e46208`. Trial `1797298698373` used one Go scheduler slot before that setting was captured in metadata.

## What changed

- The Redis + asynchronous path groups requests already waiting on the same product and price. It starts immediately, caps each SQL transaction at 32 requests by default, and keeps a separate order, reservation and outbox row for every buyer. PostgreSQL debits the sum conditionally, advances the inventory revision by the order count and joins results back to the exact account/key. HTTP success follows commit. A partial match rolls back before the original single-order path resolves stock, price and key conflicts. Unknown commit outcomes propagate to the client. Only retry with the original key.
- A versioned Lua operation releases every hold in a committed group together. PostgreSQL remains authoritative. A five-second local queue deadline, capped by the Redis hold duration, and a 16,384-entry per-product/price bound limit waiting. A failed transaction can affect several customers. Grouping is local to one process. Independent replicas still depend on SQL constraints and locks. Setting `CHECKOUT_BATCH_SIZE=1` selects the original single-order path.
- The worker keeps the same 30 ms mock payment delay and order-ID decision. A single PostgreSQL statement locks the processing order, consumes only a held reservation, confirms the order and records the payment and processing marker atomically. Missing holds block confirmation. Declines retain the stock-return transaction. RabbitMQ delivery acknowledgement follows processing. Durable messages, publisher confirms, retries and dead lettering remain enabled.
- Higher prefetch permits concurrent mock payments. The project’s existing private environment is unchanged. Benchmark overrides are specific to child processes. The application still uses ordinary rate limiting outside benchmarks. The harness has always set its test limit to 1,000,000 per minute. No retry, think time, arrival-rate cap, longer pool deadline or relaxed error threshold was added to the checkout profile.

## Reproduce the comparison

Use a dedicated local Compose database with the large seed and no competing application or metrics scraper. The infrastructure stayed running between trials. History accumulated. One synthetic customer per VU buys one unit of a single new product worth 10,000 paise. Initial inventory is 1,000,000. k6 sends constant-VU requests with distinct keys, JWT verification and keep-alive, without sleeps, polling or retries. Each stress run uses a separate warm-up product for three VUs for one second and drains it first. Redis admission, caching, asynchronous processing, a 30 ms mock payment and zero injected payment or transient failures are common to all trials. A fresh HTTP 202 with a new valid ID counts as accepted. The k6 threshold remains strictly below 1% unexpected errors.

The following commands assume the workspace root, private environment, existing seeded data and free localhost ports 3100–3102. The harness uses the local application image for dependencies and mounts the freshly compiled `dist` read-only. The local Docker context must point to the same project's infrastructure. Run on the indicated revision to reproduce a historic control. Do not mix configurations across revisions.

```powershell
npm.cmd run build
docker compose up -d --no-recreate --wait db redis rabbit
docker compose --profile app build api
docker pull grafana/k6:2.4.0
# Original single-order control on 3e46208
node scripts/bench.mjs stress direct 8192 1000 30 8 16
# Optimized build starting at 5585b40
# Arguments after runtime are backlog, VUs, seconds, prefetch, pool per process, batch maximum.
foreach ($v in 100,250,500,750,1000,2000) {
  node scripts/bench.mjs stress direct 8192 $v 30 64 16 32
  if ($LASTEXITCODE -ne 0) { break }
}
node scripts/bench.mjs stress direct 8192 1000 30 96 32 32
node scripts/bench.mjs stress direct 8192 1000 120 96 32 32
node scripts/stress-report.mjs
Get-Content scripts/audit-checkout.sql -Raw | docker compose exec -T db psql -X -U swiftcart -At -v ON_ERROR_STOP=1
```

Runtime `win` uses Windows k6 and Windows Node processes. `linux` uses Windows k6 against published Linux ports. `direct` uses Linux k6 and the API's loopback network namespace. The latter does not inherit host Go settings. For the native controls use `node scripts/dial.mjs` and `node scripts/tcp-probe.mjs` with only the infrastructure running. The environment file in each trial records versions. k6 revision dd9395906d was common to Windows and Linux. Tests used PostgreSQL 17.12, Redis 7.4.12 and RabbitMQ 4.4.1.

## Measured comparison at 1,000 VUs

| Linux loopback, 30 s | Accepted / attempts | Accepted/s | Errors | Accepted p50 / p95 / p99 ms | SQL completion p95 ms | Drain ms |
|---|---:|---:|---:|---:|---:|---:|
| [Original, pool 16, prefetch 8](../benchmarks/results/stress-1797298884630/vu-1000.run.json) | 5,429 / 6,416 | 152.9 | 15.38% | 5,246 / 6,672 / 6,932 | 337 | 8 |
| [Batched, pool 16, prefetch 64](../benchmarks/results/stress-1797299246062/vu-1000.run.json) | 33,225 / 33,225 | 1,083.7 | 0% | 873 / 1,206 / 2,574 | 12,330 | 12,707 |
| [Batched, pool 32, prefetch 96](../benchmarks/results/stress-1797299380735/vu-1000.run.json) | 34,463 / 34,463 | 1,112.2 | 0% | 869 / 1,050 / 2,314 | 114 | 29 |

The 16-slot worker pool averaged 96.8% busy in the middle trial. Peak ready messages fell from 9,864 to 31 with the last configuration. Pool and prefetch changed together. This is one run per configuration. The comparison measures their combined effect with the code changes. The initial Windows 8-second runs are separate diagnostics.

Accepted latency uses k6 HTTP duration on successful responses. It excludes connection setup. Wall p95 includes failed attempts and connection time. k6 rates include completion of in-flight iterations. SQL completion runs from row creation to terminal update, excluding pre-insert waits. Drain is observed by polling unfinished orders about every 100 ms after k6 exits and one final sample. Small values can reflect the cost of the first poll alone. Final ready count checks RabbitMQ separately. The ledger's drain-inclusive rate divides confirmed orders by launcher wall time plus drain, including container startup for k6. CPU and memory samples cover the generator window, including setup and tail, roughly every second. Host CPU uses Windows CPU time deltas. Process CPU is percent of one logical core. App RSS sums API, worker and publisher. Pool use divides sampled checked-out clients by configured slots. Redis PING and PostgreSQL SELECT 1 are separate probes from the host. ELU means Node event loop utilization. Sample peaks can miss short spikes.

## Sustained validation

At 1,000 VUs for 120 seconds, with backlog 8,192, prefetch 96, pool 32 and batch limit 32, the [historical run](../benchmarks/results/stress-1797299431174/vu-1000.run.json) confirmed 142,377 unique orders at 1,180.8 accepted/s and 1,168.1 confirmed/s including drain. Accepted p50/p95/p99 were 819/1,009/1,294 ms. SQL completion p95 was 95 ms and drain was 209 ms.

The [final repeat](../benchmarks/results/stress-1797312651464/vu-1000.run.json) confirmed 137,354 orders at 1,138.1 accepted/s and 1,127.4 confirmed/s including drain. Accepted p50/p95/p99 were 826/1,098/2,000 ms. SQL completion p95 was 103 ms and drain was 158 ms. Both passed with zero unexpected failures and zero balance failures. The repeat was 3.6% slower in accepted rate and 8.9% higher at p95. With one observation per build on a shared host and more accumulated data, the cause is uncertain. Do not claim an improvement at this load.

## Extended concurrency and the repeatability check

The private environment and original data volumes were preserved. The manual handover reported that parallel PostgreSQL queries exhausted the original 64 MiB of container shared memory. Compose now provisions 512 MiB for PostgreSQL. The running container reported 536,870,912 bytes. A separate fixture issue reused the same account/key across different products on successive test runs. The backend correctly rejected the changed request. A per-test UUID now separates those runs while preserving deliberate key reuse within a test.

All of the following runs use Linux loopback, a 30-second constant-VU interval, prefetch 96 and 32 PostgreSQL slots per process. The first four used the original checkpoint. Their displayed rates include the tail of in-flight iterations. No sleep, client retry, queue deadline extension or relaxed threshold was introduced.

| Run | VUs | Batch / requested backlog | Accepted / attempts | Accepted/s | Confirmed/s incl. drain | Unexpected | Accepted p95 / p99 ms | Wall p95 ms | SQL p95 ms | Drain ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| [Optimized](../benchmarks/results/stress-1797301525653/vu-2000.run.json) | 2,000 | 32 / 8,192 | 35,120 / 35,120 | 1,114.3 | 1,078.8 | 0 | 2,115 / 5,195 | 2,115 | 143 | 11 |
| [Optimized](../benchmarks/results/stress-1797301795737/vu-5000.run.json) | 5,000 | 32 / 8,192 | 39,564 / 39,564 | 1,195.0 | 1,143.7 | 0 | 6,908 / 10,861 | 7,037 | 287 | 23 |
| [Failed](../benchmarks/results/stress-1797301901298/vu-10000.run.json) | 10,000 | 32 / 8,192 | 33,503 / 54,194 | 956.5 | 894.5 | 20,691 HTTP | 12,001 / 14,310 | 17,747 | 196 | 36 |
| [Passed](../benchmarks/results/stress-1797302352388/vu-10000.run.json) | 10,000 | 128 / 8,192 | 54,892 / 54,933 | 1,654.3 | 1,387.4 | 41 dial timeouts | 23,261 / 30,986 | 30,400 | 4,296 | 4,335 |
| [Instrumented repeat, failed](../benchmarks/results/stress-1797312505330/vu-10000.run.json) | 10,000 | 128 / 8,192 | 44,447 / 46,271 | 1,327.1 | 986.0 | 1,824 dial timeouts | 25,170 / 30,867 | 30,980 | 8,329 | 8,185 |
| [Container backlog, passed](../benchmarks/results/stress-1797312585546/vu-10000.run.json) | 10,000 | 128 / 16,384 | 57,162 / 57,162 | 1,652.3 | 1,127.1 | 0 | 28,097 / 33,472 | 28,348 | 13,442 | 12,284 |

The original batch-32 failure had a 38.18% unexpected rate, zero recorded database pool timeouts, 902 peak pool waiters and a fully occupied API event loop. The old data cannot identify which HTTP codes were returned. Queue expiry and CHECKOUT_BUSY are hypotheses. Increasing the batch limit to 128 raised the accepted count by 63.84% and reduced errors by 99.80% in that pair. The cost was considerably worse tail latency and a peak of 7,595 ready messages. The [41 failures](../benchmarks/results/stress-1797302352388/vu-10000.k6.txt) were connection timeouts. That run's 99.925% acceptance rate proved fragile on repeat.

### Focused measurements

- [Four alternating local probes](../benchmarks/results/checkout-profile-1797312425042.json) used a disposable random HMAC key. Verifying 4,000 JWTs took 61–71 ms with a string and 14–18 ms with a parsed key. Sending 2,560 pipelined Redis PING scripts with 2 KB of padding took 85–128 ms with EVAL and 23–31 ms with EVALSHA. This isolates payload cost without simulating reservation logic. The API now reuses a key object and ioredis' script cache and shares only concurrent refreshes of a cold stock projection. Each request still verifies its JWT and runs its own Lua hold.
- Serializing 1,000 arrays of 128 synthetic rows took 15–20 ms in the same probe. After startup, 128 concurrent missing-key lookups took about 14 ms per group. These host measurements did not justify replacing JSON or dropping the durable key query. Reproduce with `node scripts/checkout-profile.mjs`.
- The instrumented repeat recorded 57,640 Linux ListenOverflows and the same number of ListenDrops. These are kernel events, including retransmission effects. They cannot be equated to individual failures. The temporary container's default somaxconn was 4,096. The final trial explicitly set both the listener and its container ceiling to 16,384 through [a benchmark-only override](../benchmarks/configurations/backlog.yml). Host settings and normal Compose services were untouched. Overflow and drop deltas fell to zero. HTTP connecting p99 fell from 19,395 to 279 ms. These trials are single observations under varying laptop contention.
- After subtracting warm-up counters, mean lookup and admission times were 27.0 and 4.5 ms per successful request in the final run. Mean oldest queued request age was 2,517 ms per committed batch and mean SQL write time including checkout of a connection was 74 ms per batch. The API event loop reached 100% utilization and 123.6 ms peak interval p99 delay. These averages cannot be added to explain a client percentile. The serialized product queue, event loop and downstream consumer remain bottlenecks. The worker pool averaged 90.1% busy. Mean outbox publication delay was 64 ms, with 17,395 peak ready messages. Final ready count was zero.
- The last run prioritized correctness and zero unexpected failures. It missed the earlier accepted rate by about 0.12%, with slower confirmation and worse tails. The k6 timing window was approximately 34.6 seconds. The launcher measured 38.434 seconds before drain. The earlier passing run remains the higher-throughput observation. Neither establishes a low-latency service at this load.

### What concurrency means

The large dataset contains 10,000 seeded accounts including an administrator, leaving 9,999 eligible synthetic buyers. k6 cycles tokens by VU. One token is shared at 10,000 VUs. Both passing [original](../benchmarks/results/stress-1797302352388/vu-10000.k6.json) and [final](../benchmarks/results/stress-1797312585546/vu-10000.k6.json) runs reached a k6 active maximum of 10,000. API high-water marks were 7,600 and 9,360 requests in flight respectively. SQL showed 9,958 and 9,999 distinct buyers with accepted orders. All 57,162 final orders had distinct account/key pairs, confirmed payments and consumed holds, leaving 942,838 available units from one million.

Run the commands below on the final build for the same configurations. Each adds data. Raw historical results stay under their original timestamps.

```sh
node scripts/bench.mjs stress direct 8192 2000 30 96 32 32
node scripts/bench.mjs stress direct 8192 5000 30 96 32 32
node scripts/bench.mjs stress direct 8192 10000 30 96 32 32
node scripts/bench.mjs stress direct 8192 10000 30 96 32 128
node scripts/bench.mjs stress direct 16384 10000 30 96 32 128
```

The [first incomplete run](../benchmarks/results/capacity-1797297309586/environment.json) has only environment metadata and an empty private service log. Its precise cause is unknown. The [4,000-VU attempt](../benchmarks/results/stress-1797301684098/environment.json) was rejected during argument validation before load, according to the handover. Neither supplies measurements.

## Validation and remaining work

[Before final validation](../benchmarks/results/audit-before-final-validation.json), SQL counted 669,580 orders, with 669,290 confirmed, 284 cancelled and six failed. [After testing](../benchmarks/results/audit-after-validation.json), SQL counted 910,019 total, 909,297 confirmed, 715 cancelled and seven failed. Both snapshots had zero unresolved orders, duplicate account/key pairs, inventory errors, reservation errors, payment or marker errors and unpublished events. The audit is a read-only snapshot. The failed and cancelled terminal states include negative-test fixtures.

[Local validation](../benchmarks/results/validation-capacity.txt) passed build, typecheck, lint, formatting and 29 tests. Run the suites in the README with `CHECKOUT_BATCH_SIZE=128`, `PREFETCH=96` and `POOL_SIZE=32`. The full-batch fixture asserts two commits for 129 queued orders, exact quantity and hold reconciliation, replay identity, price checks and stock return. Recovery covers duplicate delivery, a missing hold, worker termination during payment, rejected payments and retry exhaustion.

Keep 128 as an experimental setting. Before further tuning, repeat the two 1,000-VU builds in alternating order on a dedicated host. Capture CPU flame graphs and separate listener wait from JS processing. Test independent worker scaling against the same aggregate database budget, then test a realistic mix of products and network delays. The four focused probes and stage timers do not constitute a full production CPU profile.
