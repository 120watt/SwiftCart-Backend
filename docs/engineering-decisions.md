# Engineering decisions

The starting point was an [empty Git repository](initial-audit.md). The comparisons below were performed in this workspace with AI-assisted implementation and review. The [full results](../benchmarks/results/summary.md) include individual runs. These experiments use local synthetic customers and a single hot product.

## Where to prevent overselling

A mutex in one Node process would leave separate replicas uncoordinated. A database transaction with a conditional update takes a row lock, rechecks availability and can roll back the order. Redis Lua can reject excess demand before that transaction but introduces an independent state store.

Both `ADMISSION=postgres` and `ADMISSION=redis` keep the conditional PostgreSQL update. Both still read the durable account/key record, and the database-only admission path still invalidates the product cache. At revision `4faf688`, the three 50-VU flash trials per mode sold exactly 100 units from 1,000 attempts. Redis let the application reject unavailable stock without opening a transaction for every losing attempt. Its benefit depends on how often the item sells out. In a plentiful-stock workload, the extra Redis round trips remain. See [individual flash runs](../benchmarks/results/summary.md).

The default includes Redis to study admission and recovery. A small deployment that rarely sells out could start with the simpler database gate. Omitting the SQL gate after a Redis grant would let cache loss corrupt the durable balance.

## When to acknowledge a purchase

A synchronous handler can await the simulated payment without blocking the thread. It uses the same claim, validation, payment and finalization code as the worker. The async path adds a durable event in the same transaction as the order. The broker and worker are allowed to be temporarily unavailable.

On the initial 10-VU trials, median p95 was 121.51 ms for synchronous checkout and 257.14 ms for asynchronous acknowledgement. Deferring payment did not guarantee a faster response. Async adds an outbox write and competing worker traffic. It also admits new purchases before earlier payments finish. The reason to retain it is recoverable acceptance and independently controlled downstream concurrency. The [report](performance-report.md) separates HTTP and terminal latency.

## How much to cache

Caching the product-detail response for five seconds avoids most detail reads on a hot SKU. The first concurrent requests may each miss. The list endpoint still queries SQL. The displayed balance can be stale, so the checkout statement verifies the current product and price. A write invalidates the cached detail. Under frequent purchases that can erase most of the read advantage. The direct and cached trials are deliberately read-only.

## How to reduce contention

The initial transaction made separate statement round trips for order insertion, conditional debit, reservation creation and asynchronous publication intent. These requests serialize behind the same inventory row. Across three initial runs with 10 VUs, changing each process pool from 16 to 4 lowered median p95 from 257.14 to 130.74 ms. The smaller pool queued work before the database and showed up to six waiting API clients. That result does not establish a universal pool size. Raising prefetch from 8 to 32 yielded a median of 258.07 ms, giving little reason to increase it in this workload.

The revised [checkout query](../src/checkout.ts) uses data-modifying common table expressions. Each write consumes the preceding statement's returned rows. A duplicate produces no candidate, and a failed debit produces no reservation or event. The handler rolls back the candidate when the debit returns no balance. This reduces round trips while preserving the transaction, constraints and uniqueness checks. The trade-off is a PostgreSQL-specific query that merits focused tests.

## What to index and normalize

[The database design](database-design.md) includes the schema, write costs and before/after query plans. The account history index can stop at the requested page boundary. A customer with only two orders showed little benefit. Keeping one product per order avoids a separate order-items table for this buy-now model. It limits the API to single-product purchases. A later multi-item API would need a consistent price snapshot, item-level reservations and all-or-nothing debit logic.

## What to recover automatically

The publisher marks rows published only after broker confirmation. A failure in that interval produces duplicate delivery. Terminal order locks, a unique payment result and a processed marker make the mock finalization safe to repeat. Dead letters retain evidence. Manual reconciliation can requeue old unfinished orders, refresh the cache and detect ledger discrepancies. It leaves unexplained durable differences for inspection. Blindly adding inventory or retrying an unknown real payment would be unsafe. See [failure scenarios](failure-recovery.md).
