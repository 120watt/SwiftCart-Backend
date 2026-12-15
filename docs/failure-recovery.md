# Recovering an interrupted checkout

A checkout can commit even if the client never receives its response. Retry the **same** request with the same account and `Idempotency-Key` before attempting another purchase. A different key identifies a different purchase.

## What survives

| Interruption | Durable state | Recovery |
| --- | --- | --- |
| Redis hold created, API exits before SQL commit | No durable sale | A later reservation or reconciliation sweeps expired hold IDs and subtracts their quantities from the Redis held count. |
| SQL commits, process dies before refreshing Redis | SQL inventory includes the deduction | Rebuild the stock snapshot from PostgreSQL. The abandoned Redis hold eventually expires independently. |
| API stops after committing an asynchronous checkout | Order, held inventory and outbox row in PostgreSQL | The publisher picks up the row. A client retry returns the existing order. |
| Broker unavailable or publish returned | The outbox row is still due or deferred | Restore the broker. Failed batches back off for 1, 2, 4, 8, 16 and then 32 seconds between attempts. |
| Publish confirmed, publisher exits before recording success | The message may be in RabbitMQ and the outbox row may still be due | Replaying a batch can create duplicates. Workers check the durable order state under a row lock before applying the result. |
| Worker dies while waiting for mock payment | Order remains `PROCESSING` | RabbitMQ requeues its unacknowledged message on disconnect. A new worker resumes the order. |
| Worker dies after committing payment and before acknowledging | Terminal state, payment result and processed marker committed together | Redelivery sees a terminal state and acknowledges without changing inventory. |
| Payment rejected | `FAILED` and restored inventory committed together | A failed Redis refresh needs reconciliation. Replaying the payment cannot release the same unit again. |
| Customer cancels before a worker claims the order | `CANCELLED` and restored stock | A later delivery skips the cancelled order. Once processing begins, cancellation is refused. |
| Worker exhausts transient retries | Payment may be unresolved. Inventory stays held. | Check the dead-letter queue, repair the dependency, then reconcile stale orders. |

[Redis admission](../src/reservations.ts) tracks pending holds separately from the SQL stock snapshot. A hold can temporarily count against the available quantity twice while an older response is in flight. The revision guard prevents an old snapshot from replacing a newer one. On the next reservation, a missing snapshot or one older than five seconds triggers a fresh read from PostgreSQL. A default provisional hold lasts 15 seconds. Expired entries are swept on access, up to 256 per Lua call. Manual reconciliation repeats the sweep until a batch returns fewer than 256.

When Redis admission fails the API returns a retryable 503. If the SQL transaction fails, the API attempts to remove the provisional hold. A failure while refreshing Redis after a successful commit logs a warning and leaves the accepted order intact. SQL still checks available units under a row lock, including after Redis restarts. Never increment SQL stock solely because a Redis deadline passed.

In synchronous benchmark mode the API calls the same payment routine directly after committing an order. A crash or transient payment error here can leave a durable order without an outbox event. Retrying the key returns the stored order without triggering another payment. Start the publisher and worker, then run reconciliation once the unfinished order has passed the age threshold below.

## Delivery contract

[The publisher](../src/publisher.ts) polls every 20 ms when idle. [publishBatch](../src/processing.ts) locks up to 128 **outbox rows** with `FOR UPDATE SKIP LOCKED`. It marks them published only after mandatory, persistent sends to the durable `swiftcart.orders` queue have received confirmations. A returned message, negative acknowledgement or five-second confirmation timeout causes a batch retry. A database failure can also roll back the bookkeeping. The trade-off is that the publisher holds one connection and these row locks while waiting for the broker.

[The worker](../src/worker.ts) uses manual acknowledgements and limits unacknowledged deliveries with `PREFETCH`. A worker that loses its AMQP channel attempts to subscribe again. SIGTERM and SIGINT allow in-flight jobs to finish. An abrupt exit relies on redelivery.

The order ID is the business key across deliveries. `processOrder` atomically claims a pending order and accepts a resumed processing order. Mock payment runs outside a transaction, so duplicates may call it concurrently. With a fixed failure rate, hashing the order ID gives the same decision on each call. A separate hash includes the retry number for transient failures. The winner locks the order again and commits its result, reservation change and processed marker together. Another worker sees the terminal state and exits. A real payment provider would need an idempotency key, an inquiry endpoint and reconciliation of ambiguous charges before any release.

