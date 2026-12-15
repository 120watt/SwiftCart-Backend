# Swift Cart

Swift Cart is a local flash-sale checkout backend. Many customers can try to buy the same final unit. A successful checkout response identifies a recoverable order, and the customer can retry the same key after a lost response. Payment is simulated and can complete after acknowledgement.

**Measured on one laptop.** In matched 30-second Linux loopback trials with 1,000 k6 virtual users, accepted throughput rose from 152.9 to 1,112.2 orders/s and accepted p95 fell from 6,672 to 1,050 ms. The optimized run confirmed all 34,463 orders. [Compare the exact settings and raw runs](docs/checkout-performance.md).

Node.js and TypeScript serve the Express API. PostgreSQL owns the durable ledger, Redis runs Lua admission checks, and RabbitMQ carries work to the payment worker. Prometheus collects service metrics for [Grafana](observability/README.md). See the [test results and limits](#checkout-measurements).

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

- **Busy products share transactions.** Requests waiting for the same product and price can commit together. Each purchase keeps its own order ID, hold and outbox event. The API waits for commit before returning 202.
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

## Checkout measurements

These are individual local runs on Windows 11 with Docker Desktop, a Ryzen AI 9 HX 370 and 24 GB RAM. Linux k6 shares the API network namespace. Each virtual user repeatedly buys one unit of the same product with a fresh key. Payment is simulated. The generator and services compete for host resources.

| Configured VUs | Duration | Batch limit | Accepted and confirmed | Unexpected | Accepted/s | Accepted p95 |
|---:|---:|---:|---:|---:|---:|---:|
| [1,000](benchmarks/results/stress-1797299431174/vu-1000.run.json) | 120 s | 32 | 142,377 | 0 | 1,180.8 | 1.01 s |
| [1,000 repeat](benchmarks/results/stress-1797312651464/vu-1000.run.json) | 120 s | 32 | 137,354 | 0 | 1,138.1 | 1.10 s |
| [2,000](benchmarks/results/stress-1797301525653/vu-2000.run.json) | 30 s | 32 | 35,120 | 0 | 1114.3 | 2.11 s |
| [5,000](benchmarks/results/stress-1797301795737/vu-5000.run.json) | 30 s | 32 | 39,564 | 0 | 1195.0 | 6.91 s |
| [10,000](benchmarks/results/stress-1797301901298/vu-10000.run.json) | 30 s | 32 | 33,503 | 20,691 | 956.5 | 12.00 s |
| [10,000](benchmarks/results/stress-1797302352388/vu-10000.run.json) | 30 s | 128 | 54,892 | 41 | 1,654.3 | 23.26 s |
| [10,000 repeat](benchmarks/results/stress-1797312505330/vu-10000.run.json) | 30 s | 128 | 44,447 | 1,824 | 1,327.1 | 25.17 s |
| [10,000 larger queue](benchmarks/results/stress-1797312585546/vu-10000.run.json) | 30 s | 128 | 57,162 | 0 | 1,652.3 | 28.10 s |

The first batch-128 run passed with 41 dial timeouts. An instrumented repeat failed. Raising the temporary container's listener ceiling and requested backlog to 16,384 eliminated measured overflows in the final trial. **Zero errors still came with a 33.47 s accepted p99** and 12.28 seconds of drain. Confirmed throughput including drain was 1,127.1/s. The final run reached 9,360 in-flight API requests and 9,999 distinct purchasing accounts. Increasing the batch size improved acceptance under pressure at a substantial tail-latency cost. [Full ledger](benchmarks/results/stress-ledger.md) · [Diagnostics and reproduction](docs/checkout-performance.md) · [Original experiments](docs/performance-report.md)

### Reproduce a run

Use a large seeded local store and the dependencies above. Stop the application profile and Prometheus first, leaving PostgreSQL, Redis and RabbitMQ running. The runner starts temporary application containers. All stress tests append synthetic data. Start small.

```sh
npm run build
docker compose --profile app build api
docker pull grafana/k6:2.4.0
node scripts/bench.mjs stress direct 8192 100 30 96 32 32
node scripts/bench.mjs stress direct 8192 1000 120 96 32 32
node scripts/bench.mjs stress direct 16384 10000 30 96 32 128
node scripts/stress-report.mjs
```

The arguments after `direct` are backlog, VUs, seconds, worker prefetch, pool limit per service and batch limit. Treat these as test configurations. The default batch limit is 32. Keep the total PostgreSQL connection budget within server capacity. The [read-only audit](scripts/audit-checkout.sql) checks inventory, reservations, payments, duplicates and unpublished events.

## Limits and shutdown

The mock provider, local HTTP, in-memory per-process rate limiting and single-node services are for development. Redis snapshots can temporarily understate stock. Broker downtime can extend pending time even when the API is ready. Reconciliation reports unexpected durable data differences for human review. Configured VUs differ from simultaneous API requests. Production capacity and latency under distributed traffic remain untested.

Stop host processes with Ctrl+C. Use `docker compose --profile app stop` to stop this project's containers while keeping data. If monitoring is enabled, use `docker compose -f docker-compose.yml -f docker-compose.monitoring.yml --profile app stop`.

## Project notes

Devansh Srivastava's Swift Cart project was developed with OpenAI Codex assistance from an [empty repository](docs/initial-audit.md). The [execution record](docs/progress.md) distinguishes implementation, experiments and limitations. The [interview guide](docs/interview-preparation.md) and [resume evidence](docs/resume-evidence.md) connect claims to code and measured results.

## Frontend demonstration console

An integrated React + TypeScript + Vite frontend lives under [`frontend/`](frontend/README.md). It provides a customer storefront (catalogue, cart, direct single-product checkout, order lifecycle polling and cancellation), an interactive Flash Sale Lab (bounded concurrency bursts, idempotency replay/conflict tests, async lifecycle tracing and sanitized request inspector) and an Engineering Console (live service probes, Prometheus time-series metrics and a historical benchmark explorer).

On a fresh clone, complete [Run locally](#run-locally) through the seed and build steps first. Start the stack with monitoring from the root, then open [the storefront](http://127.0.0.1:5173).

```sh
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml --profile app up -d --build --wait
cd frontend
npm ci
npm run dev
```

Use **Sign In / Register** to create a synthetic customer. Choose Flash 2 and check out one unit, then follow its order through payment. The Lab also creates real local orders. The historical explorer works without a running database.

Vite proxies `/api/v1/*`, `/health` and `/ready` to `http://127.0.0.1:3100`, restricts `/prom/*` to read-only Prometheus queries on `127.0.0.1:59090` and exposes fixed-target health probes without scraping `/metrics` independently. See [`frontend/README.md`](frontend/README.md) for build, test, proxy and limitation details.
