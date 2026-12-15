import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { ConfirmChannel, ConsumeMessage } from "amqplib";
import { finish, syncStock } from "./checkout.js";
import {
  config,
  deliveries,
  finalized,
  logger,
  pool,
  processingDuration,
  transaction,
} from "./infra.js";
import {
  broker,
  deadQueue,
  disconnect,
  ordersQueue,
  type Broker,
} from "./messaging/broker.js";

type Order = {
  id: number;
  product_id: number;
  request_id: string;
  quantity: number;
  unit_price: number;
  status: string;
};

function sample(key: string): number {
  return createHash("sha256").update(key).digest().readUInt32BE(0) / 2 ** 32;
}

async function mockPayment(order: Order, attempt: number) {
  if (order.quantity < 1 || order.unit_price < 1)
    throw new Error("Invalid payment amount");
  await sleep(config.paymentMs);
  if (sample(`timeout:${order.id}:${attempt}`) < config.transientRate) {
    throw new Error("Mock payment timed out");
  }
  // Repeating a charge with the same order ID yields the same decision.
  return sample(`payment:${order.id}`) < config.failureRate
    ? "FAILED"
    : "CONFIRMED";
}

// The row lock serializes redelivery with cancellation and other finalizers.
// A missing HELD row leaves every write empty. A failed insert rolls back the
// entire statement. Declines still use finish() to return stock transactionally.
async function confirm(id: number) {
  const {
    rows: [result],
  } = await pool.query<{ claimed: boolean; paid: boolean }>(
    `WITH owned AS (
     SELECT id FROM orders WHERE id=$1 AND status='PROCESSING' FOR UPDATE
   ), consumed AS (
     UPDATE inventory_reservations r SET status='CONSUMED' FROM owned
     WHERE r.order_id=owned.id AND r.status='HELD' RETURNING r.order_id
   ), done AS (
     UPDATE orders o SET status='CONFIRMED',completed_at=clock_timestamp(),updated_at=clock_timestamp()
     FROM consumed c WHERE o.id=c.order_id RETURNING o.id
   ), payment AS (
     INSERT INTO payment_attempts(order_id,outcome) SELECT id,'CONFIRMED' FROM done RETURNING order_id
   ), marker AS (
     INSERT INTO processed_events(order_id) SELECT order_id FROM payment RETURNING order_id
   )
   SELECT EXISTS(SELECT 1 FROM owned) AS claimed, EXISTS(SELECT 1 FROM marker) AS paid`,
    [id],
  );
  if (result.claimed && !result.paid) throw Error("Missing held reservation");
  return result.paid;
}

export async function processOrder(id: number, attempt = 0): Promise<void> {
  const started = performance.now();
  // The first delivery claims PENDING. Redelivery must also resume PROCESSING after a crash.
  const claimed = await pool.query<Order>(
    `UPDATE orders SET status='PROCESSING', updated_at=now()
     WHERE id=$1 AND status='PENDING'
     RETURNING id,product_id,request_id,quantity,unit_price,status`,
    [id],
  );
  const order =
    claimed.rows[0] ??
    (
      await pool.query<Order>(
        "SELECT id,product_id,request_id,quantity,unit_price,status FROM orders WHERE id=$1",
        [id],
      )
    ).rows[0];
  if (!order) throw new Error("Unknown order");
  if (order.status !== "PROCESSING") {
    deliveries.inc({ result: "duplicate_or_cancelled" });
    return;
  }

  // Never hold a connection or row lock while waiting for payment.
  const outcome = await mockPayment(order, attempt);
  const changed =
    outcome === "CONFIRMED"
      ? await confirm(id)
      : await transaction(async (client) => {
          const locked = await client.query(
            "SELECT status FROM orders WHERE id=$1 FOR UPDATE",
            [id],
          );
          if (locked.rows[0]?.status !== "PROCESSING") return false;
          await client.query(
            "INSERT INTO payment_attempts(order_id,outcome) VALUES($1,$2)",
            [id, outcome],
          );
          await finish(client, id, outcome);
          await client.query(
            "INSERT INTO processed_events(order_id) VALUES($1)",
            [id],
          );
          return true;
        });
  if (!changed) {
    deliveries.inc({ result: "duplicate_or_cancelled" });
    return;
  }
  finalized.inc({ status: outcome });
  processingDuration.observe((performance.now() - started) / 1000);
  deliveries.inc({ result: "finalized" });
  logger.debug(
    { requestId: order.request_id, orderId: id, outcome, attempt },
    "Order finalized",
  );
  if (outcome === "FAILED") {
    await syncStock(order.product_id).catch(() => {
      logger.warn(
        { orderId: id },
        "Released inventory needs cache reconciliation",
      );
    });
  }
}