The worker retries a failed message up to `MAX_RETRIES` times in addition to the initial delivery. The delay begins at 100 ms and doubles up to two seconds, occupying one prefetch slot during the wait. Malformed messages go directly to `swiftcart.orders.dead`. The worker confirms each replacement or dead letter before acknowledging the original. Crashes between those steps can produce extra copies. Retry limits apply to each delivery chain. Broker redeliveries and administrative replays can start new attempts.

## Operator checks

Run these commands from the repository root against the local Compose stack. `GET /ready` checks PostgreSQL and, in Redis admission mode, Redis. A healthy response alone cannot establish that a publisher, RabbitMQ or a worker is available.

```sh
docker compose ps
docker compose exec rabbit rabbitmqctl list_queues name messages_ready messages_unacknowledged consumers
docker compose exec db psql -U swiftcart -d swiftcart
```

In the SQL shell, inspect the oldest rows and compare the order ID and request ID with the structured worker logs. Successful finalization logs require `LOG_LEVEL=debug`. The original checkout response also has an `X-Request-Id` header. A replay has its own HTTP request ID, while the order retains its original one.

```sql
SELECT o.id, o.request_id, o.status, now() - o.updated_at AS age,
       e.attempts, e.last_error, e.next_attempt_at, e.published_at,
       p.outcome, m.processed_at
FROM orders o
LEFT JOIN outbox_events e ON e.order_id = o.id
LEFT JOIN payment_attempts p ON p.order_id = o.id
LEFT JOIN processed_events m ON m.order_id = o.id
WHERE o.status IN ('PENDING', 'PROCESSING') OR e.last_error IS NOT NULL
ORDER BY o.updated_at LIMIT 20;
```

Exit the SQL shell with `\q`. Continue in the host terminal.

