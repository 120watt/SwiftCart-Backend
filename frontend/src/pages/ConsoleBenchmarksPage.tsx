import { useMemo, useState } from "react";
import { ExternalLink, Terminal } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import manifest from "../data/benchmarks.generated.json";

const REPO_URL = manifest.sourceRepository;
const COMMIT = manifest.verifiedMergeCommit;

function ghFile(relPath: string) {
  return `${REPO_URL}/blob/${COMMIT}/${relPath}`;
}

export function ConsoleBenchmarksPage() {
  const [vuFilter, setVuFilter] = useState<string>("all");
  const [durationFilter, setDurationFilter] = useState<string>("all");
  const [batchFilter, setBatchFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [runtimeFilter, setRuntimeFilter] = useState<string>("all");

  const trials = manifest.stressTrials;

  const vuOptions = useMemo(
    () => Array.from(new Set(trials.map((t) => t.vus))).sort((a, b) => a - b),
    [trials],
  );
  const durationOptions = useMemo(
    () =>
      Array.from(new Set(trials.map((t) => t.duration))).sort(
        (a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10),
      ),
    [trials],
  );
  const batchOptions = useMemo(
    () =>
      Array.from(new Set(trials.map((t) => t.batchSize))).sort((a, b) => a - b),
    [trials],
  );

  const filtered = useMemo(
    () =>
      trials.filter((t) => {
        if (vuFilter !== "all" && t.vus !== Number(vuFilter)) return false;
        if (durationFilter !== "all" && t.duration !== durationFilter)
          return false;
        if (batchFilter !== "all" && t.batchSize !== Number(batchFilter))
          return false;
        if (statusFilter === "pass" && !t.ok) return false;
        if (statusFilter === "fail" && t.ok) return false;
        if (runtimeFilter !== "all" && t.runtime !== runtimeFilter)
          return false;
        return true;
      }),
    [
      trials,
      vuFilter,
      durationFilter,
      batchFilter,
      statusFilter,
      runtimeFilter,
    ],
  );

  const chartRows = useMemo(
    () =>
      filtered.map((t) => ({
        name: `${t.vus}VU/${t.duration}/b${t.batchSize} (${t.trialId.slice(-4)})`,
        acceptedPerSec: t.acceptedPerSec ?? 0,
        confirmedPerSec: t.confirmedPerSecInclDrain ?? 0,
        acceptedP95Ms: t.acceptedP95Ms ?? 0,
        sqlP95Ms: t.sqlP95Ms ?? 0,
        errorRatePct: t.errorRatePct ?? 0,
      })),
    [filtered],
  );

  const auditAfter = manifest.audits.afterValidation;

  return (
    <div className="stack">
      <div className="page-header">
        <h1 className="page-title">
          Engineering Console · Historical Benchmark &amp; Audit Explorer
        </h1>
        <p className="page-subtitle">
          Sanitized manifest generated directly from{" "}
          <span className="mono">benchmarks/results/</span> at merge commit{" "}
          <span className="mono">{COMMIT.slice(0, 7)}</span>. Strictly distinct
          from live runtime counters.
        </p>
      </div>

      <div className="notice notice-warn">
        <strong>Experimental scope &amp; honesty notice:</strong>{" "}
        {manifest.environment.topology} High-concurrency runs reflect single-laptop
        synthetic workloads ({manifest.environment.cpu},{" "}
        {manifest.environment.ram}). The final 10,000-VU trial reached{" "}
        <strong>0% unexpected errors</strong> at a substantial tail-latency cost
        (33.47 s accepted p99, 12.28 s drain) and is not a production-grade
        low-latency guarantee.
      </div>

      <div className="grid grid-4">
        <div className="stat-card">
          <div className="stat-label">Matched 1,000-VU Gain</div>
          <div className="stat-value">7.27× throughput</div>
          <div className="stat-meta">
            152.9 → 1,112.2 accepted/s · p95 −84.26% (6,672 → 1,050 ms)
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Final 10K Configuration</div>
          <div className="stat-value">57,162 confirmed</div>
          <div className="stat-meta">
            1,652.3 accepted/s · 0% errors · p95 28.10s · backlog 16,384 /
            batch 128
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Automated Validation Suite</div>
          <div className="stat-value">
            {manifest.validation.totalPassed} / {manifest.validation.totalTests}{" "}
            passed
          </div>
          <div className="stat-meta">
            Unit 4/4 · Integration 11/11 · Concurrency 8/8 · Recovery 6/6
          </div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Historical DB Audit (Not Live)</div>
          <div className="stat-value">
            {auditAfter.orders.toLocaleString("en-US")} rows
          </div>
          <div className="stat-meta">
            {auditAfter.confirmed.toLocaleString("en-US")} confirmed ·{" "}
            {auditAfter.cancelled} cancelled · {auditAfter.failed} failed · 0
            anomalies
          </div>
        </div>
      </div>

      <section className="panel stack">
        <div className="panel-header">
          <h2 className="panel-title">Verified Key Checkpoints &amp; Evidence</h2>
          <div className="row">
            <a
              href={ghFile("benchmarks/results/stress-ledger.md")}
              target="_blank"
              rel="noreferrer"
              className="btn btn-sm"
            >
              Stress Ledger <ExternalLink size={12} />
            </a>
            <a
              href={ghFile("docs/checkout-performance.md")}
              target="_blank"
              rel="noreferrer"
              className="btn btn-sm"
            >
              Investigation Report <ExternalLink size={12} />
            </a>
            <a
              href={ghFile("benchmarks/results/audit-after-validation.json")}
              target="_blank"
              rel="noreferrer"
              className="btn btn-sm"
            >
              SQL Audit JSON <ExternalLink size={12} />
            </a>
          </div>
        </div>
        <div className="muted" style={{ fontSize: 12.5 }}>
          Final 10K run (<span className="mono">1797312585546</span>):{" "}
          <span className="mono">backlog=16384</span>,{" "}
          <span className="mono">prefetch=96</span>,{" "}
          <span className="mono">pool=32/service</span>,{" "}
          <span className="mono">batch=128</span>, accepted p50{" "}
          <span className="mono">3.04s</span>, accepted p95{" "}
          <span className="mono">28.10s</span>, accepted p99{" "}
          <span className="mono">33.47s</span>, confirmed incl. drain{" "}
          <span className="mono">1,127.1/s</span>, drain{" "}
          <span className="mono">12.28s</span>, API peak in-flight{" "}
          <span className="mono">9,360</span>, distinct buyers{" "}
          <span className="mono">9,999</span>. Historical SQL audit snapshot
          verified 0 unresolved orders, 0 duplicate keys, 0 inventory/reservation/payment
          mismatches, and 0 unpublished outbox events across 910,019 historical
          records.
        </div>
      </section>

      <section className="panel stack">
        <div className="panel-header">
          <h2 className="panel-title">
            Filter Measured Trials ({filtered.length} of {trials.length} shown,
            including failures)
          </h2>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setVuFilter("all");
              setDurationFilter("all");
              setBatchFilter("all");
              setStatusFilter("all");
              setRuntimeFilter("all");
            }}
          >
            Reset Filters
          </button>
        </div>

        <div className="row">
          <label className="field" style={{ width: 130 }}>
            <span className="field-label">Concurrency (VUs)</span>
            <select
              className="select mono"
              value={vuFilter}
              onChange={(e) => setVuFilter(e.target.value)}
            >
              <option value="all">All VUs</option>
              {vuOptions.map((v) => (
                <option key={v} value={String(v)}>
                  {v} VUs
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ width: 120 }}>
            <span className="field-label">Duration</span>
            <select
              className="select mono"
              value={durationFilter}
              onChange={(e) => setDurationFilter(e.target.value)}
            >
              <option value="all">All</option>
              {durationOptions.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ width: 120 }}>
            <span className="field-label">Batch Limit</span>
            <select
              className="select mono"
              value={batchFilter}
              onChange={(e) => setBatchFilter(e.target.value)}
            >
              <option value="all">All</option>
              {batchOptions.map((b) => (
                <option key={b} value={String(b)}>
                  batch {b}
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ width: 120 }}>
            <span className="field-label">Pass / Fail</span>
            <select
              className="select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All</option>
              <option value="pass">Pass only</option>
              <option value="fail">Fail only</option>
            </select>
          </label>
          <label className="field" style={{ width: 130 }}>
            <span className="field-label">Runtime</span>
            <select
              className="select mono"
              value={runtimeFilter}
              onChange={(e) => setRuntimeFilter(e.target.value)}
            >
              <option value="all">All</option>
              <option value="direct">direct (Linux netns)</option>
              <option value="win">win</option>
              <option value="linux">linux</option>
            </select>
          </label>
        </div>
      </section>

      {chartRows.length > 0 && (
        <div className="grid grid-2">
          <section className="panel stack">
            <h3 className="panel-title">
              Throughput (Accepted/s vs Confirmed/s incl. drain)
            </h3>
            <div style={{ width: "100%", height: 240 }}>
              <ResponsiveContainer>
                <BarChart
                  key={`${vuFilter}-${durationFilter}-${batchFilter}-${statusFilter}-${runtimeFilter}`}
                  data={chartRows}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#DCDDD5" />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar
                    dataKey="acceptedPerSec"
                    name="Accepted / sec"
                    fill="#24382E"
                  />
                  <Bar
                    dataKey="confirmedPerSec"
                    name="Confirmed / sec (incl. drain)"
                    fill="#496650"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          <section className="panel stack">
            <h3 className="panel-title">
              Tail Latency (Accepted p95 vs SQL Completion p95 ms)
            </h3>
            <div style={{ width: "100%", height: 240 }}>
              <ResponsiveContainer>
                <BarChart
                  key={`${vuFilter}-${durationFilter}-${batchFilter}-${statusFilter}-${runtimeFilter}`}
                  data={chartRows}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#DCDDD5" />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend />
                  <Bar
                    dataKey="acceptedP95Ms"
                    name="Accepted p95 (ms)"
                    fill="#BE5935"
                  />
                  <Bar
                    dataKey="sqlP95Ms"
                    name="SQL Completion p95 (ms)"
                    fill="#854D14"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>
      )}

      <section className="panel stack">
        <h3 className="panel-title">Measured Stress &amp; Capacity Trials</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Trial</th>
                <th>Runtime</th>
                <th className="num">Configured VUs</th>
                <th className="num">Peak In-Flight</th>
                <th>Time</th>
                <th className="num">Config (Backlog/Pref/Pool/Batch)</th>
                <th className="num">Confirmed / Attempts</th>
                <th className="num">Accepted/s</th>
                <th className="num">Error %</th>
                <th className="num">Accepted p95</th>
                <th className="num">SQL p95</th>
                <th className="num">Drain ms</th>
                <th>Result</th>
                <th>Correctness</th>
                <th>Evidence</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((t) => (
                <tr key={`${t.trialId}-${t.label}`}>
                  <td className="mono">{t.trialId}</td>
                  <td className="mono">{t.runtime}</td>
                  <td className="num mono">{t.vus}</td>
                  <td className="num mono">{t.peakInflight ?? "—"}</td>
                  <td className="mono">{t.duration}</td>
                  <td className="num mono">
                    {t.backlog}/{t.prefetch}/{t.poolSize}/{t.batchSize}
                  </td>
                  <td className="num mono">
                    {t.confirmed.toLocaleString("en-US")} /{" "}
                    {t.attempts.toLocaleString("en-US")}
                  </td>
                  <td className="num mono">{t.acceptedPerSec}</td>
                  <td className="num mono">{t.errorRatePct}%</td>
                  <td className="num mono">{t.acceptedP95Ms} ms</td>
                  <td className="num mono">{t.sqlP95Ms} ms</td>
                  <td className="num mono">{t.drainMs} ms</td>
                  <td>
                    <span
                      className={
                        t.ok ? "badge badge-ok" : "badge badge-err"
                      }
                    >
                      {t.ok ? "PASS" : "FAIL"}
                    </span>
                  </td>
                  <td>
                    <span
                      className={
                        t.consistencyOk ? "badge badge-ok" : "badge badge-err"
                      }
                    >
                      {t.consistencyOk ? "OK" : "CHECK"}
                    </span>
                  </td>
                  <td className="mono" style={{ whiteSpace: "nowrap" }}>
                    <a
                      href={ghFile(t.runPath)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      run
                    </a>{" "}
                    ·{" "}
                    <a href={ghFile(t.k6Path)} target="_blank" rel="noreferrer">
                      k6
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="muted" style={{ fontSize: 12 }}>
          Incomplete directories excluded from numerical comparisons:{" "}
          <span className="mono">{manifest.incompleteDirs.join(", ")}</span>.
        </div>
      </section>

      <section className="panel stack">
        <div className="row" style={{ gap: 6 }}>
          <Terminal size={16} color="var(--primary)" />
          <h3 className="panel-title">
            CLI Benchmark Reproduction Reference (Do Not Run in Browser)
          </h3>
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
          Large stress runs use <span className="mono">grafana/k6:2.4.0</span>{" "}
          in the API network namespace with Prometheus/Grafana stopped so
          independent scrapers do not reset event-loop delay histograms or
          distort comparability:
        </p>
        <pre className="code-block">
{`docker compose -f docker-compose.yml -f docker-compose.monitoring.yml --profile app stop api worker publisher grafana prometheus
npm run build
docker compose --profile app build api
node scripts/bench.mjs stress direct 8192 1000 120 96 32 32
node scripts/bench.mjs stress direct 16384 10000 30 96 32 128
node scripts/stress-report.mjs`}
        </pre>
      </section>
    </div>
  );
}
