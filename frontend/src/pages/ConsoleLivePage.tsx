import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Pause, Play, RefreshCw } from "lucide-react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  fetchSystemHealth,
  promInstantQuery,
  promRangeQuery,
  type PromInstantSample,
  type PromRangeSeries,
} from "../lib/observabilityClient";
import { formatTimeShort, formatTimestamp } from "../lib/format";
import { ServiceStateBadge } from "../components/StatusBadges";

function singleNumber(samples: PromInstantSample[] | undefined): {
  present: boolean;
  value: number | null;
  isNaNValue: boolean;
} {
  if (!samples || samples.length === 0) {
    return { present: false, value: null, isNaNValue: false };
  }
  const raw = samples[0].value[1];
  if (raw === "NaN") {
    return { present: true, value: null, isNaNValue: true };
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    return { present: true, value: null, isNaNValue: true };
  }
  return { present: true, value: num, isNaNValue: false };
}

function mergeRangeSeries(
  seriesList: { name: string; series: PromRangeSeries[] | undefined }[],
): Array<Record<string, number | string | null>> {
  const byTs = new Map<number, Record<string, number | string | null>>();
  for (const item of seriesList) {
    if (!item.series) continue;
    for (const s of item.series) {
      const label = s.metric.result ?? s.metric.status;
      const key = label ? `${item.name}:${label}` : item.name;
      for (const [ts, val] of s.values) {
        const ms = ts * 1000;
        const row = byTs.get(ms) ?? {
          ts: ms,
          time: formatTimeShort(new Date(ms).toISOString()),
        };
        const num = Number(val);
        row[key] = Number.isFinite(num) ? Math.round(num * 1000) / 1000 : null;
        byTs.set(ms, row);
      }
    }
  }
  // Insert an explicit break when every series is missing for a step.
  const times = [...byTs.keys()].sort((a, b) => a - b);
  for (let i = 1; i < times.length; i++) {
    for (let ts = times[i - 1] + 15000; ts < times[i]; ts += 15000) {
      byTs.set(ts, { ts, time: formatTimeShort(new Date(ts).toISOString()) });
    }
  }
  return Array.from(byTs.values()).sort(
    (a, b) => Number(a.ts) - Number(b.ts),
  );
}

const GRAFANA_DASHBOARD_URL =
  "http://127.0.0.1:53000/d/swiftcart-orders/swift-cart-order-flow";

