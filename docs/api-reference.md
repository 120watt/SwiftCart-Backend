# Swift Cart HTTP API

The local API listens at `http://127.0.0.1:3100`. See the [OpenAPI contract](openapi.yaml) for machine-readable request schemas, examples and response codes. Keep this demo on loopback. The probes and metrics are public, and HTTP here has no TLS.

## Run the Postman demo

1. Start a migrated and seeded stack, the API, the publisher and the worker as described in the [README](../README.md).
2. Import the [collection](../postman/SwiftCart.postman_collection.json) and [environment](../postman/SwiftCart.local.postman_environment.json) into Postman. Select **Swift Cart local** and use a local agent that can reach loopback.
3. Run the collection once in order. Registration generates a new synthetic email, password and checkout key. Login captures the bearer token. The product request captures the current unit price for product 2.
4. Check the cart subtotal, the expected admin denial, the order ID returned by both checkout requests and the expected conflict when reusing that key with a different quantity. Repeating **Read order status** shows the final payment outcome.
5. The last request attempts cancellation. Once processing begins, the expected response is `409 ORDER_NOT_PENDING`. To demonstrate a successful cancellation, leave the worker stopped during a fresh run and start it afterward.

Each full run creates one account and one order. Keep the populated environment local and clear the generated password and token after use. The collection uses synthetic accounts and never needs a real payment method.

### Repeat the collection from a terminal

The [sanitized Newman run](../benchmarks/results/postman.json) used a separate API bound to port 3110 with the worker stopped to exercise cancellation. To repeat that case, start the seeded infrastructure, run the commands below from the repository root and leave the worker stopped. Use two terminals. Newman is an optional test tool.

In the first terminal, launch the compiled API on the alternate port.

```sh
npm run build
node -e "process.env.API_PORT='3110'; import('./dist/src/server.js')"
```

In the second terminal, execute the requests. The environment file stays unchanged.

```sh
npx --yes newman@6.2.3 run postman/SwiftCart.postman_collection.json -e postman/SwiftCart.local.postman_environment.json --env-var baseUrl=http://127.0.0.1:3110 --ignore-redirects
```

Stop the temporary API with Ctrl+C. With a worker running the cancellation can instead return 409, which triggers an additional assertion on its error code.

## Endpoint map

All paths in the table start with `/api/v1`. Use `Content-Type: application/json` for bodies. Authenticated requests require `Authorization: Bearer <token>`. Unknown JSON fields fail validation on schema-checked bodies. The body limit is 16 KiB.

| Method and route | Access | Input and effect |
| --- | --- | --- |
| `POST /auth/register` | Public | Send `email` and `password`. Creates a customer and returns 201. |
| `POST /auth/login` | Public | Same credentials. Returns `token`, `id` and `role`. |
| `GET /products` | Public | Optional `page`, `limit`, exact `category` and case-insensitive name substring `q`. |
| `GET /products/:id` | Public | Returns `id`, `name`, `category`, `price` and `available`. A cached snapshot expires after five seconds. |
| `POST /admin/products/:id/restock` | Admin | Add `quantity` from 1 to 1,000,000. Returns 204. Each call adds units, so verify stock before a retry. |
| `GET /cart` | Signed in | Current prices, quantities, line subtotals and total. Cart lines reserve no stock. |
| `POST /cart/items` | Signed in | Add `quantity` to the line for `productId`. Repeating this request increments the quantity again. |
| `PATCH /cart/items/:id` | Signed in | Set `quantity` on an existing line by product ID. |
| `DELETE /cart/items/:id` | Signed in | Remove a line by product ID. Returns 204. |
| `POST /checkout` | Signed in | Send `productId`, `quantity`, `expectedPrice` and the idempotency header. Returns 202. |
| `GET /orders` | Signed in | Own orders by descending ID. Supports `page` and `limit`. |
| `GET /orders/:id` | Signed in | Own order, including the recorded unit price and current status. |
| `POST /orders/:id/cancel` | Signed in | Cancel an owned pending order and release its stock. Returns 204. |

Both lists return `{items, page, limit}`. Pages start at 1 and run through 10,000. The default limit is 20 and the maximum is 100. Cart quantities and checkout quantities are integers from 1 to 100. All prices and totals are in paise. For example, 10,000 paise is ₹100.

Registration trims and lowercases email. The password minimum is eight characters and the maximum is 72 UTF-8 bytes to avoid bcrypt truncation. Tokens expire after one hour. The local seed creates administrator `user1@example.test` and customers starting at `user2@example.test`. Seeded accounts use the generated `SEED_PASSWORD` in your private `.env`. Inventory administration rechecks the role in PostgreSQL.

## Checkout and retries

Buy one product directly at the displayed unit price. This leaves the cart unchanged.

```http
POST /api/v1/checkout HTTP/1.1
Host: 127.0.0.1:3100
Content-Type: application/json
Authorization: Bearer <token>
Idempotency-Key: demo-buy-01

{"productId":2,"quantity":1,"expectedPrice":10000}
```

An example acknowledgement for a newly accepted asynchronous order follows.

```json
{"id":42,"status":"PENDING","replayed":false}
```

Poll `GET /api/v1/orders/42` using the returned ID. The worker moves a pending order to `PROCESSING`, then `CONFIRMED` or `FAILED`. Cancellation can move a pending order directly to `CANCELLED`. A 202 response acknowledges a durable order. It does not guarantee payment success.

Generate a fresh key for each purchase. Use 1 to 128 visible ASCII characters without spaces. A committed purchase binds the key to one account, product ID, quantity and unit price. A repeat returns the existing ID, its current state and `replayed: true`. A different payload under that key returns `409 IDEMPOTENCY_CONFLICT`. A rejected request that created no order leaves the key unbound.

After a timeout or 503, retry with the **same account, key and body** using bounded backoff. A lost response can hide a successful commit. An inventory hold may also transiently make the product appear sold out. Check the order list before initiating a second purchase.

## Diagnostics

- `GET /health` checks HTTP liveness. `GET /ready` checks PostgreSQL and, in Redis admission mode, Redis. The API can accept orders while RabbitMQ is offline because committed outbox rows remain available for publication.
- `GET /metrics` returns Prometheus text. Use the `X-Request-Id` response header to correlate a request with debug logs. Checkout stores the original request ID with the order.
- API requests have an in-memory limit per IP per process from `RATE_LIMIT` per minute. Authentication routes also cap traffic at 30 requests per minute. Respect `Retry-After` on 429.
- Errors use a short code such as `{"error":"OUT_OF_STOCK"}`. A 400 signals invalid input, 401 missing or invalid authentication, 403 insufficient privileges and 404 a missing or inaccessible resource. A 409 indicates a business conflict. For `PRICE_CHANGED`, refresh product details and verify the price before buying. A 413 or 415 means the body was too large or used an unsupported encoding. A 503 signals a failed dependency or unexpected server error.
