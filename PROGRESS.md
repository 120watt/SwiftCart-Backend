# Swift Cart checkpoint

Saved 15 December 2026 around 00:22 IST in C:\Users\ASUS\Projects\SwiftCart. Work is on `engineering/swiftcart-benchmark-v2`. GitHub main contains only the approved audit commit `ddb43ca`. There is no permission to merge. Local commits through `b60c4a5` cover the API, inventory, SQL, services, tests, Postman, k6 runner, CI and monitoring. Additional docs, measurements and the chart are present in the workspace. Keep all tracked and untracked work, especially benchmarks/results. Preserve .env and .local privately. Never publish those directories or credentials.

## Completed

- Audited an empty repository, cloned it, implemented the system and started this project's Docker services. Migrated PostgreSQL and seeded 10,000 accounts, 1,000 products and 20,000 historical orders.
- TypeScript, lint, build, dependency audit and 23 automated tests passed. Each of three service contention trials confirmed exactly 100 distinct orders out of 1,000 attempts with 100 units. Newman passed 18 requests and 24 assertions. Worker kill and redelivery, broker retry, rejection, rollback, expiration and the first real Redis and PostgreSQL interruptions passed.
- 61 local k6 trials passed their configured HTTP and SQL checks. See [raw trial index](benchmarks/results/summary.md) and [report](docs/performance-report.md). Original versus revised median 10-VU accepted p95 was 257.14 versus 171.09 ms and accepted throughput was 103.24 versus 144.93/s. The worker backlog rose. Tuning prefetch from 8 to 16 reduced median creation-to-terminal p95 from 750.35 to 225.84 ms across three five-second trials each. The revised 250-VU test confirmed 1,381 orders with 1,978 ms accepted p95. Initial and revised arrival trials dropped 824 and 209 iterations. The two-minute mixed run confirmed 4,092 orders. No 10,000-VU or 60% blocking claim is supported.

## Pending at this checkpoint

A second post-optimization outage run hit an unhandled pg Client error while PostgreSQL was stopping. After restart order 66781 was PENDING with an unpublished outbox row and zero attempts. Do not reset inventory or delete data. The monitoring profile was downloading images. Verify current state before resuming.

## Exact next steps if interrupted

1. From this directory in PowerShell set `$env:Path='C:\Program Files\GitHub CLI;C:\Program Files\nodejs;C:\Program Files\Docker\Docker\resources\bin;C:\Program Files\k6;'+$env:Path`. Run `git status -sb`, `git log -6 --oneline`, `docker compose --profile app ps` and check `.local/docker-start.log`, `.local/outages.log` and `.local/outage-stack.log`. Retain the failure evidence. Run `docker compose up -d --wait db redis rabbit` if needed.
2. In src/infra.ts handle pg client connection errors while a transaction owns a connection. Add a regression test. Run `npm.cmd run build`. Allow the publisher and worker to drain. With no standalone processes use `npm.cmd run publisher` and `npm.cmd run worker` in separate terminals. Verify `docker compose exec -T db psql -U swiftcart -c "SELECT o.id,o.status,e.published_at,p.outcome FROM orders o JOIN outbox_events e ON o.id=e.order_id LEFT JOIN payment_attempts p ON p.order_id=o.id WHERE o.id=66781"`.
3. Stop only Swift Cart application processes, leaving infrastructure up. Run `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd test -- --coverage`, `node scripts/check-outages.mjs`, `npm.cmd run reconcile` and `npm.cmd run report`. Record the failure and recheck in the report.
4. Verify `docker compose -f docker-compose.yml -f docker-compose.monitoring.yml --profile app up -d --build --wait`, API health on port 3100, Prometheus targets on 59090, Grafana on 53000 and the Postman demonstration. Review docs and links.
5. Review and commit remaining files on the feature branch. Run `git diff --check origin/main`, `node scripts/check-publish.mjs`, `git status -sb`. Push with `git push -u origin engineering/swiftcart-benchmark-v2`, create a review PR targeting main, inspect CI and leave it unmerged. Update this checkpoint and report actual outcomes. No paid services or remote load tests.
