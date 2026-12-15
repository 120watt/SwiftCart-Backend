import { execFileSync } from "node:child_process";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import jwt from "jsonwebtoken";
import { pool, redis, config, closeInfra } from "../dist/src/infra.js";
import { localStack, execute } from "./stack.mjs";

const suite = process.argv[2] ?? "smoke";
if (
  ![
    "smoke",
    "compare",
    "capacity",
    "soak",
    "flash",
    "normal",
    "verify",
    "tune",
  ].includes(suite)
)
  throw new Error("Unknown suite");
if (process.env.DB_HOST || process.env.MQ_HOST || process.env.REDIS_HOST)
  throw new Error("Use host defaults on the dedicated local Compose stack");
const stamp = Date.now();
const folder = "benchmarks/results/" + suite + "-" + stamp;
mkdirSync(folder, { recursive: true });
mkdirSync(".local", { recursive: true });
const save = (path, body) =>
  writeFileSync(path, JSON.stringify(body, null, 2) + "\n", { flag: "wx" });
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const command = (program, ...args) =>
  execFileSync(program, args, { windowsHide: true, encoding: "utf8" }).trim();
const sql = async (text, ...params) => (await pool.query(text, params)).rows[0];
const round = (x) => Math.round(x * 1000) / 1000;
function prom(text, key) {
  const line = text.split("\n").find((s) => s.startsWith(key + " "));
  return line ? Number(line.split(" ")[1]) : 0;
}
async function sample() {
  const start = performance.now();
  const metrics = async (port) =>
    (
      await fetch("http://127.0.0.1:" + port + "/metrics", {
        redirect: "error",
      })
    ).text();
  const [redisMs, pgMs, api, worker, publisher] = await Promise.all([
    redis.ping().then(() => performance.now() - start),
    pool.query("SELECT 1").then(() => performance.now() - start),
    metrics(3100),
    metrics(3101),
    metrics(3102),
  ]);
  const service = (t) => ({
    cpu: round(prom(t, "process_cpu_seconds_total")),
    rssMB: round(prom(t, "process_resident_memory_bytes") / 1048576),
    elu: round(prom(t, "swiftcart_event_loop_utilization")),
    delayP99ms: round(prom(t, "swiftcart_loop_delay_p99_seconds") * 1000),
    connections: prom(t, "swiftcart_pg_connections"),
    waiting: prom(t, "swiftcart_pg_waiting"),
  });
  return {
    time: Date.now(),
    freeMB: Math.round(os.freemem() / 1048576),
    redisMs: round(redisMs),
    pgMs: round(pgMs),
    api: service(api),
    worker: service(worker),
    publisher: service(publisher),
    peak: prom(api, "swiftcart_peak_inflight"),
    ready: prom(worker, "swiftcart_queue_ready"),
    hits: prom(api, 'swiftcart_cache_total{result="hit"}'),
    misses: prom(api, 'swiftcart_cache_total{result="miss"}'),
    bypass: prom(api, 'swiftcart_cache_total{result="bypass"}'),
    finalized:
      prom(worker, 'swiftcart_finalized_total{status="CONFIRMED"}') +
      prom(api, 'swiftcart_finalized_total{status="CONFIRMED"}'),
  };
}
const readCalls = async () =>
  Number(
    (
      await sql(
        "SELECT coalesce(sum(calls),0) n FROM pg_stat_statements WHERE query LIKE 'SELECT p.id, p.name, p.category, p.price, i.available%WHERE p.id = %'",
      )
    ).n,
  );
