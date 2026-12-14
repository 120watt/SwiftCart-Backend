# Swift Cart interview preparation

Use these scripts as practice material. The implementation, tests and documentation were developed with AI assistance. Explain the parts you have personally run, reviewed or changed. When discussing ownership, describe a decision you verified and the evidence that shaped it. For numbers, use the [measured runs and limitations](performance-report.md).

## 30-second introduction

Swift Cart handles a flash sale where many customers want the last few units. A Redis script makes a provisional reservation. PostgreSQL decides whether to accept the purchase and records the work needed for payment. RabbitMQ delivers that work to a worker. The API can acknowledge an order before the mock payment finishes. The interesting questions are what happens after a crash and how to prove the stock numbers still add up.

## 90-second explanation

Imagine that two phones both show one unit in stock. Each customer clicks Buy. If both requests read the same quantity and then write zero, two orders can appear against one unit. Swift Cart uses an atomic check in Redis and a second durable inventory check in PostgreSQL. The customer sends the observed price and an idempotency key, so a retry after a lost response can recover the existing order.

In asynchronous mode, one SQL transaction reserves stock, inserts an order and saves a publication task called an outbox event. After commit the API can send HTTP 202. A separate process publishes the event and waits for RabbitMQ to confirm receipt. The consumer simulates a payment, records the outcome and acknowledges the delivery. If it crashes after the database commit, RabbitMQ may send the same message again. A locked state check and unique records protect finalization.

For evidence, compare accepted checkout latency with the time needed to finish the order. Also inspect stock, unresolved reservations, duplicate keys and the message backlog. Fast responses have limited value if accepted orders sit in the queue for minutes.

## Five-minute walkthrough

### Minute 1 · Draw the race

Draw two request timelines on a whiteboard. Put a read of `available = 1` on each line before either write. Each request now believes it can buy the unit. A database check that prevents negative stock alone would still permit both writes to set the value to zero. Describe the stronger requirement. Each accepted order must own a distinct quantity of durable inventory. One stock mutation must see the result of the previous one. The cart only records interest, so a cart addition gives no reservation guarantee. Show [the cart and checkout routes](../src/http/shop.ts).

### Minute 2 · Follow a request into storage

Start in [createApp](../src/app.ts) and follow the authentication middleware in [auth.ts](../src/http/auth.ts). A signed token identifies the user. The server validates product ID, quantity, observed unit price and the idempotency header. Follow [checkout](../src/checkout.ts). Redis can provisionally hold stock while the durable operation runs. The SQL update subtracts units only where `available >= quantity`. After waiting for a competing writer, PostgreSQL rechecks that condition. Each order stores the price at purchase time in paise. If the customer repeats a successful request with a different quantity under the same key, the API returns a conflict.

### Minute 3 · Draw the commit boundary

Box the order, inventory change, reservation and asynchronous outbox row together. PostgreSQL commits or rolls back that group. Redis and RabbitMQ sit outside the box. If the API dies after commit, a retry can return the order. If the broker goes offline, the database still holds the event. [publishBatch](../src/processing.ts) claims due rows using `FOR UPDATE SKIP LOCKED`. A second publisher can process a different batch. [The broker adapter](../src/messaging/broker.ts) sends persistent messages to a durable queue and waits for confirmation. A crash before the database records publication creates a duplicate-delivery window. Draw that window explicitly.

### Minute 4 · Walk through a failure

Show [processOrder and deliver](../src/processing.ts). A worker claims a pending order, waits for a deterministic mock payment outside the final transaction, then locks the order and checks its current status. One finalizer records the payment, adjusts the reservation and writes a processed marker. A declined payment releases the held stock. A transient error follows a bounded retry path, and exhaustion routes the message to the dead-letter queue. If the worker disappears while payment is pending, a later delivery can resume `PROCESSING`. With a real payment gateway, use a stable provider-side idempotency key and query uncertain outcomes before charging again.

### Minute 5 · Defend the measurements

Open [the k6 script](../benchmarks/scripts/load.js) and [the workload definitions](benchmark-method.md). Contrast a hot product with plentiful stock against the 100-unit flash product. In the second case many requests should fail the stock check. A quick rejection cannot count as an accepted purchase. Compare the accepted response distribution, committed final outcomes and outstanding work. Explain the load generator's location and the fact that an active VU can be sleeping or waiting for the server. Finish by naming one limitation visible in the evidence and one experiment that would isolate its cause.

## Questions to rehearse

### Node.js, APIs and trust

1. **How can a single JavaScript thread oversell inventory?** While one handler awaits SQL, another can read the same row. External operations continue independently. Additional API processes create even more interleavings.

