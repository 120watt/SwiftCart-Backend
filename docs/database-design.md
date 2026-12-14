# PostgreSQL design

[The migration](../migrations/001_store.sql) defines the durable store. [The migration runner](../scripts/migrate.ts) records filenames in `migrations` and takes a transaction-scoped advisory lock to serialize schema changes. Add a new numbered SQL file for the next change. Editing an applied file will leave existing installations unchanged.

## Data model

```mermaid
erDiagram
    users ||--o{ cart_items : owns
    products ||--o{ cart_items : appears_in
    products ||--o| inventory : has
    users ||--o{ orders : places
    products ||--o{ orders : appears_in
    orders ||--o| inventory_reservations : holds
    orders ||--o| outbox_events : schedules
    orders ||--o| payment_attempts : settles
    orders ||--o| processed_events : completes

    users {
        int id PK
        text email UK
        text password_hash
        text role
    }
    products {
        int id PK
        text name
        text category
        int price
    }
    inventory {
        int product_id PK, FK
        int total
        int available
        bigint revision
    }
    cart_items {
        int user_id PK, FK
        int product_id PK, FK
        int quantity
    }
    orders {
        int id PK
        int user_id FK
        int product_id FK
        int quantity
        int unit_price
        varchar idempotency_key
        text request_id
        text status
        timestamptz created_at
        timestamptz updated_at
        timestamptz completed_at
    }
    inventory_reservations {
        uuid id PK
        int order_id UK, FK
        text status
        timestamptz created_at
    }
    outbox_events {
        int id PK
        int order_id UK, FK
        int attempts
        timestamptz next_attempt_at
        timestamptz published_at
        text last_error
        timestamptz created_at
    }
    payment_attempts {
        int order_id PK, FK
        text outcome
        timestamptz created_at
    }
    processed_events {
        int order_id PK, FK
        timestamptz processed_at
    }
```

The diagram shows database cardinalities. The application expects an inventory row for every sellable product and a reservation for every committed order. A foreign key from a child to its parent alone cannot guarantee that the child exists. [Reconciliation](../src/reconcile.ts) checks order and reservation agreement.

### What each row represents

- **Customers and carts.** One user owns one implicit cart. A line's quantity depends on both user and product, the composite primary key. Cart reads join current product names and prices. The cart reserves no units. A separate cart header would become useful for multiple saved baskets or cart-level attributes.
- **Products and inventory.** Product details change independently of the heavily updated stock row. Keeping them separate lets checkout update a narrow row by product ID. Categories are labels without their own attributes.
- **Orders.** Buy-now checkout purchases one product. The order stores a quantity and the agreed unit price in integer paise. This historical amount remains valid if the catalogue price changes. A multi-product purchase would require order lines with individual price snapshots and a consistent lock order across products.
- **Reservations.** The durable reservation refers to an order for product and quantity. Its UUID links the provisional Redis hold to SQL. The ledger state is `HELD`, `CONSUMED` or `RELEASED`. An order's SQL hold survives expiry of the provisional Redis hold.
- **Messaging and payment.** One outbox row represents the request to process an order. Repeated sends update the same row. `payment_attempts` stores one final mock decision per order, while `processed_events` marks durable processing. Transient retries have no payment record. Supporting multiple event types or real authorization, capture and refund histories would require additional keys and rows.

## Invariants and transaction boundaries

[Checkout](../src/checkout.ts) uses the transaction helper in [infra.ts](../src/infra.ts) so every statement in a transaction uses one pooled connection. The unique pair `(user_id, idempotency_key)` serializes conflicting inserts. The existing order's product, quantity and unit price determine whether a repeat is a replay or a conflict.

SQL checks quantities between 1 and 100, positive unit prices and `0 ≤ available ≤ total`. During checkout the application subtracts stock using a guarded update.

```sql
UPDATE inventory
SET available = available - $2, revision = revision + 1
WHERE product_id = $1 AND available >= $2
RETURNING available, revision;
```

Under Read Committed, a competing update waits for the row and rechecks the predicate against the committed value. If no row qualifies, the transaction rolls back the new order. On success, the order, stock change, reservation and asynchronous outbox event commit together. Redis and RabbitMQ have separate recovery paths described in [failure recovery](failure-recovery.md).

