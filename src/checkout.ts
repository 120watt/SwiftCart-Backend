import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import {
  config,
  pool,
  transaction,
  HttpError,
  logger,
  checkouts,
  checkoutStage,
  reservations,
  redis,
} from "./infra.js";
import { reserve, release, syncStock } from "./reservations.js";
import { enqueue } from "./checkout-batch.js";
import { processOrder } from "./processing.js";
export { syncStock };
type Result = { id: number; status: string; replayed: boolean };
type Prior = {
  id: number;
  status: string;
  product_id: number;
  quantity: number;
  unit_price: number;
};
export function replay(
  row: Prior,
  product: number,
  qty: number,
  price: number,
): Result {
  if (
    row.product_id !== product ||
    row.quantity !== qty ||
    row.unit_price !== price
  )
    throw new HttpError(409, "IDEMPOTENCY_CONFLICT");
  checkouts.inc({ result: "duplicate" });
  return { id: row.id, status: row.status, replayed: true };
}

// Coalesce overlapping retries in this API process, even on the very last unit.
// Database uniqueness remains the authority across restarts and replicas.
const pending = new Map<
  string,
  {
    result: Promise<Result>;
    product: number;
    qty: number;
    price: number;
  }
>();
export async function checkout(
  user: number,
  product: number,
  qty: number,
  price: number,
  key: string,
  requestId: string,
): Promise<Result> {
  const scope = user + ":" + key;
  const running = pending.get(scope);
  if (running) {
    if (
      running.product !== product ||
      running.qty !== qty ||
      running.price !== price
    ) {
      // A conflicting request can itself be a failed replay. Its failure
      // cannot tell us which payload (if any) owns the durable key.
      try {
        await running.result;
      } catch {
        return checkout(user, product, qty, price, key, requestId);
      }
      throw new HttpError(409, "IDEMPOTENCY_CONFLICT");
    }
    const order = await running.result;
    checkouts.inc({ result: "duplicate" });
    return { ...order, replayed: true };
  }
  const task = accept(user, product, qty, price, key, requestId);
  pending.set(scope, { result: task, product, qty, price });
  try {
    return await task;
  } finally {
    pending.delete(scope);
  }
}
async function accept(
  user: number,
  product: number,
  qty: number,
  price: number,
  key: string,
  requestId: string,
): Promise<Result> {
  if (!Number.isInteger(qty) || qty < 1 || qty > 100)
    throw new HttpError(400, "INVALID_QUANTITY");
  const id = randomUUID();
  const useRedis = config.admission === "redis";
  const priorSql =
    "SELECT id,status,product_id,quantity,unit_price FROM orders WHERE user_id=$1 AND idempotency_key=$2";
  const endLookup = checkoutStage.startTimer({ stage: "lookup" });
  const prior = (await pool.query<Prior>(priorSql, [user, key])).rows[0];
  endLookup();
  if (prior) return replay(prior, product, qty, price);
  const endReserve = checkoutStage.startTimer({ stage: "admission" });
  const admitted = !useRedis || (await reserve(product, id, qty));
  endReserve();
  if (!admitted) {
    checkouts.inc({ result: "stock_rejected" });
    throw new HttpError(409, "OUT_OF_STOCK");
  }
  let snapshot: { available: number; revision: string } | undefined;
  let result: Result;
  try {
    if (useRedis && config.processing === "async" && config.batchSize > 1) {
      const orderId = await enqueue(product, price, {
        user_id: user,
        idempotency_key: key,
        request_id: requestId,
        quantity: qty,
        hold: id,
      });
      if (orderId !== undefined) {
        checkouts.inc({ result: "accepted" });
        reservations.inc({ mode: config.admission });
        return { id: orderId, status: "PENDING", replayed: false };
      }
    }
    result = await transaction(async (c) => {
      // Pass each write's RETURNING rows to the next. A conflict produces no
      // candidate, and a failed debit produces no reservation or outbox event.
      const order = (
        await c.query(
          `WITH candidate AS (
             INSERT INTO orders (user_id,product_id,quantity,unit_price,idempotency_key,request_id)
             SELECT $1,id,$3,price,$5,$6 FROM products WHERE id=$2 AND price=$4
             ON CONFLICT (user_id,idempotency_key) DO NOTHING
             RETURNING id, status, product_id, quantity
           ), debit AS (
             UPDATE inventory i SET available=i.available-c.quantity, revision=i.revision+1
             FROM candidate c
             WHERE i.product_id=c.product_id AND i.available>=c.quantity
             RETURNING c.id AS order_id, i.available, i.revision
           ), reserved AS (
             INSERT INTO inventory_reservations(id,order_id)
             SELECT $7,order_id FROM debit
           ), event AS (
             INSERT INTO outbox_events(order_id)
             SELECT order_id FROM debit WHERE $8::boolean
           )
           SELECT c.id,c.status,d.available,d.revision
           FROM candidate c LEFT JOIN debit d ON c.id=d.order_id`,
          [
            user,
            product,
            qty,
            price,
            key,
            requestId,
            id,
            config.processing === "async",
          ],
        )
      ).rows[0];
      if (!order) {
        const found = (await c.query<Prior>(priorSql, [user, key])).rows[0];
        if (found) return replay(found, product, qty, price);
        if (
          !(await c.query("SELECT 1 FROM products WHERE id=$1", [product]))
            .rowCount
        )
          throw new HttpError(404, "PRODUCT_NOT_FOUND");
        throw new HttpError(409, "PRICE_CHANGED");
      }
      if (order.available === null) {
        checkouts.inc({ result: "stock_rejected" });
        throw new HttpError(409, "OUT_OF_STOCK");
      }
      snapshot = { available: order.available, revision: order.revision };
      return { id: order.id, status: order.status, replayed: false };
    });
  } catch (error) {
    // A lost COMMIT response is ambiguous. Never blindly credit the SQL balance.
    if (useRedis)
      await release(product, id).catch(() =>
        logger.warn({ requestId }, "Hold will expire"),
      );
    throw error;
  }
  const update = useRedis
    ? snapshot
      ? syncStock(product, id, snapshot)
      : release(product, id)
    : redis.del("product:" + product);
  await update.catch(() =>
    logger.warn({ requestId }, "Cache needs reconciliation"),
  );
  if (!result.replayed) {
    checkouts.inc({ result: "accepted" });
    reservations.inc({ mode: config.admission });
    if (config.processing === "sync") {
      await processOrder(result.id);
      result.status = (
        await pool.query("SELECT status FROM orders WHERE id=$1", [result.id])
      ).rows[0].status;
    }
  }
  return result;
}