2. **What does the event loop do?** It schedules JavaScript callbacks as timers, sockets and other operations become ready. Awaiting network I/O releases the current handler's turn. A long synchronous computation holds the thread and delays unrelated callbacks.

3. **Why does the worker help?** It moves payment waiting and finalization into another process with its own concurrency limit. That removes work from the HTTP response path. Even a synchronous checkout handler can await payment without blocking JavaScript execution.

4. **Why validate at runtime when TypeScript is strict?** Type annotations disappear during compilation. A client can still submit a string, a negative quantity or an unexpected role field. Zod rejects malformed inputs at the boundary.

5. **How are passwords and tokens handled?** Registration stores a bcrypt hash. Login compares the supplied password and signs a time-limited JWT. Requests verify the signature algorithm, subject, role and expiry. Keep secrets out of URLs and logs. A signed JWT payload remains readable.

6. **Can a customer read another person's order by guessing its ID?** The query also filters on the authenticated user ID. A missing or inaccessible order returns 404. The inventory route separately verifies administrator privileges against the database.

7. **Why pass an expected price?** The client may display a stale cached value. A mismatch tells the client to refresh and reconfirm the price. The server decides the actual unit price.

8. **Why store integer paise?** A value of 10,000 represents ₹100.00 exactly. Integer multiplication avoids binary rounding of decimal currency fractions. Totals still need range checks, especially for large carts.

### Redis and SQL

9. **What does Redis contribute?** The application uses an in-memory key store for short-lived product responses and provisional inventory admission. The product cache can lag current stock. The purchase path rechecks the durable data.

10. **What is atomic about a Lua script?** Redis executes the script without interleaving another client's commands on that server. Here it checks `stock - held`, records a reservation ID, increments `held` and adds a deadline. The SQL deduction happens separately. Long scripts delay other requests. A runtime error can leave earlier script writes in place, so validate before mutating.

11. **Why is a key timeout insufficient?** Expiry alone cannot repair a separate counter. [The Lua script](../src/reservations.ts) keeps a hash of active holds and a sorted set of deadlines. On access it removes expired holds and reduces the provisional held count. The stock snapshot carries a revision so a delayed older update cannot replace a newer one. Durable orders keep their SQL reservations until finalization or cancellation.

12. **Could PostgreSQL do this alone?** Yes. Set `ADMISSION=postgres` to skip provisional holds. Both paths use a conditional SQL update under a row lock. The Redis path still queries PostgreSQL for the idempotency key before admission. Redis can spare a sold-out product an order transaction, at the cost of extra round trips and recovery work. The product cache has its own `CACHE` setting.

13. **What does ACID mean here?** Atomicity groups SQL writes. Consistency requires constraints and application invariants to hold. Isolation controls visibility and conflicting writes. Durability protects acknowledged commits under the chosen storage and logging settings. The transaction covers PostgreSQL only.

14. **How does PostgreSQL support concurrent transactions?** Multiple row versions let readers see a snapshot. Under Read Committed, each statement gets a fresh snapshot. Conflicting writers can wait for a row lock. A plain read followed by an unconditional write is unsafe for a stock decision.

15. **What is the stock equation?** For one product, total received equals available plus held units plus consumed units. Count units by joining reservations to order quantities. Released reservations already contribute to available stock. Including them again would double-count.

16. **Why use a unique constraint as well as a lookup for retries?** The API serializes overlapping requests for the same user and key with a process-local map. Two replicas can still see no order during their first lookup. The database permits one row per user and key. A provisional hold on the last unit can briefly cause another replica to reject a retry. A matching retry after commit returns the stored order.

17. **Which indexes would you explain?** [The migration](../migrations/001_store.sql) indexes orders by user and descending ID for recent purchases. A partial index covers due unpublished events. Each index costs storage and maintenance on writes. Compare actual plans and buffer reads on representative data.

18. **How do you prevent impossible status changes?** The SQL trigger permits `PENDING → PROCESSING → CONFIRMED` or `FAILED` and permits cancellation from `PENDING`. A check constraint ties terminal states to a completion timestamp. Application code still has to coordinate related reservation and payment writes.

### Delivery, interruption and recovery

19. **Why is publishing after an ordinary commit risky?** The process can die between commit and send. Publishing before commit allows a consumer to observe a rolled-back order. An outbox persists the intent to send with the order.

20. **What does a RabbitMQ publisher confirmation establish?** It tells the publisher that the broker has taken responsibility for the message under the queue's configured guarantees. The adapter also checks mandatory returns for unroutable messages. Consumer completion is a separate event.

21. **When does the consumer acknowledge a delivery?** After processing succeeds, after safely recognizing a terminal order, or after confirming a retry or dead-letter replacement. A connection failure before acknowledgement can cause redelivery.