The SQL trigger allows `PENDING → PROCESSING → CONFIRMED`, `PENDING → PROCESSING → FAILED` and `PENDING → CANCELLED`. A terminal order must have a completion timestamp. [Finalization](../src/processing.ts) locks the order before recording the outcome. Failure or cancellation returns units to available stock once. Confirmation consumes an existing allocation.

The cross-table invariant for each product is **total received = available + held units + consumed units**. This deliberately stores a running balance for fast checkout. A row-level check cannot verify the sum across orders. The reconciliation query compares allocated units to the sum of pending, processing and confirmed quantities. It also checks reservation states and final payment records. A mismatch requires investigation. [Historical seed orders](../scripts/seed.ts) add their units to total received so the configured starting availability is preserved.

## Index decisions

| Access path | Purpose | Cost or limitation |
| --- | --- | --- |
| Unique `users(email)` and `orders(user_id, idempotency_key)` | Login, replay lookup and duplicate exclusion | An extra uniqueness check on insert. The second key orders by idempotency key within each account. |
| `cart_items(user_id, product_id)` primary key | Read all lines for one owner and atomically add to a specific line | A lookup by product alone cannot efficiently use the leading column. |
| `orders_by_user(user_id, id DESC)` | Read a customer's newest IDs first and stop at a page boundary | Extra index entry for each order. Large offsets still require skipping earlier entries. |
| `orders_by_product(product_id)` | Inspect sales and reserved quantities for a single product | Full reconciliation may still scan the whole order table. |
| `orders_active(updated_at)` restricted to pending and processing | Find old unfinished orders | Entry changes during processing and leaves the live set on finalization. |
| `pending_events(next_attempt_at, id)` restricted to unpublished rows | Pick due events in order and skip locked rows | Retries update the index and publication removes the live entry. |
| `products_by_category(category, id)` | Filter one category and paginate by ID | The name substring search can still scan rows. |

Indexes consume space and add write work. Only the order-page index was isolated in the experiment below.

## Order-page experiment

[The saved PostgreSQL plans](../benchmarks/results/plans.json) come from [scripts/plans.ts](../scripts/plans.ts). Run this from the repository root after local migration and seeding.

```sh
node --import tsx scripts/plans.ts
```

The script copies the current orders into a session-local temporary table and recreates the other four order indexes. It runs `ANALYZE` once, measures the query, adds `orders_by_user` to that same temporary copy and repeats. PostgreSQL removes the copy at transaction end. The script leaves persistent data and indexes untouched. If the original artifact exists, reruns write a timestamped JSON file under `.local/`.

The [order list route](../src/http/shop.ts) requests the first 20 records for a customer in descending ID order. The experiment uses its projection and pagination with `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)`. It selects the account with the median order count and the busiest account among accounts with orders, breaking ties by user ID. Each account and variant gets two warm-ups and five timed executions. Matching SHA-256 digests verify that both variants returned identical ordered pages.

On 15 December 2026 in India, PostgreSQL 17.12 saw 20,321 orders across 10,001 accounts with orders, including 20,000 seeded historical orders. The artifact records the base revision, an uncommitted-source flag and the measured script's SHA-256. Query execution times below exclude planning, network transfer and API work.

| Account and index | Five execution times in ms | Median in ms | Local block hits per trial |
| --- | --- | ---: | ---: |
| Median, 2 orders, without | 0.084, 0.081, 0.070, 0.064, 0.081 | 0.081 | 4 |
| Median, 2 orders, with | 0.061, 0.080, 0.067, 0.066, 0.079 | 0.067 | 4 |
| Busiest, 60 orders, without | 0.110, 0.095, 0.080, 0.078, 0.086 | 0.086 | 11 |
| Busiest, 60 orders, with | 0.046, 0.048, 0.045, 0.045, 0.045 | 0.045 | 10 |

For the busiest account, the first recorded baseline plan used a bitmap scan on the unique user/key index, fetched 60 rows and sorted for a 20-row page. With the extra index, PostgreSQL used an ordered index scan and stopped after 20 rows. For the two-order account both recorded plans still used a bitmap scan and sort. Those timing ranges overlap.

The additional index occupied 475,136 bytes (464 KiB). All measured trials had zero local block reads. This was a warmed, single-session test on temporary storage in a fixed variant order. Instrumentation overhead matters at this scale. The plan change supports keeping the index for customers with longer histories. The test cannot quantify concurrent HTTP gains, cold storage behavior or the extra write latency.
