# Local monitoring

Use the Compose application profile with its default internal ports. Finish [database setup](../README.md) first and stop any host processes listening on the application ports. The monitoring override starts the application dependencies too.

```sh
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml --profile app up -d --build --wait
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml --profile app exec prometheus promtool check config /etc/prometheus/prometheus.yml
```

Open [Prometheus targets](http://127.0.0.1:59090/targets) and check the `api`, `publisher` and `worker` jobs. All three processes serve `/metrics`. Prometheus scrapes every five seconds. The local [storage policy](https://prometheus.io/docs/prometheus/latest/configuration/configuration/#tsdb) sets one day and 256 MB for retained blocks. The write-ahead log and current data can take additional space.

Open [Swift Cart order flow](http://127.0.0.1:53000/d/swiftcart-orders/swift-cart-order-flow) and sign in with username `admin` and the locally generated `GRAFANA_PASSWORD` from the private `.env`. Do not paste it into a report or screenshot. [Grafana provisioning](https://grafana.com/docs/grafana/latest/administration/provisioning/) loads the checked-in data source and [dashboard](dashboards/swiftcart.json) on startup. The Prometheus endpoint is unauthenticated. Both host ports bind only to loopback.

Send a few checkouts from Postman over at least two scrape intervals. The counters show events since each process started. Rates and histogram estimates need two samples of each series in the preceding minute. Compare accepted and confirmed counts only if their processes have the same observation window.

For comparable benchmarks use a single sampler. Scraping the application resets the event-loop histogram and starts a new utilization interval. Stop these additional services before running a separate benchmark collector.

```sh
docker compose -f docker-compose.yml -f docker-compose.monitoring.yml --profile app stop grafana prometheus
```

## Reading the metrics

| Signal | Interpretation |
| --- | --- |
| `swiftcart_checkouts_total` | The API counts new accepted orders, replayed orders and stock rejections separately. |
| `swiftcart_finalized_total` | The process completing payment counts confirmed and failed outcomes. An HTTP 202 can precede either. |
| `swiftcart_queue_ready` | The worker samples RabbitMQ ready messages once a second. In-flight deliveries and unpublished outbox rows are excluded. |
| `swiftcart_deliveries_total` | Filter by result for retries, dead letters and deliveries skipped because an order was already terminal. |
| `swiftcart_http_seconds_bucket` | Histogram quantiles approximate HTTP latency across all responses for a route. Use the k6 acceptance trend for accepted-checkout percentiles. |
| `swiftcart_processing_seconds_bucket` | Time inside the attempt that committed the result, including payment and SQL. This excludes queue waiting, earlier attempts and cache repair after commit. |
| `swiftcart_pg_waiting` | Clients waiting for a database connection in the process pool at the instant of a scrape. Sampling can miss brief spikes. |

For stalled orders, compare these signals with the [durable recovery checks](../docs/failure-recovery.md). Restarting a process resets its counters. A missing series before the first event is normal.
