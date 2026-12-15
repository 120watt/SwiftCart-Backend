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