// Call only inside the transaction that holds the order lock.
export async function finish(
  c: PoolClient,
  id: number,
  status: "CONFIRMED" | "FAILED" | "CANCELLED",
) {
  const order = (
    await c.query(
      `UPDATE orders SET status=$2,completed_at=clock_timestamp(),updated_at=clock_timestamp()
 WHERE id=$1 RETURNING quantity,product_id`,
      [id, status],
    )
  ).rows[0];
  const hold = await c.query(
    "UPDATE inventory_reservations SET status=$2 WHERE order_id=$1 AND status='HELD'",
    [id, status === "CONFIRMED" ? "CONSUMED" : "RELEASED"],
  );
  if (!hold.rowCount) throw new Error("Missing held reservation");
  if (status !== "CONFIRMED")
    await c.query(
      "UPDATE inventory SET available=available+$2,revision=revision+1 WHERE product_id=$1",
      [order.product_id, order.quantity],
    );
}
export async function cancel(user: number, id: number) {
  const product = await transaction(async (c) => {
    const order = (
      await c.query(
        "SELECT status,product_id FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE",
        [id, user],
      )
    ).rows[0];
    if (!order) throw new HttpError(404, "ORDER_NOT_FOUND");
    if (order.status !== "PENDING")
      throw new HttpError(409, "ORDER_NOT_PENDING");
    await finish(c, id, "CANCELLED");
    return order.product_id;
  });
  await syncStock(product).catch(() =>
    logger.warn({ id }, "Cancelled order needs cache refresh"),
  );
}
export async function restock(product: number, quantity: number) {
  if (!Number.isInteger(quantity) || quantity < 1)
    throw new HttpError(400, "INVALID_QUANTITY");
  const updated = await pool.query(
    "UPDATE inventory SET total=total+$2,available=available+$2,revision=revision+1 WHERE product_id=$1",
    [product, quantity],
  );
  if (!updated.rowCount) throw new HttpError(404, "PRODUCT_NOT_FOUND");
  await syncStock(product).catch(() =>
    logger.warn({ product }, "Restock needs cache refresh"),
  );
}
