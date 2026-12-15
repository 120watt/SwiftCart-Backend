# Resume evidence

## Verified checkout capacity

- Improved accepted checkout throughput **7.27×** and cut p95 by **84.26%** in paired 30-second, 1,000-VU Linux loopback tests using PostgreSQL batching and worker tuning.
- Sustained **1,000 k6 VUs for 120 seconds** on one laptop with 142,377 confirmed mock-payment orders and zero unexpected errors in the [original sustained trial](../benchmarks/results/stress-1797299431174/vu-1000.run.json).
- Validated 57,162 unique orders and payments with zero unexpected failures in a [30-second local stress test](../benchmarks/results/stress-1797312585546/vu-10000.run.json) at **10,000 configured VUs**, with accepted checkout p95 of 28.10 seconds.

[Methods, failed trials and trade-offs](checkout-performance.md) · [Ledger](../benchmarks/results/stress-ledger.md)

## Earlier work

Swift Cart is an AI-assisted project for review and hands-on practice. Use only bullets you can explain and whose work you have personally reviewed or reproduced. Attribute assistance honestly. The [audit](initial-audit.md) records what existed at intake.

## Four candidate bullets

**Backend engineering and general SDE**

- Implemented a TypeScript checkout flow with Redis Lua admission and a PostgreSQL stock guard. In [three contention trials](../benchmarks/results/tests.txt), each set of 1,000 purchase attempts against 100 units yielded 100 confirmed orders and 900 stock rejections.
- Combined conditional checkout writes into a PostgreSQL statement. Across [three five-second local trials per version at 10 virtual users](performance-report.md#revised-checkout), median accepted-request p95 fell from 257 ms to 171 ms while the worker backlog increased.

**FinTech engineering**

- Modeled mock payment outcomes with integer paise, account-scoped idempotency, state transitions and transactional stock release. Verified [payment rejection and duplicate delivery](../tests/recovery/processing.test.ts) against real PostgreSQL and RabbitMQ with [recorded test results](../benchmarks/results/tests.txt).

**Infrastructure, SRE and distributed systems**

- Built a Docker Compose test environment with a transactional outbox, confirmed RabbitMQ publication, bounded retries and Prometheus instrumentation. Verified [worker redelivery after termination](../benchmarks/results/final-tests.txt), diagnosed a [stalled order after database interruption](failure-recovery.md#postgresql-interruption-investigation) and verified the [post-fix Redis and PostgreSQL recovery checks](../benchmarks/results/outages-revised.jsonl).

For a general SDE role, pair the first bullet with a discussion of API tests and race conditions. For infrastructure roles, show the [workflow](../.github/workflows/ci.yml) and [monitoring setup](../observability/README.md). No cloud deployment is claimed.

## Definitions and caveats

- **Accepted** means a fresh 202 with an order ID. **Confirmed** means mock payment succeeded and the order reached the durable terminal state. A repeated key and an out-of-stock response add no new accepted order.
- **Median p95** takes the middle of three separate k6 p95s. The comparison uses the [initial](../benchmarks/results/compare-1797273554665/environment.json) and [revised](../benchmarks/results/verify-1797273996559/environment.json) builds. The [raw trial links](../benchmarks/results/summary.md) show variation. One host ran the generator, services and containers. Different trials accumulated different history and were run at different times.
- **Inventory evidence** applies to the recorded fixtures only. The service test issues ten waves of 100 calls. In each [HTTP flash run](../benchmarks/results/summary.md), 50 VUs shared 1,000 attempts. Those are different concurrency models.
- **Stack** includes Node.js, TypeScript, Express, Zod, JWT, bcryptjs, PostgreSQL, Redis, Lua, RabbitMQ, Docker Compose, Vitest, Supertest, k6, Prometheus, Grafana and GitHub Actions.

## Claims to retire

| Avoid | Evidence-based alternative |
|---|---|
| 10,000 simultaneous checkouts | The [revised capacity run](../benchmarks/results/capacity-1797274100171/vu-250.run.json) observed 250 peak API requests at 250 VUs. [Accepted p95 was about 1.98 seconds](../benchmarks/results/capacity-1797274100171/vu-250.k6.json). |
| Sub-200 ms API latency without a workload | Name the endpoint, measured build, percentile, VUs, duration and repetitions in the second bullet. |
| 60% less main-thread blocking | Report measured HTTP latency and loop statistics separately. No blocking reduction was established. |
| No lost orders under any outage, exactly-once messaging, real payment processing | List the tested interruptions, at-least-once delivery and idempotent mock outcome. |
| Production readiness, unlimited scaling or guaranteed consistency across services | Explain the local stock equation, durable outbox, cache recovery and single-host limits. |
