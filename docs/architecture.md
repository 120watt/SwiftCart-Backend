# Checkout architecture

The asynchronous Redis path now groups waiting requests for the same product and price. Each keeps a distinct order, hold and outbox row. On a partial match the transaction rolls back before trying individual orders. See [batching and confirmation](checkout-performance.md#what-changed).

Swift Cart sells a fixed quantity of one product per checkout. A cart is an editable list for browsing and pricing. A purchase names its product, quantity and expected unit price explicitly. This keeps contention on one stock row and lets a retry describe the same purchase even after the cart changes. A multi-product atomic checkout would need an immutable cart version and a consistent lock order across products.

```mermaid
flowchart LR
    Client -->|HTTP| API[Express API]
    API -->|JWT and Zod| Buy[Checkout]
    API -->|Product details| Redis
    Buy -->|Provisional hold| Redis[(Redis + Lua)]
    Buy -->|One transaction| DB[(PostgreSQL)]
    DB -->|Due outbox rows| Pub[Publisher]
    Pub -->|Persistent message + confirm| MQ[RabbitMQ]
    MQ -->|Manual acknowledgement| Worker[Payment worker]
    Worker -->|Payment and terminal state| DB
    Worker -->|Bounded retries| MQ
    Worker -->|Exhausted| DLQ[Dead letters]
    Audit[Reconciliation] --> DB
    Audit --> Redis
    Prom[Prometheus] --> API
    Prom --> Worker
    Prom --> Pub
    Grafana --> Prom
```

## Trace a purchase

```mermaid
sequenceDiagram
    actor Customer
    participant API
    participant Redis
    participant DB as PostgreSQL
    participant P as Publisher
    participant Q as RabbitMQ
    participant W as Worker
    Customer->>API: POST checkout with key, product, price and quantity
    API->>DB: Look for account plus key
    alt Already accepted
        API-->>Customer: Existing order or 409 on changed payload
    else New request
        API->>Redis: Sweep expired holds and reserve by UUID
        Redis-->>API: Hold granted or reject
        opt Granted
            API->>DB: BEGIN, insert price-checked order
            API->>DB: Conditional stock decrement, reservation and event
            DB-->>API: COMMIT acknowledged
            API->>Redis: Settle hold with versioned snapshot
            API-->>Customer: 202 with order ID
            P->>DB: Lock due outbox rows, skip locked
            P->>Q: Persistent order ID and correlation ID
            Q-->>P: Confirm
            P->>DB: Mark published and commit
            Q->>W: Deliver
            W->>DB: Claim or resume PROCESSING
            W->>W: Simulate payment
            W->>DB: Lock order, record outcome, consume or release, commit
            W-->>Q: Acknowledge
            Customer->>API: GET order
            API-->>Customer: Latest durable state
        end
    end
```

A rejection before commit creates no accepted sale. If the connection fails during commit the outcome is ambiguous. The client retries with the original key. The outbox can be picked up immediately after commit, including before the first HTTP response arrives. Its publication and the response have no required relative order.

## Invariants and boundaries

- PostgreSQL holds the lifetime stock received, currently available stock and each order. Under the normal write paths, `total - available` equals the sum of quantities in `PENDING`, `PROCESSING` and `CONFIRMED`. Tests and reconciliation check this equality independently. SQL checks also reject negative balances.
- Redis holds a versioned copy of the available count and a hash of provisional quantities with sorted-set deadlines. One Lua execution sweeps up to 256 overdue holds, checks the remaining quantity and adds a UUID once. A five-second snapshot age forces a database refresh on the next attempt. A commit updates the snapshot only if its revision is current, removes that UUID and invalidates the product cache. Cancellation and failed payments increase the durable balance and revision first.
- A PostgreSQL reservation remains held until a terminal outcome. Expiring a precommit Redis hold cannot cancel an accepted order. Stale or double-counted holds can reject a buyer temporarily. A lost cache can admit too many attempts to the SQL gate. The conditional SQL update remains mandatory in both cases.
- The API serializes overlapping requests for the same account and key within one process. Across processes the unique index and conflict lookup prevent duplicate sales. Another replica racing the initial commit can temporarily report no stock. A later same-key retry returns the committed order.
- The broker carries an order ID. The worker reads the authoritative quantity, price and status. The simulated provider returns a deterministic outcome per order. A real provider would need a durable provider-side idempotency key, outcome lookup and a reconciliation procedure for uncertain charges.

```mermaid
stateDiagram-v2
    [*] --> PENDING
    PENDING --> CANCELLED: Customer cancels
    PENDING --> PROCESSING: Worker claims
    PROCESSING --> CONFIRMED: Payment succeeds
    PROCESSING --> FAILED: Payment rejected
    PROCESSING --> PROCESSING: Resume after interruption
```

## Operational model

[HTTP handlers](../src/http) authenticate, validate and authorize. [Checkout](../src/checkout.ts) owns the order transaction, cancellation and stock release. [Lua](../src/reservations.ts) owns the provisional holds. [Processing](../src/processing.ts) implements publishing, payment and consumption. [Infrastructure](../src/infra.ts) supplies the pool, transaction helper, metrics, correlation IDs and local configuration.

The API can safely accept work during a broker outage. Readiness checks the database and Redis admission dependency. It does not guarantee that workers are making progress. Track the oldest outstanding orders and outbox age with [reconciliation](../src/reconcile.ts), and inspect the [recovery guide](failure-recovery.md) before replaying events. The optional [monitoring stack](../observability/README.md) scrapes each process. Set `LOG_LEVEL=debug` to correlate the response header with the order, broker correlation ID and worker logs.

All services are single-node local development instances. The benchmark uses three Node processes on Windows and three data services in Docker Desktop. The Compose app profile places the Node processes in containers as well. No cross-service ACID transaction, high availability, real payment settlement or exactly-once delivery is assumed.
