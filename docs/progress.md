# Execution record

## 14 December 2026, India time

- Verified Git, GitHub CLI authentication, GitHub repository permissions, Node/npm, WSL2, Docker Desktop, Compose and k6. Used the installed command paths for this terminal session.
- Cloned the empty public repository into the empty workspace. Created `engineering/swiftcart-benchmark-v2` and committed the [intake audit](initial-audit.md).

## 15 December 2026, India time

- With the owner's approval, initialized main with only the audit. Kept the application on the feature branch. Git had no local identity configured, so commits used the owner's GitHub login and GitHub noreply address in the command environment. OpenAI Codex assisted with implementation, testing, review and documentation.
- Created private random local credentials, started a dedicated Compose stack, migrated PostgreSQL and seeded 10,000 accounts, 1,000 products and 20,000 historical orders with seed 2027. Verified the 100-unit opening balance.
- Ran the API and recovery suites against real services. Added a final-unit retry regression, expiry and transaction checks and three 1,000-attempt contention tests. Repeated the suite with V8 coverage. Checked the Postman demo through Newman.
- Exercised worker termination, broker publication failure, duplicate delivery, payment rejection, exhausted retries and interrupted Redis and PostgreSQL. Preserved the [outage record](../benchmarks/results/outages.jsonl).
- Measured order-page index alternatives on a temporary snapshot. Ran the local k6 smoke and three rounds of nine comparisons using the compiled application from `4faf688`. The benchmark harness used dedicated trial products and valid short-lived synthetic logins. Its output records the exact environment for each group.
- Observed high tail latency on one hot stock row. Combined checkout writes, shared overlapping same-key results, handled partial Redis key loss and guarded seed runs against populating an existing store. See [decisions](engineering-decisions.md) and [run-level evidence](../benchmarks/results/summary.md).

## Verification after the checkpoint

- Preserved all eight measured k6 groups. Checked 61 trial summaries against their SQL balances, including nine HTTP flash runs. Both arrival-rate trials missed scheduled starts. The [performance report](performance-report.md) identifies revisions, offered load, throughput, percentiles, queue drain and limits. No load tests were repeated on resumption.
- A second PostgreSQL interruption exposed a dropped connection while a client was checked out. Order 66781 remained pending until a publisher and consumer were run again. Verified the same order after Docker Desktop restarted. The [failure record](failure-recovery.md#postgresql-interruption-investigation) links the initial failure, recovery evidence and subsequent successful interruptions.
- Fixed client disconnect handling and the case where a simultaneous, conflicting idempotency replay rejected a valid retry. Added regression tests. An overlapping Docker publisher caused one outbox test to fail. With standalone processes stopped, [25 tests passed](../benchmarks/results/final-tests.txt). The combined TypeScript build, typecheck, ESLint and npm audit checks succeeded.
- Rebuilt and started the application and monitoring profiles after testing. Verified API health and readiness, the Prometheus configuration and three live scrape targets, the Grafana data source and all ten queries on the [eight-panel dashboard](../benchmarks/results/monitoring.json). The full [Postman collection with worker](../benchmarks/results/postman-compose.json) passed 18 requests and 25 assertions. The earlier [worker-stopped demo](../benchmarks/results/postman.json) exercised successful cancellation. The [final reconciliation](../benchmarks/results/final-reconciliation.json) reported no outstanding orders or ledger discrepancies.
- Stopped only the Swift Cart Compose services to release host memory, preserving the local database and broker volumes. The exact restart command is in [the checkpoint](../PROGRESS.md).
