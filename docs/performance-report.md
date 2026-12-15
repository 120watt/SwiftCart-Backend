# Local performance report

For the later capacity work and matched 1,000-VU trials, see the [checkout investigation](checkout-performance.md).

## Scope and environment

Captured on 15 December 2026 in India, beginning on 14 December UTC. The [generated measurement tables](../benchmarks/results/summary.md) link every trial to its original k6 summary export, terminal output, application configuration, service samples and SQL reconciliation. A green run means the script thresholds and row-count checks passed. It does not mean a latency or scheduled-rate target was met.

- Windows 11 Home, build 26300, AMD Ryzen AI 9 HX 370 with 24 logical CPUs and 23.12 GiB visible RAM. Docker Desktop 4.102.0 with a WSL2 Linux engine 29.10.1, 24 virtual CPUs, about 11.24 GiB and no additional per-service limits.
- Node 26.15.0, k6 2.4.0 and the benchmark sampler ran on the same Windows host. PostgreSQL 17.12, Redis 7.4.12 and RabbitMQ 4.4.1 ran inside Docker. No external services received load. The machine was shared with development tools. Results include Docker networking and host scheduling.
- One API, one publisher and one worker. Default pool maximum 16 **per process**, prefetch 8, mock delay 30 ms, no injected failures. No Grafana or Prometheus server during the runs. The harness scraped Prometheus-format metrics directly. The loopback per-IP limit was raised to 1,000,000/minute for k6 only. Authentication and request validation remained on.
- The initial seed used 2027, 10,000 accounts including the admin, 1,000 products and 20,000 historical orders. Tests added fixtures before load. Each group records actual starting counts in its `environment.json`. Each trial adds a fresh product priced at 10,000 paise with one million units, or 100 for flash. Existing history grows across runs. Users are seeded accounts with locally signed short-lived tokens, one per VU up to 250. Login cost is excluded.
- Revision [4faf688](https://github.com/120watt/SwiftCart-Backend/commit/4faf688) supplied the initial compiled services, harness and workload. The smoke run used no warm-up. Otherwise each service group restarted, ran three VUs for one second against product 2, drained warm-up orders, then measured a different product. For the comparison group, round two reversed the order of variants. These short trials quantify local behavior with considerable run-to-run noise.

## Initial comparison

Each value is the median of three per-run results from the [comparison group](../benchmarks/results/compare-1797273554665/environment.json). Checkout and product trials ran for five seconds at 10 VUs. Flash used 50 VUs and 1,000 total attempts. The [individual measurements](../benchmarks/results/summary.md) include all percentiles, maximums, CPU, RSS, cache, event loop, queue and connection samples.

| Variant | Accepted/s | Accepted HTTP p95 ms | Order creation to terminal p95 ms |
|---|---:|---:|---:|
| Redis admission, async | 103.24 | 257.14 | 298.28 |
| PostgreSQL admission, async | 93.25 | 280.88 | 328.49 |
| Redis admission, synchronous | 113.86 | 121.51 | 101.82 |
| Redis async with pool of 4 | 106.95 | 130.74 | 121.20 |
| Redis async with prefetch 32 | 103.68 | 258.07 | 303.09 |

The original async path performed additional SQL writes while holding the stock row. Deferring the mock payment alone did not reduce latency. The smaller pool reduced tail latency in this test, even though some requests then waited for connections. More prefetch brought no clear advantage. API event-loop utilization and sampled delay varied across runs. There is no evidence for a 60% reduction in main-thread blocking.

With 100 units, both admission modes confirmed 100 distinct purchases in every flash trial. The remaining 900 requests in each run returned expected stock rejections. No remaining units or held SQL reservations were recorded. Median total HTTP throughput was 671.89/s for Redis and 433.77/s for SQL admission. Median successful checkout rates over those entire bursts were only 67.19/s and 43.38/s. Accepted p95 was 819.02 and 809.78 ms respectively. The faster rejection path matters when the item sells out. The accepted purchases were still serialized by the durable stock row.

For read-only detail requests, median throughput rose from 3,265.03/s to 4,548.67/s with Redis caching. Median p95 fell from 4.40 to 3.11 ms. The database saw 16,212, 16,353 and 17,299 product-detail statements on the direct path, versus 10 in each cached run. Cold concurrent misses occurred before the first fill. Cache hit ratio exceeded 99.95% in these short single-product runs. The [index experiment](database-design.md) separately measured order-history query plans on a temporary snapshot.

## Initial load progression

The [normal workload](../benchmarks/results/normal-1797273742498/normal.run.json) ran for 20 seconds at 10 VUs with 250 ms think time between iterations. The product, cart, checkout and status sequence confirmed 690 orders, with 34.05 ms accepted p95 and 92.30 ms creation-to-terminal p95. A paced mixed workload leaves more spare capacity than continuous checkout.

Each [capacity stage](../benchmarks/results/capacity-1797273768125/environment.json) ran once, with eight seconds of offered checkout load and time to finish active iterations. The VU count and peak simultaneous API requests happened to match for these closed-loop stages.

| VUs | Accepted/s | Accepted p95 ms | Confirmed |
|---:|---:|---:|---:|
| 10 | 113.82 | 211.49 | 921 |
| 50 | 109.88 | 713.05 | 925 |
| 100 | 109.52 | 1,169.72 | 966 |
| 250 | 99.86 | 2,728.73 | 1,033 |

At 250 VUs the pool had up to 234 waiters, the API used about 23.5% of one logical CPU, and the ready queue peaked at zero in one-second samples. This is consistent with waiting for database access and serialization on one product. It does not isolate lock time from commit I/O. With rising latency, a saturated pool and falling throughput, escalation beyond 250 VUs was not justified.

At 150 scheduled starts/s for 15 seconds with 30 available VUs, k6 [dropped 824 iterations](../benchmarks/results/capacity-1797273768125/arrival.k6.json) and 1,426 completed, for 93.38 accepts/s over the k6 elapsed interval. The generator ran out of free VUs while responses were pending. No HTTP request was issued for a drop. The offered rate was missed despite no unexpected response errors. The generator shared the host, and its own CPU headroom was not isolated.

## How to interpret the evidence

- k6 `accepted_ms` covers sending, waiting for and receiving a new HTTP 202. Replays, errors and rejections are excluded. `accepted.rate` divides those responses by k6 elapsed time. `workload_requests.rate` also counts other workload operations. `unexpected_rate` counts mismatched responses, excluding expected flash stock conflicts. Rates can include setup and finishing time.
- SQL measures `completed_at - created_at` for each trial product. The timestamps are assigned inside the transactions. This interval omits initial request handling, pool waits before insertion, final commit latency and client polling. It can be shorter than HTTP time. Publication measures creation to the outbox update after broker confirm, including initial transaction work. It cannot isolate broker latency.
- The harness checks total orders, distinct account/key pairs, confirmed rows, payment rows, outstanding holds and the stock equation. The [contention test](../tests/concurrency/flash.test.ts) also compares the exact set of returned IDs. Drain time starts at the post-k6 SQL poll, repeats at 100 ms intervals and includes query time. It can miss completion between the last request and the first poll.
- Resource samples are roughly one second apart. API, worker and publisher CPU use the change in process CPU seconds divided by sample wall time. RSS is resident memory. ELU is mean interval utilization. Delay uses the maximum sampled p99 from a 10 ms resolution event-loop monitor. Redis PING and PostgreSQL SELECT 1 are round-trip probes, separate from actual SQL plan timings. Product query counts use differences in `pg_stat_statements`. Cache and completion rates subtract warm-up counters.
- Ready depth excludes deliveries already in flight. Short spikes can go unseen. The API peak gauge includes warm-up. One run per load stage and short soak durations cannot establish a capacity guarantee or rule out leaks. The [workload guide](benchmark-method.md) describes manual overrides.

## Two-minute mixed workload

In [one 120-second run](../benchmarks/results/soak-1797273833792/soak.k6.json), 10 VUs made 20,460 workload requests and 4,092 purchases. All 4,092 reached CONFIRMED with no unexpected HTTP responses. Accepted p95 was 42.20 ms. Creation-to-terminal p95 was 104.08 ms. [API RSS](../benchmarks/results/soak-1797273833792/soak.run.json) was roughly 92, 135, 105, 117 and 136 MiB at the beginning and at approximately 30-second intervals. API connections reached ten and ended at four. Samples showed no API pool waiters or ready queue backlog. This is a short observation, insufficient to rule out memory growth or a leak.

## Revised checkout

Revision [2b17ece](https://github.com/120watt/SwiftCart-Backend/commit/2b17ece) combined the conditional writes into one SQL statement inside the existing transaction. It also added a Redis partial-key-loss check and shared an in-process promise for concurrent retries. The load uses unique keys, so sharing retry work does not account for the throughput change. Comparing [the original group](../benchmarks/results/compare-1797273554665/environment.json) with [the repeat](../benchmarks/results/verify-1797273996559/environment.json) is a before/after comparison of two builds. It cannot attribute every difference to a single change.

| Redis async, 10 VUs over five seconds | Trial 1 | Trial 2 | Trial 3 | Median |
|---|---:|---:|---:|---:|
| Initial accepted p95 ms | 353.35 | 250.92 | 257.14 | 257.14 |
| Revised accepted p95 ms | 171.09 | 168.09 | 179.03 | 171.09 |
| Initial accepted/s | 78.22 | 103.24 | 105.96 | 103.24 |
| Revised accepted/s | 144.93 | 146.97 | 139.45 | 144.93 |
| Revised creation-to-terminal p95 ms | 733.09 | 638.17 | 533.12 | 638.17 |

The median of the acceptance percentiles fell by about 33.5%, calculated as 100 × (257.14 − 171.09) / 257.14. Median throughput rose by about 40.4%, calculated as 100 × (144.93 − 103.24) / 103.24. The system accepted orders faster than the worker completed them. Median creation-to-terminal p95 grew from 298.28 to 638.17 ms. The revised synchronous runs had a median accepted p95 of 83.33 ms and 141.08 accepted/s. These results show why client acknowledgement alone is an incomplete optimization objective.

### Client observation

The follow-up used five VUs for four seconds and three runs per mode. Each VU submitted one order, then read its status immediately and waited 20 ms between further reads until confirmed. The [client trials](../benchmarks/results/summary.md) include actual HTTP waiting, pool contention, payment, final commit and the final status read. This workload is paced by completion and adds GET traffic, so it is separate from continuous checkout.

| Median of three p95s | Async | Sync |
|---|---:|---:|
| HTTP acknowledgement, ms | 19.88 | 83.79 |
| Client first observes CONFIRMED, ms | 113.25 | 87.25 |

### Capacity after the revision

![Accepted orders per second and p95 across two measured builds](../benchmarks/results/capacity.svg)

[The repeated 250-VU stage](../benchmarks/results/capacity-1797274100171/vu-250.run.json) reached 250 peak in-flight requests and confirmed 1,381 orders. [Accepted throughput was 144.59/s and p95 was 1,978 ms](../benchmarks/results/capacity-1797274100171/vu-250.k6.json). The sampled ready queue peaked at 152. The remaining work drained in roughly 1.30 seconds after the load. [The revised arrival trial](../benchmarks/results/capacity-1797274100171/arrival.k6.json) completed 2,042 iterations and still dropped 209. A universal 200 ms latency claim and 10,000 simultaneous requests remain unsupported.

### Worker tuning

The [prefetch experiment](../benchmarks/results/tune-1797274172529/environment.json) kept the revised transaction, 16 connections per pool, 10 VUs, five seconds, one worker and the 30 ms payment delay. It alternated the order of the 8- and 16-delivery settings across three rounds. See the [six trials](../benchmarks/results/summary.md) and [harness at b3f982e](https://github.com/120watt/SwiftCart-Backend/commit/b3f982e).

| Prefetch | Accepted/s | Accepted p95 ms | Creation to terminal p95 ms | Median post-load drain ms |
|---|---:|---:|---:|---:|
| 8 | 149.41 | 175.29 | 750.35 | 791.53 |
| 16 | 142.03 | 182.54 | 225.84 | 115.04 |

For bursts like these, set `PREFETCH=16` to favor completion time. The trade-off was slightly slower acknowledgements and lower accepted throughput. The shipped development default remains 8 to bound simultaneous work on smaller machines. The harness pins the setting per trial.

## Validation and reproduction

The [full summary](../benchmarks/results/summary.md) covers 61 measured local k6 trials. All passed their configured HTTP and SQL assertions. Neither of the two arrival-rate trials sustained all scheduled starts. The p95 goal was met in some scenarios only. The nine k6 flash runs each recorded 100 accepted and confirmed purchases, 900 expected stock rejections and no held orders at the end. No 500–10,000 VU stages or long-duration endurance run were attempted. The [post-run reconciliation](../benchmarks/results/reconciliation.json) found no unresolved orders, inventory differences, reservation differences or payment mismatches. Its repeated-publication count includes intentional recovery tests.

Use [the setup and commands](../README.md#reproduce-a-run) with a fresh large seed. To reproduce the original or revised build exactly, clone the repository into a separate directory, select the corresponding revision before installing and use the runner from that revision against a dedicated local stack. The current runner also exercises all scenarios on the current source. Use `npm run report` on the feature branch to derive tables from local exports. Warm-ups, synthetic tokens and verbose process logs stay in ignored `.local/`. The checked-in evidence retains k6 summary JSON and terminal output. Individual request bodies and per-request traces are excluded.

[The test log](../benchmarks/results/tests.txt) records 23 passing tests, including the repeated oversell checks, worker restart and SQL rollback. V8 reported 90.9% line coverage of the modules included in that test run. It excludes standalone runners that were exercised outside the instrumented test process. [The Postman record](../benchmarks/results/postman.json) covers an independent run with the worker stopped.

## Follow-up correctness checks

After the measured builds, a [repeat outage check](../benchmarks/results/outage-failure.txt) exposed a client disconnect that interrupted publication. Restarting the publisher and consumer [recovered order 66781](../benchmarks/results/recovered-order.json). The [recovery investigation](failure-recovery.md#postgresql-interruption-investigation) covers the fix, the successful interruption rerun and a separate publisher test failure caused by overlapping services. The final [isolated run](../benchmarks/results/final-tests.txt) passed all 25 tests with 91.06% line coverage of instrumented modules.

The final code adds connection error handling and isolates valid replays from concurrent conflicting payloads. The 61 k6 trials remain attached to their recorded revisions. These later fixes were verified with functional and recovery tests. No new speed claim is based on the fixes.
