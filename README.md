# Swift Cart

Swift Cart is a local flash-sale checkout backend. Many customers can try to buy the same final unit. A successful checkout response identifies a recoverable order, and the customer can retry the same key after a lost response. Payment is simulated and can complete after acknowledgement.

In the [contention suite](benchmarks/results/tests.txt), each of three 1,000-attempt trials with 100 units ended with 100 confirmations, 900 stock rejections, zero available units and no missing accepted IDs. The suite uses ten waves of 100 calls. [HTTP load tests](docs/performance-report.md) measure concurrency and latency separately.

On a single Windows host with Docker Desktop, the [revised checkout](docs/performance-report.md#revised-checkout) had a median accepted p95 of **171 ms** across three five-second, 10-VU runs. The separate 250-VU stage reached **1,978 ms** at p95. Faster acceptance shifted work into the queue. Increasing worker prefetch reduced the backlog in [a separate experiment](docs/performance-report.md#worker-tuning).

![One local capacity sweep for each checkout implementation](benchmarks/results/capacity.svg)

## Architecture

```mermaid
flowchart LR
    Client --> API[Express + TypeScript]
    API -->|JWT, validation| Checkout
    Checkout -->|Provisional hold| Cache[(Redis + Lua)]
    Checkout -->|Stock, order and outbox| DB[(PostgreSQL)]
    DB --> Publisher
    Publisher -->|Confirmed publication| Queue[RabbitMQ]
    Queue --> Worker[Mock payment worker]
    Worker -->|Finalize or release| DB
    Worker -->|Exhausted retries| DLQ[Dead letters]
    Audit[Reconciliation] --> DB
    Audit --> Cache
```

```mermaid
sequenceDiagram
    actor Buyer
    participant API
    participant Redis
    participant DB as PostgreSQL
    participant Relay as Publisher and RabbitMQ
    participant Worker
    Buyer->>API: POST checkout with Idempotency-Key
    API->>DB: Check existing order for this account
    alt Matching replay
        API-->>Buyer: Existing order ID
    else New purchase with stock
        API->>Redis: Reserve quantity by UUID
        API->>DB: Commit price-checked order, debit, hold and event
        API->>Redis: Settle provisional hold
        API-->>Buyer: 202 with order ID
        DB->>Relay: Due event
        Relay->>Worker: Deliver order ID
        Worker->>DB: Claim and finalize after mock payment
        Worker-->>Relay: Acknowledge
        Buyer->>API: GET order status
    end
```

- **PostgreSQL decides the sale.** An update locks the stock row and checks available units. An account and idempotency key identify at most one order. Prices use integer paise.
- **Redis accelerates admission and product reads.** Explicit deadlines recover abandoned precommit holds. Payment failure or cancellation releases stock inside a database transaction.
- **Delivery is at least once.** The outbox and publisher confirmations close a failure window between committing an order and sending work. Consumers recheck state under a lock. A bounded retry chain sends exhausted deliveries to a dead-letter queue.
- **Carts and checkout are separate.** A cart holds editable quantities. Checkout buys a specified quantity of one product at an expected price. This API does not submit an entire cart.

See [architecture and state transitions](docs/architecture.md), [database design and measured SQL plans](docs/database-design.md), [engineering decisions](docs/engineering-decisions.md) and [recovery procedures](docs/failure-recovery.md).

## Run locally

Use Node.js 24 or 26, npm, Git and Docker Compose with Linux containers. Install k6 only for benchmarks. Dependencies are locked in [package-lock.json](package-lock.json). Commands below run from the repository root. On Windows, use `npm.cmd` if PowerShell restricts npm scripts.

```sh
npm ci
npm run init:local
docker compose up -d --wait db redis rabbit
npm run migrate
npm run seed
npm run build
```

Run initialization once. It creates a private `.env` from [.env.example](.env.example) and refuses to overwrite it. Retain that file while you reuse the database and broker volumes. Seed **once on an empty store**. For benchmark data, replace `npm run seed` with `npm run seed -- --large`. A populated store is left intact.

| Dataset | Accounts including admin | Products | Historical orders |
|---|---:|---:|---:|
| Development | 100 | 20 | 50 |
| Large | 10,000 | 1,000 | 20,000 |

Set `CUSTOMERS`, `PRODUCTS`, `HISTORY`, `STOCK` or `SEED` before the first seed to customize generation. Supported maxima are 100,000 accounts, 10,000 products and 500,000 historical purchases. The [generator](scripts/seed.ts) uses seed 2027 for predictable catalogue prices and historical assignments. Password hashes use a random salt. Product 1 opens at 100 units. Products 2–5 are additional flash products. Other stock defaults to one million units per product to avoid selling out during throughput runs.

### Check the implementation

With only the three infrastructure services running, use the following commands. These tests create synthetic accounts and purchases. Recovery tests terminate their own worker and leave a diagnostic dead letter. Use the dedicated local stack.

```sh
npm run typecheck
npm run lint
npm test -- --coverage
npm run reconcile
```

To isolate a suite, run `npm run test:unit`, `npm run test:integration`, `npm run test:concurrency` or `npm run test:recovery`. The separate [opt-in outage test](docs/failure-recovery.md#interrupt-redis-and-postgresql) restarts this project's Redis and PostgreSQL containers. The [CI workflow](.github/workflows/ci.yml) excludes disruptive service interruptions and k6 load.

### Start the API and workers

```sh
docker compose --profile app up -d --build --wait
curl http://127.0.0.1:3100/health
curl http://127.0.0.1:3100/ready
curl http://127.0.0.1:3100/api/v1/products/2
```

For source development, keep the infrastructure running and start `npm run api`, `npm run publisher` and `npm run worker` in separate terminals instead of the app profile. Host ports are 3100–3102 for the application, 55432 for PostgreSQL, 56379 for Redis, 55672 for AMQP and 55673 for RabbitMQ management. [Prometheus and Grafana](observability/README.md) are optional.

### Make a purchase

Import the [Postman collection](postman/SwiftCart.postman_collection.json) and [local environment](postman/SwiftCart.local.postman_environment.json), select **Swift Cart local** and run the collection in order. It generates a synthetic customer and exercises authentication, products, cart, checkout, retries, conflicts and cancellation. The [API reference](docs/api-reference.md) and [OpenAPI contract](docs/openapi.yaml) cover all routes. Here is the purchase request after login.

```http
POST /api/v1/checkout HTTP/1.1
Host: 127.0.0.1:3100
Content-Type: application/json
Authorization: Bearer <local customer token>
Idempotency-Key: example-purchase-1

{"productId":2,"quantity":1,"expectedPrice":10000}
```

Expect HTTP 202 with `id`, `status` and `replayed`. Read `GET /api/v1/orders/{id}` with the same token. Send the same key and body to retrieve the purchase again. Changing the quantity under that key returns 409. A [PowerShell walkthrough](docs/interview-preparation.md) shows the entire flow without exposing credentials.

## Reproduce the experiments

Stop any standalone API, publisher and worker first. If using the app profile, run `docker compose --profile app stop api publisher worker`. Stop the [monitoring profile](observability/README.md) before benchmarking. Keep the three data services running. Use the large seed for the comparison below.

```sh
npm run build
npm run bench -- smoke
npm run bench -- normal
npm run bench -- compare
npm run bench -- verify
npm run bench -- tune
npm run bench -- capacity
npm run bench -- soak
npm run report
npm run reconcile
node --import tsx scripts/plans.ts
```

The [runner](scripts/bench.mjs) starts its own local processes, creates a fresh product per trial and saves time-stamped groups in [benchmarks/results](benchmarks/results). The [k6 script](benchmarks/scripts/load.js) only targets loopback. Start small. The capacity suite reaches 250 VUs. The soak lasts two minutes. Read the [method](docs/benchmark-method.md) and [performance report](docs/performance-report.md) before interpreting the [generated tables](benchmarks/results/summary.md). The committed baseline and revised results identify their exact source revisions.

## Limits and shutdown

The mock provider, local HTTP, in-memory per-process rate limiting and single-node services are for development. Redis snapshots can temporarily understate stock. Broker downtime can extend pending time even when the API is ready. Reconciliation reports unexpected durable data differences for human review. No result establishes 10,000 concurrent checkouts, a universal latency target or a reduction in main-thread blocking.

Stop host processes with Ctrl+C. Use `docker compose --profile app stop` to stop this project's containers while keeping data. If monitoring is enabled, use `docker compose -f docker-compose.yml -f docker-compose.monitoring.yml --profile app stop`.

## Project notes

Devansh Srivastava's Swift Cart project was developed with OpenAI Codex assistance from an [empty repository](docs/initial-audit.md). The [execution record](docs/progress.md) distinguishes implementation, experiments and limitations. The [interview guide](docs/interview-preparation.md) and [resume evidence](docs/resume-evidence.md) connect claims to code and measured results.
