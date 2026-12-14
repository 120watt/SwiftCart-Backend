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

[Redis admission](../src/reservations.ts) tracks pending holds separately from the SQL stock snapshot. A hold can temporarily count against the available quantity twice while an older response is in flight. The revision guard prevents an old snapshot from replacing a newer one. A refresh after five seconds or a cache miss reads PostgreSQL again. Redis failure during admission rejects the attempt with a retryable error. SQL still checks available units under a row lock, including after Redis restarts. Never increment SQL stock solely because a Redis deadline passed.

In synchronous benchmark mode the API calls the same payment routine directly after committing an order. A crash here leaves no delivery for RabbitMQ to requeue. Recovery must find unfinished orders by age in PostgreSQL and issue the missing event.

## Delivery contract

[The publisher](../src/publisher.ts) polls every 20 ms when idle. [publishBatch](../src/processing.ts) locks up to 128 **outbox rows** with `FOR UPDATE SKIP LOCKED`. It marks them published only after mandatory, persistent sends to the durable `swiftcart.orders` queue have received confirmations. A returned message, negative acknowledgement or five-second confirmation timeout causes a batch retry. A database failure can also roll back the bookkeeping. The trade-off is that the publisher holds one connection and these row locks while waiting for the broker.

[The worker](../src/worker.ts) uses manual acknowledgements and limits unacknowledged deliveries with `PREFETCH`. A worker that loses its AMQP channel attempts to subscribe again. SIGTERM and SIGINT allow in-flight jobs to finish. An abrupt exit relies on redelivery.

The order ID is the business key across deliveries. `processOrder` atomically claims a pending order and accepts a resumed processing order. Mock payment runs outside a transaction, so duplicates may call it concurrently. With a fixed failure rate, hashing the order ID gives the same decision on each call. A separate hash includes the retry number for transient failures. The winner locks the order again and commits its result, reservation change and processed marker together. Another worker sees the terminal state and exits. A real payment provider would need an idempotency key, an inquiry endpoint and reconciliation of ambiguous charges before any release.

The worker retries a failed message up to `MAX_RETRIES` times in addition to the initial delivery. The delay begins at 100 ms and doubles up to two seconds, occupying one prefetch slot during the wait. Malformed messages go directly to `swiftcart.orders.dead`. The worker confirms each replacement or dead letter before acknowledging the original. Crashes between those steps can produce extra copies. Retry limits apply to each delivery chain. Broker redeliveries and administrative replays can start new attempts.

## Operator checks

Run these commands from the repository root against the local Compose stack.

```sh
docker compose ps
docker compose exec rabbit rabbitmqctl list_queues name messages_ready messages_unacknowledged consumers
docker compose exec db psql -U swiftcart -d swiftcart
```

In the SQL shell, inspect the oldest rows and compare the order ID and request ID with the structured worker logs.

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

1. Check worker availability and broker connections first. The queue gauge counts **ready** messages and can be zero while workers still hold deliveries.
2. Inspect dead letters in RabbitMQ management on loopback port 55673 using the local Compose account. Preserve messages for diagnosis. A historical dead letter can refer to an order already recovered by reconciliation.
3. Correct the underlying failure and restore the publisher and workers. Check the SQL output again. Use `npm run reconcile` for stale durable orders. [Reconciliation](../src/reconcile.ts) checks for unfinished orders older than 120 seconds and creates missing outbox entries or makes stale publications due again. It leaves recent publications alone and refreshes Redis stock snapshots. Avoid manually editing stock or generating a replacement checkout.
4. Confirm each affected order reaches a terminal state. A successfully processed payment has one payment result and one processed marker. A cancelled order should have neither.

The reconciliation output reports the audit snapshot **before** requeueing. Run it again after the backlog drains. Review inventory, reservation and payment mismatches individually. The script exits with a failure code on those discrepancies and never infers a charge or edits PostgreSQL stock to make the numbers match. A repeated publication can indicate a previous publish failure or a duplicate send. The worker delivery counters distinguish retries from orders skipped in a terminal state.

This design assumes a single local broker with persistent storage. Losing both the PostgreSQL data and its backups is outside its recovery model.

## Repeat the recovery tests

Use a dedicated, migrated, seeded local stack with the API, publisher and worker stopped. Keep `PROCESSING=async`, `FAILURE_RATE=0` and `TRANSIENT_RATE=0` for the initial configuration.

```sh
npm run test:recovery
```

[The messaging tests](../tests/recovery/processing.test.ts) intentionally select a missing RabbitMQ virtual host, replay a published outbox row, reject a payment, terminate a worker subprocess during payment and exercise bounded retries. The last case retains a dead letter as diagnostic evidence and republishes the corresponding order after restoring payment. The suite consumes pending local messages and creates real orders, so use a separate stack from any ongoing demo or benchmark.
