# Swift Cart progress checkpoint

## Capacity work · 15 December 2026

Local branch `perf/checkout-capacity` builds on merged PR #1. The historical batch-128 checkpoint is `b40c5f8`. The final tested code is `bc412ba`. [Report and commands](docs/checkout-performance.md) · [27 measured trials and two incomplete runs](benchmarks/results/stress-ledger.md).

- Concurrent Windows dials failed before HTTP. PostgreSQL pool waits on one stock row caused a separate failure. Grouped debits, atomic confirmations and worker tuning raised matched 1,000-VU acceptance from 152.9 to 1,112.2/s. Accepted p95 fell from 6,672 to 1,050 ms.
- The 120-second repeat confirmed 137,354 orders at zero unexpected failures. The final 10,000-VU configuration used Linux loopback, 30 s, backlog and container ceiling 16,384, prefetch 96, pool 32, batch 128. All 57,162 orders confirmed. Accepted p95 was 28.10 s with 12.28 s of drain. Tail latency and worker lag remain open.
- All 29 tests passed. The [read-only audit](benchmarks/results/audit-after-validation.json) found no violations across 910,019 orders. Next, review CI and the performance trade-offs before any merge. Preserve the original measurements and use new trial IDs.

## Archived pre-merge notes

Updated 15 December 2026, India time. The project started from an [empty repository](docs/initial-audit.md). The owner authorized the audit alone on main. All implementation work belongs to `engineering/swiftcart-benchmark-v2` pending review. No merge is authorized. The earlier interruption checkpoint is preserved in commit `680cd51`.

## Completed and verified

- [Execution record](docs/progress.md) covers the local environment, migrations, data generation, API, stock reservation, durable outbox, workers, reconciliation, Docker, GitHub Actions, monitoring and API demo.
- [25 tests passed in isolation](benchmarks/results/final-tests.txt). PostgreSQL order 66781 was [recovered with one payment](benchmarks/results/recovered-order.json) and verified again after Docker restarted. The connection error and conflicting-retry fixes passed regression tests. The [post-fix outage check](benchmarks/results/outages-revised.jsonl) passed.
- [61 preserved k6 trials](benchmarks/results/summary.md) passed their configured checks. Across three 10-VU trials per build, median accepted p95 moved from 257.14 to 171.09 ms. Median accepted throughput moved from 103.24 to 144.93/s. Raising worker prefetch from 8 to 16 in separate trials reduced median creation-to-terminal p95 from 750.35 to 225.84 ms.
- The revised 250-VU stage confirmed 1,381 purchases at 1,978 ms accepted p95. Two arrival trials dropped 824 and 209 iterations. The two-minute mixed run confirmed 4,092 orders. Neither 10,000 simultaneous requests nor a 60% reduction in main-thread blocking was established. See [methods, failures and limitations](docs/performance-report.md).
- [Newman with the worker running](benchmarks/results/postman-compose.json) and the [monitoring checks](benchmarks/results/monitoring.json) passed. [Final reconciliation](benchmarks/results/final-reconciliation.json) found no unresolved orders or stock, reservation or payment mismatches.

## Resume locally

The Docker services were stopped after verification. Keep the existing private `.env` and volumes. From this workspace, start everything with the following commands.

```sh
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml --profile app up -d --build --wait
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml --profile app ps
curl http://127.0.0.1:3100/ready
```

For a fresh checkout use the [README](README.md#run-locally) first. To repeat tests, stop the demo services as described in [recovery](docs/failure-recovery.md), leave only the three data services running and run `npm test -- --coverage`. Recreate reports from the saved exports with `npm run report`. Repeating load tests is optional.

## Delivery and remaining work

Review the [feature branch](https://github.com/120watt/SwiftCart-Backend/tree/engineering/swiftcart-benchmark-v2) and [pull requests](https://github.com/120watt/SwiftCart-Backend/pulls). Check the current head with `git status -sb` and `gh pr status`. If publication was interrupted, run `git diff --check origin/main` and `node scripts/check-publish.mjs`, then push the feature branch and open a PR against main only if one does not exist. Inspect CI with `gh pr checks`. Owner approval is required before merging. Longer soak tests and larger isolated load stages remain future work.
