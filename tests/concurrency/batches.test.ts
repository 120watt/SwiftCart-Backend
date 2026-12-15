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