22. **Can the same mock payment run twice?** Yes. Concurrent deliveries may both observe `PROCESSING` and call the mock. The deterministic decision, locked status recheck and one payment row per order protect the stored result. A real gateway requires its own duplicate protection.

23. **How is a rejection different from a timeout?** A rejection is a known negative outcome and releases the hold. A timeout leaves an uncertain result that needs retry or investigation. Immediately releasing inventory could conflict with a completed payment.

24. **What happens if cancellation races worker pickup?** Cancellation is allowed only while pending. Once the worker claims the order, the payment path owns completion. If cancellation wins, the consumer sees a terminal state and skips the charge.

25. **Why can a queue appear empty while work remains?** The ready count leaves out unacknowledged deliveries. The outbox can also hold unpublished work. Inspect pending and processing rows, unpublished events and dead letters together.

26. **What failure tests are worth showing?** [The recovery suite](../tests/recovery/processing.test.ts) exercises a lost publication update, broker publication failure, payment rejection, retry exhaustion and worker termination during a delayed payment. [Separate local interruption checks](failure-recovery.md#interrupt-redis-and-postgresql) stop Redis and PostgreSQL in turn. A process or service restart provides limited evidence about host or disk failure.

27. **What is the purpose of reconciliation?** [The reconciliation command](../scripts/reconcile.ts) checks orders, stock, reservations and final payment records. It refreshes Redis, sweeps expired provisional holds and can requeue stale orders. A human investigates durable inventory and payment discrepancies. Re-run the audit after the backlog drains.

### Performance and evidence

28. **How do you define latency here?** Accepted API latency covers the client's request send, wait and response receive for a fresh 202. The database interval `completed_at - created_at` covers the workflow between two SQL timestamps recorded before their respective commits. It omits time before row creation, final commit time and the client's later status poll.

29. **What does p95 mean?** About 95% of observations are at or below that latency. State the population, scenario and trial. The mean of several p95s is a summary of trials and cannot substitute for a percentile calculated from pooled request samples.

30. **Why separate accepted throughput and HTTP throughput?** Reads, stock rejections, replayed requests and fresh acceptances all produce HTTP responses. Only a fresh accepted order increments the accepted count. Only a confirmed payment contributes a completed purchase.

31. **Are 1,000 attempts the same as 1,000 concurrent purchases?** No. [The service-level test](../tests/concurrency/flash.test.ts) submits ten waves of 100 calls directly to checkout. The k6 flash workload shares 1,000 HTTP iterations among 50 virtual users. The API updates a peak in-flight gauge on request arrival, including warm-up. A periodic sample of current requests alone can miss short peaks.

32. **How do closed and open workloads differ?** In a fixed-VU run the next iteration waits for the previous one to finish. An arrival-rate executor schedules new starts independently. When it runs out of VUs, starts can be dropped. Investigate both generator saturation and slow server responses.

33. **How do you measure event-loop behavior?** [The metrics code](../src/infra.ts) uses `performance.eventLoopUtilization` to estimate the share of time the loop spends active. `monitorEventLoopDelay` measures how late a scheduled sample runs. CPU work, garbage collection and OS scheduling all matter. Neither metric can be inferred from an HTTP percentile.

34. **What would make a cache comparison misleading?** Different product mixes, warm caches in only one run, different request rates or changed pool sizes. Compare successful product durations, hits, misses, database query counts per read and resource use under controlled conditions.

35. **How do you calculate a change honestly?** For a lower-is-better time, use `100 × (baseline − candidate) / baseline`. For throughput use `100 × (candidate − baseline) / baseline`. Require a positive baseline and equivalent workloads. Report the raw values and run-to-run spread, including regressions.

### System design follow-ups

36. **What happens when demand exceeds worker capacity?** Outstanding messages and held inventory grow. Bound concurrency, monitor the oldest unprocessed order and introduce admission backpressure before the system accepts work it cannot finish promptly.

37. **Why not increase pool size and prefetch indefinitely?** More connections compete for CPU and row locks. More unacknowledged work increases memory use and recovery time. Vary one setting, then compare wait time, tail latency, throughput and drain time.

38. **How would you add multi-product checkout?** Introduce order lines with immutable price snapshots. Sort product IDs before locking to reduce deadlocks. Update all stock rows in one transaction and compensate every provisional hold on failure. Revisit the idempotency comparison to cover the complete basket.

39. **What is the hardest scaling limit?** A very hot product still has one authoritative stock balance. Adding API replicas increases competing writers. Partitioned inventory allocations could reduce contention but would introduce rebalancing and fairness problems.

40. **What would you require before real payments?** Provider idempotency, a durable payment attempt history, verification of callback authenticity, reconciliation with the provider, refund handling, stronger operational access controls and tested backup recovery. A local mock cannot establish those properties.

41. **What does it cost to operate this design?** The demo uses local processes, containers and mock payments. PostgreSQL stores order and audit rows plus indexes. Redis needs memory for stock snapshots, pending holds and cached products. RabbitMQ needs disk space for persistent messages and dead letters. More workers consume connections and CPU. Before estimating deployment costs, measure retention, peak backlog, database writes, memory and recovery requirements. This project provides no cloud bill estimate.

42. **How would you check a benchmark claim?** Start with [the runner](../scripts/bench.mjs). Each trial creates a product with known inventory. Trials other than smoke use product 2 for warm-up. The runner compares the k6 acceptance count with durable orders, distinct user-key pairs, confirmations, payment rows, held reservations and remaining inventory. Inspect a trial's `.k6.json` and `.run.json` side by side. The drain timer starts after k6 exits and polls for unfinished orders on that product. It can miss work already completed before polling begins.

## Live demonstration

Use a dedicated local stack, PowerShell 7, Node.js 24 or newer and Docker Compose. Run the following once from a fresh clone. If the private `.env` already exists, skip `npm.cmd run init:local`. Use the defaults `PROCESSING=async`, `FAILURE_RATE=0` and `TRANSIENT_RATE=0`. Keep the Compose app profile off so no other consumer claims this order.

```powershell
npm.cmd ci
npm.cmd run init:local
docker compose up -d --wait db redis rabbit
npm.cmd run migrate
npm.cmd run seed
```

Launch `npm.cmd run api` and `npm.cmd run publisher` in separate terminals at the repository root. Leave the worker stopped. In a third terminal, create a synthetic customer and submit a purchase twice. The password and bearer token stay in local variables.

```powershell
$origin = 'http://127.0.0.1:3100'
if ((Invoke-RestMethod "$origin/health").service -ne 'swiftcart') { throw 'Unexpected API' }
if (!(Invoke-RestMethod "$origin/ready").ready) { throw 'API unavailable' }
$base = "$origin/api/v1"
$credentials = @{
    email = "demo-$([guid]::NewGuid())@example.test"
    password = [guid]::NewGuid().ToString()
} | ConvertTo-Json
$null = Invoke-RestMethod "$base/auth/register" -Method Post -ContentType application/json -Body $credentials
$session = Invoke-RestMethod "$base/auth/login" -Method Post -ContentType application/json -Body $credentials
$headers = @{
    Authorization = "Bearer $($session.token)"
    'Idempotency-Key' = [guid]::NewGuid().ToString()
}
$product = Invoke-RestMethod "$base/products/2"
$body = @{
    productId = $product.id
    quantity = 1
    expectedPrice = $product.price
} | ConvertTo-Json
$order = Invoke-RestMethod "$base/checkout" -Method Post -Headers $headers -ContentType application/json -Body $body
$order
Invoke-RestMethod "$base/checkout" -Method Post -Headers $headers -ContentType application/json -Body $body
Invoke-RestMethod "$base/orders/$($order.id)" -Headers $headers
```

Show that both checkout responses have the same order ID and the second is marked as replayed. Start `npm.cmd run worker` in a fourth terminal. Return to the third terminal and check the outcome.

```powershell
Start-Sleep -Seconds 6
Invoke-RestMethod "$base/orders/$($order.id)" -Headers $headers
$after = Invoke-RestMethod "$base/products/2"
[pscustomobject]@{ Before = $product.available; After = $after.available }
```

With a single shopper, expect `CONFIRMED`, a populated `completedAt` and one fewer unit. If still pending, check [the outbox and queue](failure-recovery.md#operator-checks). Never display the session token or generated password. Stop the three Node processes with Ctrl+C when done. Use `docker compose stop db redis rabbit` to stop this dedicated stack while preserving its volumes.

## Practice exercises

- Draw the failure window after Redis admission and before SQL commit. Follow the actual cleanup and recovery code. Then draw the window after SQL commit and before the customer receives the response.
- Repeat the demo with the same key and a different quantity. Predict the HTTP response, then check that the original order is unchanged.
- On the isolated test stack, stop standalone publishers and consumers, run `npm run test:recovery` and identify the assertion that would fail if the worker acknowledged too early.
- Compare a short checkout run with a flash run in [the report](performance-report.md). Explain why their overall HTTP latency can tell a different story from accepted-only latency.
- In a disposable development database, run `EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM orders WHERE user_id=2 ORDER BY id DESC LIMIT 20;`. Explain the index choice, the number of rows visited and how a tiny dataset affects the plan.