async function drain(product) {
  const start = performance.now();
  while (true) {
    const { pending } = await sql(
      "SELECT count(*)::int pending FROM orders WHERE product_id=$1 AND completed_at IS NULL",
      product,
    );
    if (!pending) return round(performance.now() - start);
    if (performance.now() - start > 90000)
      throw new Error("Queue did not drain");
    await wait(100);
  }
}
async function balance(product) {
  return sql(
    `SELECT (SELECT available FROM inventory WHERE product_id=$1) AS remaining,
 count(*)::int AS recorded,count(DISTINCT (o.user_id,o.idempotency_key))::int AS keys,
 count(*) FILTER(WHERE o.status='CONFIRMED')::int confirmed,
 count(*) FILTER(WHERE r.status='HELD' OR r.status IS NULL)::int held,
 count(p.order_id)::int AS payments,
 percentile_cont(ARRAY[.5,.9,.95,.99]) WITHIN GROUP (ORDER BY extract(epoch FROM o.completed_at-o.created_at)*1000) AS completion_ms,
 avg(extract(epoch FROM o.completed_at-o.created_at)*1000)::float AS mean_ms,
 max(extract(epoch FROM o.completed_at-o.created_at)*1000)::float AS max_ms,
 avg(extract(epoch FROM e.published_at-o.created_at)*1000)::float AS publication_ms
 FROM orders o LEFT JOIN inventory_reservations r ON o.id=r.order_id LEFT JOIN payment_attempts p ON p.order_id=o.id
 LEFT JOIN outbox_events e ON e.order_id=o.id WHERE o.product_id=$1`,
    product,
  );
}
const cases = [
  ["async", "checkout", {}],
  ["sync", "checkout", { PROCESSING: "sync" }],
  ["postgres", "checkout", { ADMISSION: "postgres" }],
  ["small-pool", "checkout", { POOL_SIZE: "4" }],
  ["prefetch32", "checkout", { PREFETCH: "32" }],
  ["direct", "read", { CACHE: "false" }],
  ["cached", "read", {}],
  ["flash", "flash", {}],
  ["flash-pg", "flash", { ADMISSION: "postgres" }],
];
function runs() {
  if (suite === "tune") {
    return [1, 2, 3].flatMap((n) =>
      (n % 2 ? [8, 16] : [16, 8]).map((limit) => [
        "prefetch" + limit + "-" + n,
        "checkout",
        { PREFETCH: String(limit) },
        10,
        "5s",
      ]),
    );
  }
  if (suite === "verify") {
    const checks = [
      ["async", "checkout", {}, 10, "5s"],
      ["sync", "checkout", { PROCESSING: "sync" }, 10, "5s"],
      ["client-async", "checkout", {}, 5, "4s"],
      ["client-sync", "checkout", { PROCESSING: "sync" }, 5, "4s"],
      ["flash", "flash", {}, 50, "60s"],
    ];
    return [1, 2, 3].flatMap((n) =>
      (n % 2 ? checks : [...checks].reverse()).map(([name, ...args]) => [
        name + "-" + n,
        ...args,
      ]),
    );
  }
  if (suite === "compare")
    return [1, 2, 3].flatMap((n) =>
      (n % 2 ? cases : [...cases].reverse()).map(
        ([name, scenario, options]) => [
          name + "-" + n,
          scenario,
          options,
          scenario === "flash" ? 50 : 10,
          scenario === "flash" ? "60s" : "5s",
        ],
      ),
    );
  if (suite === "capacity")
    return [
      ...[10, 50, 100, 250].map((v) => ["vu-" + v, "checkout", {}, v, "8s"]),
      ["arrival", "arrival", {}, 30, "15s"],
    ];
  return [
    [
      suite,
      suite,
      {},
      suite === "smoke" ? 1 : suite === "flash" ? 50 : 10,
      { smoke: "3s", normal: "20s", soak: "120s", flash: "60s" }[suite],
    ],
  ];
}
async function run([label, scenario, overrides, vus, duration], environment) {
  const options = {
    ADMISSION: "redis",
    PROCESSING: "async",
    CACHE: "true",
    POOL_SIZE: "16",
    PREFETCH: "8",
    RATE_LIMIT: "1000000",
    PAYMENT_MS: "30",
    FAILURE_RATE: "0",
    TRANSIENT_RATE: "0",
    ...overrides,
  };
  const stock = scenario === "flash" ? 100 : 1000000;
  const { id } = await sql(
    `WITH created AS(INSERT INTO products(name,category,price) VALUES($1,'benchmark',10000) RETURNING id)
 INSERT INTO inventory(product_id,total,available) SELECT id,$2,$2 FROM created RETURNING product_id AS id`,
    "Trial " + label,
    stock,
  );
  const prefix = folder + "/" + label;
  const env = {
    TOKENS_FILE: "../../.local/tokens.json",
    RUN_ID: randomUUID(),
    SCENARIO: scenario,
    VUS: String(vus),
    DURATION: duration,
    RATE: "150",
    ITERATIONS: "1000",
    PRICE: "10000",
    PRODUCT_ID: String(id),
    FLASH_STOCK: "100",
    POLL: String(label.startsWith("client-")),
  };
  const k6 = (vars, dest) =>
    execute(
      "k6",
      [
        "run",
        "--quiet",
        "--no-usage-report",
        "--new-machine-readable-summary=false",
        "--summary-export",
        dest + ".json",
        "benchmarks/scripts/load.js",
      ],
      vars,
      dest + ".txt",
    );
  const logs = ".local/" + stamp + "-" + label;
  return localStack(options, logs + ".log", async () => {
    if (scenario !== "smoke") {
      const warm = await k6(
        {
          ...env,
          SCENARIO: scenario === "read" ? "read" : "checkout",
          RUN_ID: randomUUID(),
          VUS: "3",
          DURATION: "1s",
          PRODUCT_ID: "2",
          POLL: "false",
        },
        logs + "-warm",
      );
      if (warm !== 0)
        throw new Error("Warmup failed. See " + logs + "-warm.txt");
      await drain(2);
    }
    const readsBefore = await readCalls();
    const samples = [await sample()];
    const timer = setInterval(() => {
      void sample()
        .then((s) => samples.push(s))
        .catch(() => {});
    }, 1000);
    const start = Date.now();
    let exit;
    try {
      exit = await k6(env, prefix + ".k6");
    } finally {
      clearInterval(timer);
    }
    const stop = Date.now();
    samples.push(await sample());
    const drainMs = await drain(id);
    const db = await balance(id);
    const productQueries = (await readCalls()) - readsBefore;
    const m = read(prefix + ".k6.json").metrics;
    const count = m.accepted?.count ?? 0;
    const ok =
      exit === 0 &&
      (env.POLL !== "true" || m.client_confirmed?.count === count) &&
      db.recorded === count &&
      db.keys === count &&
      db.confirmed === count &&
      db.payments === count &&
      db.held === 0 &&
      db.remaining === stock - count;
    save(prefix + ".run.json", {
      label,
      options,
      env,
      stock,
      exit,
      ok,
      start,
      stop,
      drainMs,
      productQueries,
      db,
      samples,
      commit: environment.commit,
    });
    console.log(label, {
      ok,
      accepted: count,
      p95: round(m.accepted_ms?.["p(95)"] ?? m.product_ms?.["p(95)"]),
      complete95: round(db.completion_ms?.[2]),
      drainMs,
      productQueries,
      errors: m.unexpected?.count,
      freeMB: samples.at(-1).freeMB,
    });
    if (!ok) process.exitCode = 1;
    return ok;
  });
}
try {
  const environment = {
    suite,
    started: new Date().toISOString(),
    commit: command("git", "rev-parse", "HEAD"),
    node: process.version,
    k6: command("k6", "version"),
    platform: os.platform() + " " + os.release(),
    cpu: os.cpus()[0].model,
    logical: os.cpus().length,
    ram: os.totalmem(),
    docker: command(
      "docker",
      "info",
      "--format",
      "{{.ServerVersion}} {{.NCPU}} {{.MemTotal}}",
    ),
    pg: (await sql("SELECT version() v")).v,
    redis: (await redis.info("server")).match(/redis_version:(.+)/)[1],
    rabbit: command(
      "docker",
      "compose",
      "exec",
      "-T",
      "rabbit",
      "rabbitmqctl",
      "version",
    ),
    ...(await sql(
      "SELECT (SELECT count(*) FROM users) users,(SELECT count(*) FROM products) products,(SELECT count(*) FROM orders) orders",
    )),
  };
  save(folder + "/environment.json", environment);
  console.log(folder);
  const customers = (
    await pool.query(
      "SELECT id FROM users WHERE role='customer' AND email LIKE 'user%@example.test' ORDER BY id LIMIT 250",
    )
  ).rows;
  const tokens = customers.map(({ id }) =>
    jwt.sign({ role: "customer" }, config.jwtSecret, {
      subject: String(id),
      expiresIn: "1h",
    }),
  );
  writeFileSync(".local/tokens.json", JSON.stringify(tokens), { mode: 0o600 });
  for (const plan of runs()) {
    if (os.freemem() < 1.25 * 2 ** 30) {
      console.warn("Stopping before next stage due to low host memory");
      process.exitCode = 1;
      break;
    }
    const ok = await run(plan, environment);
    if (!ok && suite === "capacity") break;
  }
} finally {
  await closeInfra();
}