1. Check worker availability and broker connections first. The worker's `swiftcart_queue_ready` gauge on `http://127.0.0.1:3101/metrics` counts **ready** messages and can be zero while workers still hold deliveries. An unsuccessful broker check sets the gauge to `NaN`.
2. Inspect dead letters in [RabbitMQ management](http://127.0.0.1:55673) using the local `swiftcart` account and private `MQ_PASSWORD`. Preserve messages for diagnosis. A historical dead letter can refer to an order already recovered by reconciliation.
3. Correct the underlying failure and restore the publisher and workers. Check the SQL output again. Use `npm run reconcile` for stale durable orders. [Reconciliation](../src/reconcile.ts) checks for pending or processing orders whose last update was over 120 seconds ago. It creates missing events or marks old published or deferred events due again. It leaves recent publications and already-due events alone, then refreshes Redis stock snapshots. Avoid manually editing stock or generating a replacement checkout.
4. Confirm each affected order reaches a terminal state. A successfully processed payment has one payment result and one processed marker. A cancelled order should have neither.

The reconciliation output includes an audit snapshot taken **before** requeueing. Run it again after the backlog drains. The script exits with a failure code on inventory, reservation or payment mismatches. It never infers a charge or edits PostgreSQL stock to make the numbers match.

| Field | Interpretation |
| --- | --- |
| `inventory_mismatches` | Products where total minus available differs from units in pending, processing and confirmed orders. |
| `reservation_mismatches` | Orders with a missing reservation or one whose status disagrees with the order. |
| `payment_mismatches` | Confirmed or failed orders with a missing processed marker or missing or inconsistent payment outcome. Check cancellations separately. |
| `unresolved`, `stale_outbox` | Orders with no completion timestamp, and unpublished events created more than 120 seconds ago. During a busy run these can include work still progressing. |
| `repeated_publications` | Outbox rows with more than one publish attempt. This includes failed attempts. Worker counters distinguish retries from deliveries skipped after completion or cancellation. |
| `requeued`, `refreshed`, `expired` | Events made publishable, product snapshots processed and expired Redis deadline entries swept by this invocation. |

### Operating limits

Reconciliation scans durable records and refreshes every product in batches of 32. It also evicts product detail cache entries. Run it away from measured traffic. Persistent orders, published events, indexes and dead letters consume storage over time. There is no automated retention or backup policy. This design uses one local broker with persistent storage. The tests cover service restarts and leave backup restoration, disk loss and broker failover unverified.

## Repeat the recovery tests

Use a dedicated local stack with the API, publisher and worker stopped. Keep `ADMISSION=redis`, `PROCESSING=async`, `FAILURE_RATE=0` and `TRANSIENT_RATE=0` for the initial configuration. For a fresh checkout run the following from the repository root. Skip initialization if you already have a private `.env`. The seed script preserves existing stock, so check that product 2 has sufficient units on a reused database.

```sh
npm ci
npm run init:local
docker compose up -d --wait db redis rabbit
npm run migrate
npm run seed
npm run test:integration
npm run test:recovery
```

[The stock tests](../tests/integration/stock.test.ts) cover rollback, invalid transitions, expired Redis holds, key loss and requeueing. [The messaging tests](../tests/recovery/processing.test.ts) intentionally select a missing RabbitMQ virtual host, replay a published outbox row, reject a payment, terminate a worker subprocess during payment and exercise bounded retries. The last case retains a dead letter as diagnostic evidence and republishes the corresponding order after restoring payment. The suite consumes pending local messages and creates synthetic orders, so keep it separate from any ongoing demo or benchmark.

### Interrupt Redis and PostgreSQL

The following optional check **stops and restarts the local Redis and PostgreSQL containers**, one at a time. Run only on this project's dedicated Compose stack with no competing users. Keep the three infrastructure services healthy, ports 3100–3102 free and all application processes stopped. Use a local Docker context and the defaults above.

```sh
npm run build
node scripts/check-outages.mjs
docker compose ps
```

[The wrapper](../scripts/check-outages.mjs) starts its own API, publisher and worker. [The check](../scripts/outages.mjs) verifies service identity, Docker project, working directory and container health. For each interruption it places an order, stops the dependency, attempts a second checkout, restarts the dependency in a `finally` block and waits for readiness. It checks that the interrupted request returned 503 and created no order, retries the same key, then verifies both purchases against the order API, payment records and inventory reservations.

The [recorded local run](../benchmarks/results/outages.jsonl) shows a 503 with no order written during each interruption and two confirmed orders per service after recovery. This covers requests sent while a service was already stopped. A connection lost during SQL commit can still leave a durable order, which is why callers must reuse the original key. If the runner itself is interrupted, check `docker compose ps` and use `docker compose start db redis` to restore any stopped dependency before repeating the audit.

### PostgreSQL interruption investigation

The first interruption test passed. A [later run failed](../benchmarks/results/outage-failure.txt) while verifying recovery. A PostgreSQL connection closed while checked out and the background process received an [unhandled client error](../benchmarks/results/outage-error-excerpt.txt). The original pool-level error listener covered idle clients. It could not handle an error between statements on a borrowed client.

The retry after database restart had already created order 66781. Its outbox event had zero attempts, its reservation was HELD and no payment existed. Running the publisher and consumer again dispatched the outstanding event. The [before and after query](../benchmarks/results/recovered-order.json) shows one confirmed payment, one publication attempt and a consumed reservation. This was a manual restart. The test did not require correcting the inventory balance or inserting a replacement order.

[The pool](../src/infra.ts) now installs an error listener on each new client for its lifetime. Failed queries still reject. The transaction helper discards clients when rollback fails. The [regression](../tests/integration/stock.test.ts) sets a transaction-local idle timeout, waits for PostgreSQL to close that connection, checks that the query rejects and verifies another query succeeds.

In the [post-fix interruption run](../benchmarks/results/outages-revised.jsonl), Redis and PostgreSQL each returned to service. The API rejected checkouts during downtime with 503. Both pre-interruption orders and both retried purchases were confirmed with their payment and inventory records. [Process logs](../benchmarks/results/outage-retry-log.jsonl) show disconnects and publisher retries.

During a separate [test run](../benchmarks/results/overlapping-tests.txt), Compose started a competing publisher while the outbox test expected to publish the due row itself. That test failed when its publish call returned zero. With only infrastructure running, [all 25 tests passed](../benchmarks/results/final-tests.txt), including the publisher retry, connection interruption and overlapping idempotency tests. Run tests separately from the demo services.
