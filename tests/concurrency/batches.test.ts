import { enqueue } from "../../src/checkout-batch.js";
import { reserve } from "../../src/reservations.js";
import { checkoutBatches } from "../../src/infra.js";
import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { checkout, cancel, syncStock } from "../../src/checkout.js";
import { config, pool, redis } from "../../src/infra.js";

async function product(stock: number) {
  const {
    rows: [{ id }],
  } = await pool.query(
    "INSERT INTO products(name,category,price) VALUES('Batch fixture','test',10000) RETURNING id",
  );
  await pool.query(
    "INSERT INTO inventory(product_id,total,available) VALUES($1,$2,$2)",
    [id, stock],
  );
  await syncStock(id);
  return id as number;
}
test("a busy SKU keeps the right user, request, quantity, price and reservation for each order", async () => {
  const id = await product(1000);
  const runId = randomUUID();
  const requests = Array.from({ length: 80 }, (_, i) => ({
    user: 2 + (i % 8),
    qty: 1 + (i % 3),
    key: runId + "-shared-" + Math.floor(i / 8),
    request: randomUUID(),
  }));
  const results = await Promise.all(
    requests.map((x) => checkout(x.user, id, x.qty, 10000, x.key, x.request)),
  );
  const { rows } = await pool.query(
    `SELECT o.id,o.user_id,o.quantity,o.idempotency_key,o.request_id,o.unit_price,r.status
 FROM orders o JOIN inventory_reservations r ON r.order_id=o.id JOIN outbox_events e ON e.order_id=o.id WHERE o.product_id=$1`,
    [id],
  );
  expect(rows).toHaveLength(requests.length);
  requests.forEach((x, i) =>
    expect(rows.find((row) => row.id === results[i].id)).toMatchObject({
      user_id: x.user,
      quantity: x.qty,
      idempotency_key: x.key,
      request_id: x.request,
      unit_price: 10000,
      status: "HELD",
    }),
  );
  const left = 1000 - requests.reduce((n, x) => n + x.qty, 0);
  expect(await redis.hmget("stock:" + id, "held", "stock", "rev")).toEqual([
    "0",
    String(left),
    "80",
  ]);
  await Promise.all(requests.map((x, i) => cancel(x.user, results[i].id)));
  expect(await redis.hget("stock:" + id, "stock")).toBe("1000");
});
test("a stale optimistic projection cannot commit partial debits or unbacked orders", async () => {
  const id = await product(3);
  const original = config.batchSize;
  config.batchSize = 32;
  try {
    await redis.hset("stock:" + id, "stock", "1000");
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, () =>
        checkout(2, id, 1, 10000, randomUUID(), randomUUID()),
      ),
    );
    for (const r of results)
      if (r.status === "rejected") expect(r.reason.code).toBe("OUT_OF_STOCK");
    const { rows } = await pool.query(
      "SELECT id FROM orders WHERE product_id=$1",
      [id],
    );
    expect(rows).toHaveLength(3);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(3);
    expect(await redis.zcard("expires:" + id)).toBe(0);
    for (const { id: order } of rows) await cancel(2, order);
  } finally {
    config.batchSize = original;
  }
});

test("a full batch of 128 follows the first commit and preserves keys and quantities", async () => {
  const prior = config.batchSize;
  if (process.env.CHECKOUT_BATCH_SIZE)
    expect(prior).toBe(Number(process.env.CHECKOUT_BATCH_SIZE));
  config.batchSize = 128;
  try {
    const id = await product(500);
    const jobs = Array.from({ length: 129 }, (_, i) => ({
      user_id: 2 + (i % 8),
      quantity: 1 + (i % 3),
      request_id: randomUUID(),
      idempotency_key: randomUUID(),
      hold: randomUUID(),
    }));
    const committed = async () =>
      (await checkoutBatches.get()).values.find(
        (x) => x.labels.result === "committed",
      )?.value ?? 0;
    const before = await committed();
    expect(
      (
        await Promise.all(jobs.map((j) => reserve(id, j.hold, j.quantity)))
      ).every(Boolean),
    ).toBe(true);
    const ids = await Promise.all(jobs.map((j) => enqueue(id, 10000, j)));
    expect((await committed()) - before).toBe(2);
    expect(new Set(ids).size).toBe(129);
    expect(await redis.hmget("stock:" + id, "held", "stock", "rev")).toEqual([
      "0",
      "242",
      "129",
    ]);
    const last = jobs.at(-1)!;
    await expect(
      checkout(
        last.user_id,
        id,
        last.quantity,
        10000,
        last.idempotency_key,
        randomUUID(),
      ),
    ).resolves.toMatchObject({ id: ids.at(-1), replayed: true });
    await expect(
      checkout(2, id, 1, 9999, randomUUID(), randomUUID()),
    ).rejects.toThrow("PRICE_CHANGED");
    await Promise.all(ids.map((order, i) => cancel(jobs[i].user_id, order!)));
    expect(
      (
        await pool.query(
          "SELECT available FROM inventory WHERE product_id=$1",
          [id],
        )
      ).rows[0].available,
    ).toBe(500);
  } finally {
    config.batchSize = prior;
  }
});