export function ConsoleLivePage() {
  const [autoPoll, setAutoPoll] = useState(true);
  const pollInterval = autoPoll ? 5000 : false;

  const healthQuery = useQuery({
    queryKey: ["console-health"],
    queryFn: fetchSystemHealth,
    refetchInterval: pollInterval,
  });

  const promAvailable = healthQuery.data?.prometheus.state === "healthy";

  const metricsQuery = useQuery({
    queryKey: ["console-prom-metrics"],
    enabled: promAvailable,
    refetchInterval: pollInterval,
    queryFn: async () => {
      const [
        healthyScrapes,
        acceptedTotal,
        duplicateTotal,
        rejectedTotal,
        confirmedTotal,
        failedTotal,
        queueReady,
        pgWaiting,
        inflight,
        peakInflight,
        apiElu,
        apiLoopDelay,
        checkoutFailures,
        batches,
        deliveries,
        cacheReads,
        pgTimeouts,
        rateCheckouts,
        rateFinalized,
        p95HttpCheckout,
        p95Processing,
        rangeQueueReady,
        rangePgWaiters,
      ] = await Promise.all([
        promInstantQuery('sum(up{job=~"api|publisher|worker"})'),
        promInstantQuery('sum(swiftcart_checkouts_total{job="api",result="accepted"})'),
        promInstantQuery('sum(swiftcart_checkouts_total{job="api",result="duplicate"})'),
        promInstantQuery('sum(swiftcart_checkouts_total{job="api",result="stock_rejected"})'),
        promInstantQuery('sum(swiftcart_finalized_total{status="CONFIRMED"})'),
        promInstantQuery('sum(swiftcart_finalized_total{status="FAILED"})'),
        promInstantQuery('swiftcart_queue_ready{job="worker"}'),
        promInstantQuery("sum(swiftcart_pg_waiting)"),
        promInstantQuery('swiftcart_inflight{job="api"}'),
        promInstantQuery('swiftcart_peak_inflight{job="api"}'),
        promInstantQuery('swiftcart_event_loop_utilization{job="api"}'),
        promInstantQuery('swiftcart_loop_delay_p99_seconds{job="api"}'),
        promInstantQuery('sum by (reason) (swiftcart_checkout_failures_total{job="api"})'),
        promInstantQuery('sum by (result) (swiftcart_checkout_batches_total{job="api"})'),
        promInstantQuery("sum by (result) (swiftcart_deliveries_total)"),
        promInstantQuery('sum by (result) (swiftcart_cache_total{job="api"})'),
        promInstantQuery("sum by (job) (swiftcart_pg_timeouts_total)"),
        promRangeQuery('sum by (result) (rate(swiftcart_checkouts_total{job="api"}[1m]))', 900, 15),
        promRangeQuery('sum by (status) (rate(swiftcart_finalized_total[1m]))', 900, 15),
        promRangeQuery(
          '1000 * histogram_quantile(0.95, sum by (le) (rate(swiftcart_http_seconds_bucket{job="api",route="/checkout"}[1m])))',
          900,
          15,
        ),
        promRangeQuery(
          "1000 * histogram_quantile(0.95, sum by (le) (rate(swiftcart_processing_seconds_bucket[1m])))",
          900,
          15,
        ),
        promRangeQuery('swiftcart_queue_ready{job="worker"}', 900, 15),
        promRangeQuery("sum(swiftcart_pg_waiting)", 900, 15),
      ]);

      return {
        sampledAt: new Date().toISOString(),
        healthyScrapes: singleNumber(healthyScrapes),
        acceptedTotal: singleNumber(acceptedTotal),
        duplicateTotal: singleNumber(duplicateTotal),
        rejectedTotal: singleNumber(rejectedTotal),
        confirmedTotal: singleNumber(confirmedTotal),
        failedTotal: singleNumber(failedTotal),
        queueReady: singleNumber(queueReady),
        pgWaiting: singleNumber(pgWaiting),
        inflight: singleNumber(inflight),
        peakInflight: singleNumber(peakInflight),
        apiElu: singleNumber(apiElu),
        apiLoopDelay: singleNumber(apiLoopDelay),
        checkoutFailures,
        batches,
        deliveries,
        cacheReads,
        pgTimeouts,
        rateCheckouts,
        rateFinalized,
        p95HttpCheckout,
        p95Processing,
        rangeQueueReady,
        rangePgWaiters,
      };
    },
  });

  const health = healthQuery.data;
  const m = promAvailable && !metricsQuery.isError ? metricsQuery.data : undefined;

  const throughputData = m
    ? mergeRangeSeries([
        { name: "checkout", series: m.rateCheckouts },
        { name: "finalized", series: m.rateFinalized },
      ])
    : [];

  const latencyData = m
    ? mergeRangeSeries([
        { name: "http_p95_ms", series: m.p95HttpCheckout },
        { name: "processing_p95_ms", series: m.p95Processing },
      ])
    : [];

  const queueData = m
    ? mergeRangeSeries([
        { name: "queue_ready", series: m.rangeQueueReady },
        { name: "pg_waiting", series: m.rangePgWaiters },
      ])
    : [];

  const hasLatencySamples = latencyData.some(
    (row) =>
      typeof row.http_p95_ms === "number" ||
      typeof row.processing_p95_ms === "number",
  );

  const throughputKeys = Array.from(
    new Set(
      throughputData.flatMap((row) =>
        Object.keys(row).filter((k) => k !== "ts" && k !== "time"),
      ),
    ),
  );

  return (
    <div className="stack">
      <div
        className="row"
        style={{ justifyContent: "space-between", alignItems: "flex-start" }}
      >
        <div className="page-header" style={{ marginBottom: 0 }}>
          <h1 className="page-title">
            Engineering Console · Live Service Health &amp; Metrics
          </h1>
          <p className="page-subtitle">
            Reads <span className="mono">/health</span>,{" "}
            <span className="mono">/ready</span>, safe fixed-target port probes,
            and Prometheus <span className="mono">/api/v1/*</span> (5s scrape
            interval). No high-frequency direct scraping of{" "}
            <span className="mono">/metrics</span>.
          </p>
        </div>

        <div className="row">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setAutoPoll((v) => !v)}
          >
            {autoPoll ? <Pause size={13} /> : <Play size={13} />}{" "}
            {autoPoll ? "Pause 5s Refresh" : "Resume 5s Refresh"}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              void healthQuery.refetch();
              if (promAvailable) void metricsQuery.refetch();
            }}
          >
            <RefreshCw size={13} /> Refresh Now
          </button>
          <a
            href={GRAFANA_DASHBOARD_URL}
            target="_blank"
            rel="noreferrer"
            className="btn btn-primary btn-sm"
          >
            Open Grafana Dashboard <ExternalLink size={13} />
          </a>
        </div>
      </div>

      <section className="panel stack">
        <div className="panel-header">
          <h2 className="panel-title">Service &amp; Dependency Probes</h2>
          <span className="mono muted" style={{ fontSize: 12 }}>
            Checked: {health ? formatTimestamp(health.checkedAt) : "checking..."}
          </span>
        </div>

        {health ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Component</th>
                  <th>Endpoint</th>
                  <th>State</th>
                  <th>Observed Detail</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td style={{ fontWeight: 600 }}>API HTTP Liveness</td>
                  <td className="mono">127.0.0.1:3100/health</td>
                  <td>
                    <ServiceStateBadge state={health.apiHttp.state} />
                  </td>
                  <td>{health.apiHttp.detail}</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 600 }}>
                    PostgreSQL &amp; Redis Admission
                  </td>
                  <td className="mono">127.0.0.1:3100/ready</td>
                  <td>
                    <ServiceStateBadge state={health.apiReady.state} />
                  </td>
                  <td>{health.apiReady.detail}</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 600 }}>Worker Metrics Endpoint</td>
                  <td className="mono">127.0.0.1:3101</td>
                  <td>
                    <ServiceStateBadge state={health.workerProcess.state} />
                  </td>
                  <td>{health.workerProcess.detail}</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 600 }}>Publisher Metrics Endpoint</td>
                  <td className="mono">127.0.0.1:3102</td>
                  <td>
                    <ServiceStateBadge state={health.publisherProcess.state} />
                  </td>
                  <td>{health.publisherProcess.detail}</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 600 }}>RabbitMQ Management HTTP</td>
                  <td className="mono">127.0.0.1:55673</td>
                  <td>
                    <ServiceStateBadge
                      state={
                        m?.queueReady.isNaNValue
                          ? "unavailable"
                          : health.rabbitMgmt.state
                      }
                    />
                  </td>
                  <td>
                    {health.rabbitMgmt.detail}
                    {m?.queueReady.isNaNValue
                      ? " · Worker reported swiftcart_queue_ready=NaN (AMQP unreachable)"
                      : ""}
                  </td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 600 }}>Prometheus TSDB</td>
                  <td className="mono">127.0.0.1:59090</td>
                  <td>
                    <ServiceStateBadge state={health.prometheus.state} />
                  </td>
                  <td>{health.prometheus.detail}</td>
                </tr>
                <tr>
                  <td style={{ fontWeight: 600 }}>Grafana</td>
                  <td className="mono">127.0.0.1:53000</td>
                  <td>
                    <ServiceStateBadge state={health.grafana.state} />
                  </td>
                  <td>
                    {health.grafana.detail} (sign in separately with local{" "}
                    <span className="mono">.env</span> credentials)
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <div className="muted">Running service probes...</div>
        )}
      </section>

      {!promAvailable ? (
        <div className="notice notice-warn">
          <strong>Metrics unavailable:</strong> Prometheus is not reachable on{" "}
          <span className="mono">127.0.0.1:59090</span>. Start the monitoring
          override (
          <span className="mono">
            docker compose -f docker-compose.yml -f docker-compose.monitoring.yml
            --profile app up -d --wait
          </span>
          ) to inspect live time-series counters and scrape targets. No synthetic
          fallback samples are shown.
        </div>
      ) : (
        <>
          {metricsQuery.isError && (
            <div className="notice notice-warn" role="alert">
              Metrics unavailable: a Prometheus query failed. Last samples hidden.
            </div>
          )}
          <div className="notice">
            <strong>Observation window:</strong> Instant counters reflect events
            since each process last started (reset on container restart); range
            charts show 15 minutes at 15s steps. Gauges are snapshots. Rates and histogram estimates use 1-minute{" "}
            <span className="mono">rate(...[1m])</span>. Sampled at{" "}
            <span className="mono">
              {m ? formatTimestamp(m.sampledAt) : metricsQuery.isError ? "unavailable" : "loading..."}
            </span>
            . Missing series before the first event are displayed as{" "}
            <span className="mono">No data</span>.
          </div>

          <div className="grid grid-4">
            <div className="stat-card">
              <div className="stat-label">Healthy Scrapes / 3</div>
              <div className="stat-value">
                {m?.healthyScrapes.present
                  ? `${m.healthyScrapes.value ?? "—"} / 3`
                  : "No data"}
              </div>
              <div className="stat-meta">API, Publisher, Worker up</div>
            </div>

            <div className="stat-card">
              <div className="stat-label">Accepted Orders (Process)</div>
              <div className="stat-value">
                {m?.acceptedTotal.present
                  ? (m.acceptedTotal.value?.toLocaleString("en-US") ?? "—")
                  : "No data"}
              </div>
              <div className="stat-meta mono">
                Replays:{" "}
                {m?.duplicateTotal.present ? m.duplicateTotal.value : "No data"}{" "}
                · Stock 409:{" "}
                {m?.rejectedTotal.present ? m.rejectedTotal.value : "No data"}
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-label">Confirmed Payments (Process)</div>
              <div className="stat-value">
                {m?.confirmedTotal.present
                  ? (m.confirmedTotal.value?.toLocaleString("en-US") ?? "—")
                  : "No data"}
              </div>
              <div className="stat-meta mono">
                Failed:{" "}
                {m?.failedTotal.present ? m.failedTotal.value : "No data"}
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-label">Ready Queue &amp; DB Waiters</div>
              <div className="stat-value">
                {m?.queueReady.isNaNValue
                  ? "NaN (AMQP down)"
                  : m?.queueReady.present
                    ? m.queueReady.value
                    : "No data"}
              </div>
              <div className="stat-meta mono">
                PG pool waiters:{" "}
                {m?.pgWaiting.present ? m.pgWaiting.value : "No data"} ·
                In-flight: {m?.inflight.present ? m.inflight.value : "No data"}{" "}
                (peak {m?.peakInflight.present ? m.peakInflight.value : "—"})
              </div>
            </div>
          </div>

          <div className="grid grid-2">
            <section className="panel stack">
              <h3 className="panel-title">
                Checkout Decisions &amp; Finalized Payments / sec (1m rate)
              </h3>
              {throughputData.length === 0 ? (
                <div className="notice">
                  No checkout or finalization rate samples in the last 15
                  minutes.
                </div>
              ) : (
                <div style={{ width: "100%", height: 240 }}>
                  <ResponsiveContainer>
                    <LineChart data={throughputData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#DCDDD5" />
                      <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      {throughputKeys.map((k, idx) => (
                        <Line
                          key={k}
                          type="monotone"
                          dataKey={k}
                          dot={false}
                          connectNulls={false}
                          stroke={
                            ["#24382E", "#BE5935", "#496650", "#854D14"][
                              idx % 4
                            ]
                          }
                          strokeWidth={2}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>

            <section className="panel stack">
              <div>
                <h3 className="panel-title">
                  Prometheus Histogram Latency · p95 (ms)
                </h3>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  Estimated from Prometheus buckets over 1m windows; HTTP
                  includes rejections/replays and is not equivalent to k6{" "}
                  <span className="mono">accepted_ms</span>.
                </div>
              </div>
              {!hasLatencySamples ? (
                <div className="notice">
                  No latency histogram samples in the last 15 minutes (or only
                  NaN buckets while idle).
                </div>
              ) : (
                <div style={{ width: "100%", height: 220 }}>
                  <ResponsiveContainer>
                    <LineChart data={latencyData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#DCDDD5" />
                      <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} unit=" ms" />
                      <Tooltip />
                      <Legend />
                      <Line
                        type="monotone"
                        dataKey="http_p95_ms"
                        name="Checkout HTTP p95 (ms)"
                        dot={false}
                        connectNulls={false}
                        stroke="#24382E"
                        strokeWidth={2}
                      />
                      <Line
                        type="monotone"
                        dataKey="processing_p95_ms"
                        name="Order Processing p95 (ms)"
                        dot={false}
                        connectNulls={false}
                        stroke="#BE5935"
                        strokeWidth={2}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>
          </div>

          <div className="grid grid-2">
            <section className="panel stack">
              <h3 className="panel-title">
                Sampled Queue Ready Depth &amp; PG Pool Waiters
              </h3>
              {queueData.length === 0 ? (
                <div className="notice">
                  No queue or pool waiter series in the last 15 minutes.
                </div>
              ) : (
                <div style={{ width: "100%", height: 220 }}>
                  <ResponsiveContainer>
                    <LineChart data={queueData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#DCDDD5" />
                      <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      <Line
                        type="monotone"
                        dataKey="queue_ready"
                        name="RabbitMQ ready"
                        dot={false}
                        stroke="#BE5935"
                        strokeWidth={2}
                      />
                      <Line
                        type="monotone"
                        dataKey="pg_waiting"
                        name="PG pool waiters"
                        dot={false}
                        stroke="#24382E"
                        strokeWidth={2}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </section>

            <section className="panel stack">
              <h3 className="panel-title">
                Runtime Breakdown (Event Loop, Batches, Errors, Cache, Deliveries)
              </h3>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Metric Family</th>
                      <th>Series / Label</th>
                      <th className="num">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="mono">swiftcart_event_loop_utilization</td>
                      <td>api</td>
                      <td className="num mono">
                        {m?.apiElu.present ? m.apiElu.value?.toFixed(3) ?? "—" : "No data"}
                      </td>
                    </tr>
                    <tr>
                      <td className="mono">swiftcart_loop_delay_p99_seconds</td>
                      <td>api (ms)</td>
                      <td className="num mono">
                        {m?.apiLoopDelay.present && m.apiLoopDelay.value !== null
                          ? `${Math.round(m.apiLoopDelay.value * 1000 * 100) / 100} ms`
                          : "No data"}
                      </td>
                    </tr>
                    {(m?.checkoutFailures ?? []).map((s, i) => (
                      <tr key={`fail-${i}`}>
                        <td className="mono">swiftcart_checkout_failures_total</td>
                        <td className="mono">{s.metric.reason}</td>
                        <td className="num mono">{s.value[1]}</td>
                      </tr>
                    ))}
                    {(m?.batches ?? []).map((s, i) => (
                      <tr key={`batch-${i}`}>
                        <td className="mono">swiftcart_checkout_batches_total</td>
                        <td className="mono">{s.metric.result}</td>
                        <td className="num mono">{s.value[1]}</td>
                      </tr>
                    ))}
                    {(m?.deliveries ?? []).map((s, i) => (
                      <tr key={`deliv-${i}`}>
                        <td className="mono">swiftcart_deliveries_total</td>
                        <td className="mono">{s.metric.result}</td>
                        <td className="num mono">{s.value[1]}</td>
                      </tr>
                    ))}
                    {(m?.cacheReads ?? []).map((s, i) => (
                      <tr key={`cache-${i}`}>
                        <td className="mono">swiftcart_cache_total</td>
                        <td className="mono">{s.metric.result}</td>
                        <td className="num mono">{s.value[1]}</td>
                      </tr>
                    ))}
                    {(m?.pgTimeouts ?? []).map((s, i) => (
                      <tr key={`pgt-${i}`}>
                        <td className="mono">swiftcart_pg_timeouts_total</td>
                        <td className="mono">{s.metric.job}</td>
                        <td className="num mono">{s.value[1]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <section className="panel stack">
            <h3 className="panel-title">Prometheus Active Targets</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Job</th>
                    <th>Scrape URL</th>
                    <th>Health</th>
                    <th>Last Scrape</th>
                    <th className="num">Duration</th>
                    <th>Last Error</th>
                  </tr>
                </thead>
                <tbody>
                  {(health?.prometheus.targets ?? []).map((t) => (
                    <tr key={t.scrapeUrl}>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        {t.labels.job}
                      </td>
                      <td className="mono">{t.scrapeUrl}</td>
                      <td>
                        <ServiceStateBadge
                          state={t.health === "up" ? "healthy" : "unavailable"}
                          label={t.health.toUpperCase()}
                        />
                      </td>
                      <td className="mono">{formatTimestamp(t.lastScrape)}</td>
                      <td className="num mono">
                        {Math.round(t.lastScrapeDuration * 10000) / 10} ms
                      </td>
                      <td className="mono muted">{t.lastError || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