export async function publishBatch(): Promise<number> {
  return transaction(async (client) => {
    const { rows } = await client.query<{
      id: number;
      order_id: number;
      request_id: string;
    }>(
      `SELECT e.id,e.order_id,o.request_id FROM outbox_events e JOIN orders o ON o.id=e.order_id
       WHERE e.published_at IS NULL AND e.next_attempt_at <= now()
       ORDER BY e.next_attempt_at,e.id LIMIT 128 FOR UPDATE OF e SKIP LOCKED`,
    );
    if (!rows.length) return 0;
    const ids = rows.map((row) => row.id);
    try {
      const session = await broker();
      await Promise.all(
        rows.map((row) =>
          session.send(
            ordersQueue,
            Buffer.from(JSON.stringify({ orderId: row.order_id })),
            row.request_id,
            0,
          ),
        ),
      );
    } catch {
      // Some publishes may have succeeded. Replay the batch and let consumers deduplicate.
      await client.query(
        `UPDATE outbox_events SET attempts=attempts+1,last_error='broker_publish_failed',
         next_attempt_at=clock_timestamp()+interval '1 second' * power(2,least(attempts,5))
         WHERE id=ANY($1::int[])`,
        [ids],
      );
      logger.warn({ count: ids.length }, "Outbox batch deferred");
      return 0;
    }
    await client.query(
      `UPDATE outbox_events SET published_at=clock_timestamp(),attempts=attempts+1,
       last_error=NULL WHERE id=ANY($1::int[])`,
      [ids],
    );
    return ids.length;
  });
}

async function deliver(session: Broker, message: ConsumeMessage) {
  const { properties, content } = message;
  const requestId = properties.correlationId ?? "unknown";
  const header = properties.headers?.attempt;
  const attempt =
    Number.isSafeInteger(header) && header >= 0 ? Number(header) : 0;
  let orderId: number | undefined;
  try {
    const body = JSON.parse(content.toString());
    if (!Number.isSafeInteger(body?.orderId) || body.orderId <= 0)
      throw new Error("Invalid message");
    orderId = body.orderId;
    await processOrder(body.orderId, attempt);
  } catch {
    const retry = orderId !== undefined && attempt < config.maxRetries;
    if (retry) await sleep(Math.min(2000, 100 * 2 ** attempt));
    // Confirm the replacement before acknowledging the original, including dead letters.
    await session.send(
      retry ? ordersQueue : deadQueue,
      content,
      requestId,
      attempt + 1,
    );
    deliveries.inc({ result: retry ? "retry" : "dead_letter" });
    logger.warn(
      { requestId, orderId, attempt, retry },
      "Order delivery failed",
    );
  }
  session.channel.ack(message);
}

let consumer: { channel: ConfirmChannel; tag: string } | undefined;
const inflight = new Set<Promise<void>>();

export async function startConsumer(): Promise<void> {
  const session = await broker();
  const { channel } = session;
  if (consumer?.channel === channel) return;
  await channel.prefetch(config.prefetch);
  const reply = await channel.consume(
    ordersQueue,
    (message) => {
      if (!message) {
        void disconnect(channel);
        return;
      }
      const job = deliver(session, message).catch(async () => {
        logger.warn("Returning unacknowledged orders to RabbitMQ");
        await disconnect(channel);
      });
      inflight.add(job);
      void job.finally(() => inflight.delete(job));
    },
    { noAck: false },
  );
  consumer = { channel, tag: reply.consumerTag };
  logger.info({ prefetch: config.prefetch }, "Order consumer connected");
}

export async function closeMessaging(): Promise<void> {
  if (consumer) {
    const { channel, tag } = consumer;
    consumer = undefined;
    await channel.cancel(tag).catch(() => {});
  }
  await Promise.allSettled(inflight);
  await disconnect();
}

export async function queueDepth(): Promise<number> {
  return (await (await broker()).channel.checkQueue(ordersQueue)).messageCount;
}

export async function deadLetterDepth(): Promise<number> {
  return (await (await broker()).channel.checkQueue(deadQueue)).messageCount;
}
