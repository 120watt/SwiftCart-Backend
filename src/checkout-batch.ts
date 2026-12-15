import {
  config,
  transaction,
  HttpError,
  checkoutBatches,
  checkoutStage,
  logger,
} from "./infra.js";
import { syncStock } from "./reservations.js";

type Intent = {
  user_id: number;
  idempotency_key: string;
  quantity: number;
  request_id: string;
  hold: string;
};
type Job = {
  input: Intent;
  entered: number;
  deadline: number;
  resolve: (id: number | undefined) => void;
  reject: (reason: unknown) => void;
};
class Split extends Error {}
const queues = new Map<string, Job[]>();

// Coalesce only requests that are already waiting for the same inventory row.
// No timer, no speculative HTTP success. PostgreSQL still arbitrates other processes.
export function enqueue(
  product: number,
  price: number,
  input: Intent,
): Promise<number | undefined> {
  const scope = product + ":" + price;
  return new Promise((resolve, reject) => {
    const job = {
      input,
      resolve,
      reject,
      entered: performance.now(),
      deadline: performance.now() + Math.min(5000, config.reservationMs),
    };
    const queue = queues.get(scope);
    if (queue) {
      if (queue.length >= 16384)
        return reject(new HttpError(503, "CHECKOUT_BUSY"));
      queue.push(job);
      return;
    }
    const jobs = [job];
    queues.set(scope, jobs);
    void flush(scope, jobs, product, price);
  });
}

async function flush(
  scope: string,
  queue: Job[],
  product: number,
  price: number,
) {
  while (queue.length) {
    const now = performance.now();
    const batch = queue.splice(0, config.batchSize).filter((job) => {
      if (job.deadline > now) return true;
      job.reject(new HttpError(503, "CHECKOUT_BUSY"));
      return false;
    });
    if (!batch.length) continue;
    try {
      checkoutStage.observe(
        { stage: "oldest_wait" },
        (now - batch[0].entered) / 1000,
      );
      const endWrite = checkoutStage.startTimer({ stage: "commit" });
      const input = batch.map((j) => j.input);
      const rows = await transaction(async (db) => {
        // Join by the durable key, never by INSERT return order. A partial match
        // (price, stock or concurrent replay) must roll back before individual retry.
        const { rows } = await db.query<{
          idx: number;
          id: number;
          available: number;
          revision: string;
        }>(
          `WITH wanted AS (
          SELECT * FROM jsonb_to_recordset($1::jsonb) AS w(
            idx integer,user_id integer,idempotency_key text,quantity integer,request_id text,hold uuid)
        ), created AS (
          INSERT INTO orders(user_id,product_id,quantity,unit_price,idempotency_key,request_id)
          SELECT w.user_id,p.id,w.quantity,p.price,w.idempotency_key,w.request_id
          FROM wanted w JOIN products p ON p.id=$2 AND p.price=$3
          ORDER BY w.user_id,w.idempotency_key
          ON CONFLICT(user_id,idempotency_key) DO NOTHING
          RETURNING id,user_id,idempotency_key
        ), debit AS (
          UPDATE inventory SET available=available-$4, revision=revision+$5
          WHERE product_id=$2 AND available >= $4 AND (SELECT count(*) FROM created)=$5
          RETURNING available,revision
        ), held AS (
          INSERT INTO inventory_reservations(id,order_id)
          SELECT w.hold,c.id FROM created c JOIN wanted w USING(user_id,idempotency_key)
          CROSS JOIN debit RETURNING order_id
        ), events AS (
          INSERT INTO outbox_events(order_id) SELECT order_id FROM held RETURNING order_id
        )
        SELECT w.idx,c.id,d.available,d.revision FROM created c
        JOIN wanted w USING(user_id,idempotency_key)
        JOIN events e ON e.order_id=c.id CROSS JOIN debit d ORDER BY w.idx`,
          [
            JSON.stringify(input.map((v, idx) => ({ ...v, idx }))),
            product,
            price,
            input.reduce((n, v) => n + v.quantity, 0),
            input.length,
          ],
        );
        if (
          rows.length !== input.length ||
          rows.some((row, i) => row.idx !== i)
        )
          throw new Split();
        return rows;
      });
      endWrite();
      checkoutBatches.inc({ result: "committed" });
      // Remove all holds together so the new stock does not double-count this batch.
      await syncStock(
        product,
        input.map((x) => x.hold),
        rows[0],
      ).catch(() =>
        logger.warn({ product }, "Batch needs cache reconciliation"),
      );
      batch.forEach((job, i) => job.resolve(rows[i].id));
    } catch (error) {
      // Only retry a known rollback. Never turn a lost commit response into a second debit.
      if (error instanceof Split) {
        checkoutBatches.inc({ result: "split" });
        for (const job of batch) job.resolve(undefined);
      } else {
        for (const job of batch) job.reject(error);
      }
    }
  }
  queues.delete(scope);
}
