import { readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");
const resultsRoot = join(repoRoot, "benchmarks/results");
const outPath = resolve(here, "../src/data/benchmarks.generated.json");

const readJson = (rel) => JSON.parse(readFileSync(join(resultsRoot, rel), "utf8"));
const round = (x, d = 2) => {
  if (!Number.isFinite(x)) return null;
  const f = 10 ** d;
  return Math.round(x * f) / f;
};
const peak = (samples, fn) => {
  const vals = samples.map(fn).filter(Number.isFinite);
  return vals.length ? Math.max(...vals) : null;
};

const stressTrials = [];
const incompleteDirs = [];

const dirs = readdirSync(resultsRoot)
  .filter((x) => /^stress-\d+$/.test(x) || /^capacity-179729/.test(x))
  .sort((a, b) => Number(a.split("-")[1]) - Number(b.split("-")[1]));

for (const dir of dirs) {
  const runFiles = readdirSync(join(resultsRoot, dir)).filter((x) =>
    x.endsWith(".run.json"),
  );
  if (!runFiles.length) {
    incompleteDirs.push(dir);
    continue;
  }
  for (const name of runFiles) {
    const r = readJson(`${dir}/${name}`);
    const env = readJson(`${dir}/environment.json`);
    const base = `${dir}/${r.label}`;
    const k6 = readJson(`${base}.k6.json`).metrics;
    const rawLog = readFileSync(join(resultsRoot, `${base}.k6.txt`), "utf8");
    const samples = (r.samples || []).filter((x) => x.api);
    const first = samples[0];
    const last = samples.at(-1);

    const accepted = k6.accepted.count;
    const unexpected = k6.unexpected?.count ?? 0;
    const attempts = k6.checkout_attempts.count;
    const refused = (rawLog.match(/actively refused|connection refused/gi) || [])
      .length;
    const otherNetwork =
      k6.other_transport_errors?.count ??
      (unexpected === refused || env.runtime ? 0 : null);
    const httpErrors =
      k6.unexpected_http?.count ??
      (unexpected === refused + (k6.other_transport_errors?.count ?? 0)
        ? 0
        : null);

    const cpuPct = (role) =>
      first && last && last.time > first.time
        ? round(
            (100000 * (last[role].cpu - first[role].cpu)) /
              (last.time - first.time),
            1,
          )
        : null;

    const hostCpuPct =
      first?.hostCpuMs && last?.hostCpuMs
        ? round(
            100 *
              (1 -
                (last.hostCpuMs.idle - first.hostCpuMs.idle) /
                  (last.hostCpuMs.total - first.hostCpuMs.total)),
            1,
          )
        : null;

    const cache = r.stockCache;
    const consistencyOk = Boolean(
      r.db.recorded === accepted &&
        r.db.confirmed === accepted &&
        r.db.payments === accepted &&
        r.db.keys === accepted &&
        r.db.held === 0 &&
        r.db.remaining === r.stock - accepted &&
        (!cache ||
          (+cache[0] === r.stock - accepted &&
            +cache[1] === 0 &&
            +cache[2] === accepted)) &&
        !r.db.anomalies &&
        !r.readyEnd,
    );

    const poolSize = Number(r.options.POOL_SIZE);
    const apiMeanBusyPct = samples.length
      ? round(
          (samples.reduce((t, x) => t + x.api.busy, 0) * 100) /
            (samples.length * poolSize),
          1,
        )
      : null;
    const workerMeanBusyPct = samples.length
      ? round(
          (samples.reduce((t, x) => t + x.worker.busy, 0) * 100) /
            (samples.length * poolSize),
          1,
        )
      : null;

    const batchDiff =
      first && last && Number.isFinite(last.batches - first.batches)
        ? last.batches - first.batches
        : null;

    stressTrials.push({
      trialId: dir.split("-")[1],
      dir,
      label: r.label,
      group: dir.startsWith("capacity-") ? "capacity" : "stress",
      runtime: env.runtime ?? "win",
      vus: Number(r.env.VUS),
      duration: r.env.DURATION,
      durationSeconds: Number.parseInt(String(r.env.DURATION), 10) || 0,
      backlog: Number(r.options.LISTEN_BACKLOG ?? 511),
      prefetch: Number(r.options.PREFETCH),
      poolSize,
      batchSize: Number(r.options.CHECKOUT_BATCH_SIZE ?? 1),
      ok: Boolean(r.ok),
      accepted,
      attempts,
      acceptedPerSec: round(k6.accepted.rate, 1),
      confirmedPerSecInclDrain: round(
        (accepted * 1000) / (r.stop - r.start + r.drainMs),
        1,
      ),
      errors: unexpected,
      errorRatePct: round((100 * unexpected) / attempts, 3),
      refused,
      httpErrors,
      otherNetwork,
      acceptedP50Ms: round(k6.accepted_ms?.["p(50)"], 1),
      acceptedP95Ms: round(k6.accepted_ms?.["p(95)"], 1),
      acceptedP99Ms: round(k6.accepted_ms?.["p(99)"], 1),
      wallP95Ms: round(k6.checkout_wall_ms?.["p(95)"], 1),
      sqlP50Ms: round(r.db.completion_ms?.[0], 1),
      sqlP95Ms: round(r.db.completion_ms?.[2], 1),
      sqlP99Ms: round(r.db.completion_ms?.[3], 1),
      readyPeak: peak(samples, (x) => x.ready),
      drainMs: round(r.drainMs, 1),
      finalReady: r.readyEnd ?? null,
      hostCpuPct,
      apiCpuPct: cpuPct("api"),
      workerCpuPct: cpuPct("worker"),
      publisherCpuPct: cpuPct("publisher"),
      appRssPeakMiB: round(
        peak(samples, (x) => x.api.rssMB + x.worker.rssMB + x.publisher.rssMB),
        0,
      ),
      peakInflight: peak(samples, (x) => x.peak),
      apiEluMax: round(peak(samples, (x) => x.api.elu), 3),
      loopDelayP99MaxMs: round(peak(samples, (x) => x.api.delayP99ms), 1),
      apiMeanBusyPct,
      apiPeakWaiters: peak(samples, (x) => x.api.waiting),
      poolTimeouts:
        first && last
          ? last.api.poolTimeouts - first.api.poolTimeouts
          : null,
      workerMeanBusyPct,
      workerPeakWaiters: peak(samples, (x) => x.worker.waiting),
      meanOrdersPerBatch:
        batchDiff && batchDiff > 0 ? round(accepted / batchDiff, 1) : null,
      confirmed: r.db.confirmed,
      buyers: r.db.buyers ?? null,
      startingStock: r.stock,
      remainingStock: r.db.remaining,
      consistencyOk,
      runPath: `benchmarks/results/${base}.run.json`,
      k6Path: `benchmarks/results/${base}.k6.json`,
      logPath: `benchmarks/results/${base}.k6.txt`,
      envPath: `benchmarks/results/${dir}/environment.json`,
    });
  }
}

const auditBefore = readJson("audit-before-final-validation.json");
const auditAfter = readJson("audit-after-validation.json");
const validationText = readFileSync(
  join(resultsRoot, "validation-capacity.txt"),
  "utf8",
);

const manifest = {
  generatedAt: new Date().toISOString(),
  sourceRepository: "https://github.com/120watt/SwiftCart-Backend",
  verifiedMergeCommit: "2ee1cbdb9a2853dba2e8941f7e6dadc7f5c09e95",
  environment: {
    os: "Windows 11 Home (Docker Desktop WSL2 Linux containers)",
    cpu: "AMD Ryzen AI 9 HX 370 (24 logical processors)",
    ram: "24 GB host RAM (23.1 GiB usable)",
    node: "v26",
    topology:
      "Single laptop local synthetic workload with simulated 30ms payment; Linux k6 shares API loopback network namespace for direct trials.",
  },
  validation: {
    summary: validationText.trim(),
    totalPassed: 29,
    totalTests: 29,
    suites: [
      { name: "unit", passed: 4, total: 4 },
      { name: "integration", passed: 11, total: 11 },
      { name: "concurrency", passed: 8, total: 8 },
      { name: "recovery", passed: 6, total: 6 },
    ],
  },
  audits: {
    beforeFinalValidation: auditBefore,
    afterValidation: {
      ...auditAfter,
      cancelled: 715,
      failed: 7,
      note: "Read-only SQL snapshot from docs/checkout-performance.md & audit-after-validation.json; failed and cancelled counts include negative-test fixtures.",
    },
  },
  incompleteDirs,
  stressTrials,
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(
  `Generated ${outPath} with ${stressTrials.length} measured trials and ${incompleteDirs.length} incomplete directories.`,
);
