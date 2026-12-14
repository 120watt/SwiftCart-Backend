import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { capacityChart } from "./capacity-chart.mjs";
const root = "benchmarks/results";
const json = (f) => JSON.parse(readFileSync(f, "utf8"));
const fixed = (n, p = 2) => (Number.isFinite(n) ? n.toFixed(p) : "—");
const max = (arr) => Math.max(...arr);
const avg = (arr) => arr.reduce((sum, n) => sum + n, 0) / arr.length;
const median = (arr) => {
  const sorted = arr.filter(Number.isFinite).sort((a, b) => a - b);
  return avg(
    sorted.slice(
      Math.floor((sorted.length - 1) / 2),
      Math.floor(sorted.length / 2) + 1,
    ),
  );
};
const rows = [];
const docs = [
  "# Local measurements",
  "",
  "Generated from k6 summaries, SQL checks and service samples by `npm run report`. Each group links to its run environment. See the [method, analysis and limitations](../../docs/performance-report.md). A dash means the metric was unavailable or inapplicable. Latencies are milliseconds.",
];
function table(head, data) {
  docs.push(
    "",
    "| " + head.join(" | ") + " |",
    "|" + head.map(() => "---").join("|") + "|",
    ...data.map((line) => "| " + line.join(" | ") + " |"),
  );
}
for (const folder of readdirSync(root, { withFileTypes: true })
  .filter((f) => f.isDirectory())
  .map((f) => f.name)
  .sort()) {
  const dir = join(root, folder);
  const group = [];
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith(".run.json"))
    .sort()) {
    const r = json(join(dir, file));
    const name = r.label;
    const m = json(join(dir, name + ".k6.json")).metrics;
    const start = r.samples[0],
      end = r.samples.at(-1),
      s = r.samples.slice(1);
    const change = (k) => end[k] - start[k];
    const seconds = (end.time - start.time) / 1000;
    const ratios = ["api", "worker", "publisher"].map(
      (role) => (100 * (end[role].cpu - start[role].cpu)) / seconds,
    );
    const reads = change("hits") + change("misses");
    const t = m.accepted_ms ?? m.product_ms;
    const link = (suffix, caption) =>
      "[" + caption + "](" + folder + "/" + name + suffix + ")";
    const line = {
      folder,
      name,
      trial: link(".run.json", name),
      evidence: link(".k6.json", "JSON") + " " + link(".k6.txt", "log"),
      scenario: r.env.SCENARIO,
      passed: r.ok,
      vus: r.env.VUS,
      peak: end.peak,
      workload: m.workload_requests?.rate,
      accepted: m.accepted?.count ?? 0,
      rps: m.accepted?.rate,
      stock: m.stock_rejected?.count ?? 0,
      errors: m.unexpected?.count,
      errorPct: 100 * m.unexpected_rate?.value,
      dropped: m.dropped_iterations?.count ?? 0,
      p50: t?.["p(50)"],
      p90: t?.["p(90)"],
      p95: t?.["p(95)"],
      p99: t?.["p(99)"],
      mean: t?.avg,
      max: t?.max,
      confirmed: r.db.confirmed,
      remaining: r.db.remaining,
      held: r.db.held,
      db: r.db,
      drain: r.drainMs,
      queue: max(s.map((v) => v.ready)),
      finalRate: change("finalized") / seconds,
      cache: reads ? (100 * change("hits")) / reads : null,
      queries: r.productQueries,
      elu: avg(s.map((v) => v.api.elu)),
      delay: max(s.map((v) => v.api.delayP99ms)),
      cpu: ratios,
      rss: ["api", "worker", "publisher"].map((role) =>
        max(s.map((v) => v[role].rssMB)),
      ),
      pg: avg(s.map((v) => v.pgMs)),
      redis: avg(s.map((v) => v.redisMs)),
      waiting: max(s.map((v) => v.api.waiting)),
      connections: max(s.map((v) => v.api.connections)),
    };
    line.client = m.client_completion_ms;
    group.push(line);
    rows.push(line);
  }
  if (!group.length) continue;
  docs.push(
    "",
    "## [" + folder + "](" + folder + "/environment.json)",
    "",
    "HTTP throughput excludes setup. Accepted counts and rates exclude stock rejections and replays. Peak covers the lifetime of this API process including warm-up. The pass flag checks thresholds and the SQL balance.",
  );
  table(
    [
      "Trial",
      "Raw k6",
      "Pass",
      "VUs",
      "Peak",
      "HTTP/s",
      "Accepted",
      "Accepted/s",
      "Stock 409",
      "Unexpected",
      "Error %",
      "Dropped",
    ],
    group.map((x) => [
      x.trial,
      x.evidence,
      x.passed,
      x.vus,
      x.peak,
      fixed(x.workload),
      x.accepted,
      fixed(x.rps),
      x.stock,
      x.errors,
      fixed(x.errorPct, 3),
      x.dropped,
    ]),
  );
  docs.push(
    "",
    "Accepted checkout HTTP time, or successful product HTTP time for the read-only cases.",
  );
  table(
    ["Trial", "p50", "p90", "p95", "p99", "Mean", "Max"],
    group.map((x) => [
      x.name,
      ...[x.p50, x.p90, x.p95, x.p99, x.mean, x.max].map((v) => fixed(v)),
    ]),
  );
  if (group.some((x) => x.client)) {
    docs.push(
      "",
      "Client-observed time from submission until a GET first returned CONFIRMED, with 20 ms between polls. This includes the time to acknowledge.",
    );
    table(
      ["Trial", "p50", "p90", "p95", "p99", "Mean", "Max"],
      group
        .filter((x) => x.client)
        .map((x) => [
          x.name,
          ...["p(50)", "p(90)", "p(95)", "p(99)", "avg", "max"].map((k) =>
            fixed(x.client[k]),
          ),
        ]),
    );
  }
  docs.push(
    "",
    "Order creation to durable terminal timestamp. Publication is mean creation-to-confirmed-publication time. Drain is the post-load poll time until no open orders remained. Final/s samples confirmed completions during load. Ready excludes in-flight messages.",
  );
  table(
    [
      "Trial",
      "Confirmed",
      "Stock left",
      "Held",
      "p50",
      "p90",
      "p95",
      "p99",
      "Mean",
      "Max",
      "Publication",
      "Drain",
      "Peak ready",
      "Final/s",
    ],
    group
      .filter((x) => x.accepted)
      .map((x) => [
        x.name,
        x.confirmed,
        x.remaining,
        x.held,
        ...[
          ...(x.db.completion_ms ?? [null, null, null, null]),
          x.db.mean_ms,
          x.db.max_ms,
          x.db.publication_ms,
          x.drain,
        ].map((v) => fixed(v)),
        x.queue,
        fixed(x.finalRate),
      ]),
  );
  docs.push(
    "",
    "Resource samples use API, worker and publisher order for CPU (% of one logical CPU) and peak RSS (MiB). ELU is mean API event-loop utilization. Delay is the highest sampled window p99. PG and Redis are mean probe times. Pool and wait are peak sampled API connections and waiters. SQL reads count product-detail queries only.",
  );
  table(
    [
      "Trial",
      "CPU %",
      "RSS",
      "ELU",
      "Delay",
      "PG",
      "Redis",
      "Pool",
      "Wait",
      "SQL reads",
      "Hits %",
    ],
    group.map((x) => [
      x.name,
      x.cpu.map((v) => fixed(v, 1)).join("/"),
      x.rss.map(Math.round).join("/"),
      fixed(x.elu, 3),
      fixed(x.delay),
      fixed(x.pg),
      fixed(x.redis),
      x.connections,
      x.waiting,
      x.queries,
      fixed(x.cache, 3),
    ]),
  );
}
if (!rows.length) throw new Error("No completed trials");
capacityChart(rows, root);
writeFileSync(join(root, "summary.md"), docs.join("\n") + "\n");
for (const group of new Set(
  rows.map((r) => r.folder + "/" + r.name.replace(/-\d+$/, "")),
)) {
  const list = rows.filter(
    (r) => r.folder + "/" + r.name.replace(/-\d+$/, "") === group,
  );
  if (list.length === 1 || group.endsWith("/vu")) continue;
  const pick = (fn) => fixed(median(list.map(fn)));
  console.log(
    group,
    list.length,
    "runs. Median of p95",
    pick((r) => r.p95),
    "accepted/s",
    pick((r) => r.rps),
    "HTTP/s",
    pick((r) => r.workload),
    "terminal p95",
    pick((r) => r.db.completion_ms?.[2]),
    "stock rejects",
    pick((r) => r.stock),
  );
}
console.log(
  rows.length,
  "runs,",
  rows.filter((r) => !r.passed).length,
  "failed. See benchmarks/results/summary.md",
);
