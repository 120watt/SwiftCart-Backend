import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { checkout } from "../../src/checkout.js";
import { config, deliveries, pool } from "../../src/infra.js";
import {
  closeMessaging,
  deadLetterDepth,
  processOrder,
  publishBatch,
  queueDepth,
  startConsumer,
} from "../../src/processing.js";

const defaults = { ...config };
const poll = { timeout: 15_000, interval: 50 };

async function accept() {
  return checkout(2, 2, 1, 10000, randomUUID(), randomUUID());
}

async function state(id: number) {
  return (
    await pool.query(
      `SELECT status,
     (SELECT count(*)::int FROM payment_attempts WHERE order_id=$1) AS payments,
     (SELECT count(*)::int FROM processed_events WHERE order_id=$1) AS markers
     FROM orders WHERE id=$1`,
      [id],
    )
  ).rows[0];
}

async function expectConfirmed(id: number) {
  await vi.waitFor(async () => {
    expect(await state(id)).toEqual({
      status: "CONFIRMED",
      payments: 1,
      markers: 1,
    });
  }, poll);
}

async function replayOutbox(id: number) {
  await pool.query(
    "UPDATE outbox_events SET published_at=NULL,next_attempt_at=now() WHERE order_id=$1",
    [id],
  );
  expect(await publishBatch()).toBeGreaterThan(0);
}

// Use the dedicated test stack without another publisher or consumer.
beforeAll(async () => {
  await startConsumer();
  while ((await publishBatch()) > 0) {
    // Finish any accepted orders from preceding suites.
  }
  await vi.waitFor(async () => expect(await queueDepth()).toBe(0), poll);
  await closeMessaging();
});

afterEach(async () => {
  await closeMessaging();
  Object.assign(config, defaults);
});

test("the publisher defers an unreachable vhost and later confirms the same order", async () => {
  const { id } = await accept();
  const target = new URL(config.amqpUrl);
  target.pathname = "/swiftcart-missing-" + randomUUID();
  config.amqpUrl = target.toString();
  expect(await publishBatch()).toBe(0);
  const event = (
    await pool.query(
      `SELECT attempts,published_at,last_error,next_attempt_at > created_at AS deferred
     FROM outbox_events WHERE order_id=$1`,
      [id],
    )
  ).rows[0];
  expect(event).toEqual({
    attempts: 1,
    published_at: null,
    last_error: "broker_publish_failed",
    deferred: true,
  });
  config.amqpUrl = defaults.amqpUrl;
  await vi.waitFor(
    async () => expect(await publishBatch()).toBeGreaterThan(0),
    poll,
  );
  await startConsumer();
  await expectConfirmed(id);
  const retried = (
    await pool.query(
      "SELECT attempts,published_at IS NOT NULL AS published,last_error FROM outbox_events WHERE order_id=$1",
      [id],
    )
  ).rows[0];
  expect(retried).toEqual({ attempts: 2, published: true, last_error: null });
});

test("two real deliveries after a lost outbox update commit a single payment", async () => {
  const { id } = await accept();
  expect(await publishBatch()).toBeGreaterThan(0);
  await replayOutbox(id);
  expect(await queueDepth()).toBeGreaterThanOrEqual(2);
  await startConsumer();
  await expectConfirmed(id);
  await vi.waitFor(async () => expect(await queueDepth()).toBe(0), poll);
  await closeMessaging();
  await expectConfirmed(id);
});

test("a missing hold blocks confirmation until the fixture is repaired", async () => {
  const { id } = await accept();
  await pool.query(
    "UPDATE inventory_reservations SET status='RELEASED' WHERE order_id=$1",
    [id],
  );
  try {
    await expect(processOrder(id)).rejects.toThrow("Missing held reservation");
    expect(await state(id)).toEqual({
      status: "PROCESSING",
      payments: 0,
      markers: 0,
    });
  } finally {
    await pool.query(
      "UPDATE inventory_reservations SET status='HELD' WHERE order_id=$1",
      [id],
    );
  }
  await Promise.all(Array.from({ length: 16 }, () => processOrder(id)));
  await expectConfirmed(id);
  await startConsumer();
  await replayOutbox(id);
  await vi.waitFor(async () => expect(await queueDepth()).toBe(0), poll);
  await closeMessaging();
  await expectConfirmed(id);
});

test("a rejected payment restores one unit even on redelivery", async () => {
  const inventory = async () =>
    (await pool.query("SELECT available FROM inventory WHERE product_id=2"))
      .rows[0].available;
  const initial = await inventory();
  const { id } = await accept();
  expect(await inventory()).toBe(initial - 1);
  config.failureRate = 1;
  await startConsumer();
  await replayOutbox(id);
  await vi.waitFor(async () => {
    expect(await state(id)).toEqual({
      status: "FAILED",
      payments: 1,
      markers: 1,
    });
  }, poll);
  await processOrder(id);
  expect(await inventory()).toBe(initial);
});

test("killing a worker during payment leaves its delivery for the next worker", async () => {
  const { id } = await accept();
  expect(await publishBatch()).toBeGreaterThan(0);
  const child = spawn(process.execPath, ["--import", "tsx", "src/worker.ts"], {
    windowsHide: true,
    stdio: "inherit",
    env: {
      ...process.env,
      PAYMENT_MS: "5000",
      FAILURE_RATE: "0",
      TRANSIENT_RATE: "0",
    },
  });
  const exit = once(child, "exit");
  try {
    await vi.waitFor(async () => {
      expect(child.exitCode).toBeNull();
      expect((await state(id)).status).toBe("PROCESSING");
    }, poll);
  } finally {
    child.kill("SIGKILL");
    await exit;
  }
  expect(await state(id)).toEqual({
    status: "PROCESSING",
    payments: 0,
    markers: 0,
  });
  // No republish here. RabbitMQ returns the unacknowledged delivery on disconnect.
  await startConsumer();
  await expectConfirmed(id);
});

test("a transient outage exhausts retries, then a repaired worker recovers the order", async () => {
  const previous = await deadLetterDepth();
  async function countRetries() {
    const metric = await deliveries.get();
    return (
      metric.values.find((value) => value.labels.result === "retry")?.value ?? 0
    );
  }
  const retries = await countRetries();
  const { id } = await accept();
  config.transientRate = 1;
  config.maxRetries = 2;
  await startConsumer();
  await replayOutbox(id);
  await vi.waitFor(
    async () => expect(await deadLetterDepth()).toBe(previous + 1),
    poll,
  );
  expect(await countRetries()).toBe(retries + 2);
  expect(await state(id)).toEqual({
    status: "PROCESSING",
    payments: 0,
    markers: 0,
  });
  config.transientRate = 0;
  await replayOutbox(id);
  await expectConfirmed(id);
});
