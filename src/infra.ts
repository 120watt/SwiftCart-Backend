import dotenv from "dotenv";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { Pool, type PoolClient } from "pg";
import { Redis } from "ioredis";
import { pino } from "pino";
import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from "prom-client";
import type { RequestHandler } from "express";
import { z } from "zod";

dotenv.config({ quiet: true });
const env = process.env;
function required(name: string, min = 1) {
  const value = env[name];
  if (!value || value.length < min)
    throw new Error("Missing or short " + name + ". Run npm run init:local");
  return value;
}
const num = (name: string, n: number, min = 1, max = 65535) =>
  z.coerce
    .number()
    .int()
    .min(min)
    .max(max)
    .parse(env[name] ?? n);
const rate = (name: string) =>
  z.coerce
    .number()
    .min(0)
    .max(1)
    .parse(env[name] ?? 0);
export const config = {
  jwtSecret: required("JWT_SECRET", 32),
  rateLimit: num("RATE_LIMIT", 600, 1, 10000000),
  cache: z.enum(["true", "false"]).parse(env.CACHE ?? "true") === "true",
  host: env.BIND_HOST ?? "127.0.0.1",
  backlog: num("LISTEN_BACKLOG", 511),
  apiPort: num("API_PORT", 3100),
  workerPort: num("WORKER_PORT", 3101),
  publisherPort: num("PUBLISHER_PORT", 3102),
  admission: z.enum(["redis", "postgres"]).parse(env.ADMISSION ?? "redis"),
  processing: z.enum(["async", "sync"]).parse(env.PROCESSING ?? "async"),
  reservationMs: num("RESERVATION_MS", 15000, 1, 300000),
  batchSize: num("CHECKOUT_BATCH_SIZE", 32, 1, 128),
  prefetch: num("PREFETCH", 64, 1, 256),
  paymentMs: num("PAYMENT_MS", 30, 0),
  failureRate: rate("FAILURE_RATE"),
  transientRate: rate("TRANSIENT_RATE"),
  maxRetries: num("MAX_RETRIES", 3, 0, 10),
  amqpUrl:
    "amqp://swiftcart:" +
    encodeURIComponent(required("MQ_PASSWORD")) +
    "@" +
    (env.MQ_HOST ?? "127.0.0.1:55672"),
};
export const logger = pino({
  level: env.LOG_LEVEL ?? "info",
  base: { service: "swiftcart" },
});
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}
export const pool = new Pool({
  host: env.DB_HOST ?? "127.0.0.1",
  port: env.DB_HOST ? 5432 : 55432,
  user: "swiftcart",
  password: required("DB_PASSWORD"),
  database: "swiftcart",
  max: num("POOL_SIZE", 16, 1, 64),
  connectionTimeoutMillis: 5000,
  statement_timeout: 30000,
  idle_in_transaction_session_timeout: 30000,
});
// pg-pool watches idle clients but removes that listener during checkout.
// A socket can close between statements (including during broker confirms).
// Keep an error listener for the client lifetime. Queries still reject and
// transaction() discards clients that cannot roll back.
pool.on("connect", (client) => {
  client.on("error", () => logger.warn("Database connection dropped"));
});
pool.on("error", () => logger.debug("Pool discarded an idle connection"));
export const redis = new Redis({
  host: env.REDIS_HOST ?? "127.0.0.1",
  port: env.REDIS_HOST ? 6379 : 56379,
  maxRetriesPerRequest: 1,
  connectTimeout: 1500,
  commandTimeout: 2000,
  lazyConnect: true,
});
redis.on("error", () => logger.warn("Redis unavailable"));
export async function ready() {
  await Promise.all([
    pool.query("SELECT id FROM orders LIMIT 1"),
    ...(config.admission === "redis" ? [redis.ping()] : []),
  ]);
  return true;
}
export async function transaction<T>(
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const c = await pool.connect();
  let discard = false;
  try {
    await c.query("BEGIN");
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    try {
      await c.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw e;
  } finally {
    c.release(discard);
  }
}

const registry = new Registry();
const registers = [registry];
collectDefaultMetrics({ register: registry });
function counter(name: string, ...labelNames: string[]) {
  return new Counter({
    name: "swiftcart_" + name + "_total",
    help: name,
    labelNames,
    registers,
  });
}
function gauge(name: string) {
  return new Gauge({ name: "swiftcart_" + name, help: name, registers });
}
function histogram(name: string, ...labelNames: string[]) {
  return new Histogram({
    name: "swiftcart_" + name + "_seconds",
    help: name,
    labelNames,
    buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10],
    registers,
  });
}
export const checkoutStage = histogram("checkout_stage", "stage");
export const checkoutErrors = counter("checkout_failures", "reason");
export const checkoutBatches = counter("checkout_batches", "result");
export const poolTimeouts = counter("pg_timeouts");
export const cacheReads = counter("cache", "result"),
  finalized = counter("finalized", "status"),
  deliveries = counter("deliveries", "result"),
  checkouts = counter("checkouts", "result"),
  reservations = counter("reservations", "mode"),
  queueSize = gauge("queue_ready"),
  processingDuration = histogram("processing");
const requests = counter("http", "route", "status"),
  duration = histogram("http", "route"),
  active = gauge("inflight"),
  peak = gauge("peak_inflight"),
  errors = counter("http_errors", "status");
const connections = gauge("pg_connections"),
  busy = gauge("pg_busy"),
  waiting = gauge("pg_waiting"),
  elu = gauge("event_loop_utilization"),
  loopP99 = gauge("loop_delay_p99_seconds");
const delay = monitorEventLoopDelay({ resolution: 10 });
delay.enable();
let base = performance.eventLoopUtilization();
let pending = 0,
  max = 0;
export const metricsMiddleware: RequestHandler = (req, res, next) => {
  const start = performance.now();
  res.locals.requestId = randomUUID();
  res.setHeader("X-Request-Id", res.locals.requestId);
  const track = req.path.startsWith("/api/");
  if (track) {
    active.set(++pending);
    peak.set((max = Math.max(max, pending)));
  }
  res.once("close", () => {
    if (track) active.set(--pending);
    const route = String(req.route?.path ?? "unmatched"),
      status = String(res.statusCode);
    requests.inc({ route, status });
    duration.observe({ route }, (performance.now() - start) / 1000);
    if (res.statusCode >= 400) errors.inc({ status });
    logger.debug(
      { requestId: res.locals.requestId, route, status },
      "HTTP response",
    );
  });
  next();
};
export async function metrics() {
  connections.set(pool.totalCount);
  waiting.set(pool.waitingCount);
  busy.set(pool.totalCount - pool.idleCount);
  elu.set(performance.eventLoopUtilization(base).utilization || 0);
  base = performance.eventLoopUtilization();
  loopP99.set(delay.percentile(99) / 1e9);
  delay.reset();
  return registry.metrics();
}
export function serveMetrics(port: number) {
  return createServer(async (req, res) => {
    if (req.url !== "/metrics") {
      res.writeHead(404);
      res.end();
      return;
    }
    res.setHeader("Content-Type", registry.contentType);
    res.end(await metrics());
  }).listen(port, config.host);
}
export async function closeInfra() {
  delay.disable();
  redis.disconnect();
  await pool.end();
}
