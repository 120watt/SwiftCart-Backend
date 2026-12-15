import { randomUUID } from "node:crypto";
import { expect, test, vi, afterAll } from "vitest";
import { checkout, cancel } from "../../src/checkout.js";
import { pool, config, redis } from "../../src/infra.js";
import {
  closeMessaging,
  publishBatch,
  startConsumer,
} from "../../src/processing.js";
import { reconcile } from "../../src/reconcile.js";

afterAll(closeMessaging);
async function product(stock: number) {
  const {
    rows: [{ id }],
  } = await pool.query(
    "INSERT INTO products(name,category,price) VALUES('Fixture','test',10000) RETURNING id",
  );
  await pool.query(
    "INSERT INTO inventory(product_id,total,available) VALUES($1,$2,$2)",
    [id, stock],
  );
  return id as number;
}
test("retries on the final unit converge, a changed payload conflicts", async () => {
  const id = await product(1),
    key = randomUUID();
  const buy = (n: number) => checkout(2, id, n, 10000, key, randomUUID());
  const results = await Promise.all(Array.from({ length: 20 }, () => buy(1)));
  expect(new Set(results.map((r) => r.id)).size).toBe(1);
  expect(results.filter((r) => !r.replayed)).toHaveLength(1);
  await expect(buy(2)).rejects.toThrow("IDEMPOTENCY_CONFLICT");
  await cancel(2, results[0].id);
});

test("an overlapping conflicting replay cannot reject the original payload", async () => {
  const id = await product(1);
  const key = randomUUID();
  const buy = (quantity: number) =>
    checkout(2, id, quantity, 10000, key, randomUUID());
  const first = await buy(1);
  const [conflict, replay] = await Promise.allSettled([buy(2), buy(1)]);
  expect(conflict).toMatchObject({
    status: "rejected",
    reason: { code: "IDEMPOTENCY_CONFLICT" },
  });
  expect(replay).toMatchObject({
    status: "fulfilled",
    value: { id: first.id, replayed: true },
  });
  await cancel(2, first.id);
});

test.each(["redis", "postgres", "redis"] as const)(
  "100 units and 1,000 competing attempts via %s",
  async (mode) => {
    config.admission = mode;
    const id = await product(100);
    const accepted = new Set<number>();
    let rejected = 0;
    // Bounded concurrency prevents the test client from starving the shared SQL pool.
    for (let wave = 0; wave < 10; wave++) {
      await Promise.all(
        Array.from({ length: 100 }, async (_, i) => {
          try {
            accepted.add(
              (
                await checkout(
                  2 + (i % 8),
                  id,
                  1,
                  10000,
                  randomUUID(),
                  randomUUID(),
                )
              ).id,
            );
          } catch (e) {
            expect(e).toMatchObject({ code: "OUT_OF_STOCK" });
            rejected++;
          }
        }),
      );
    }
    expect(accepted.size).toBe(100);
    expect(rejected).toBe(900);
    await startConsumer();
    while (await publishBatch()) {
      /* drain the durable backlog */
    }
    const counts = async () =>
      (
        await pool.query(
          `SELECT count(*)::int AS orders,count(DISTINCT (user_id,idempotency_key))::int AS keys,
 count(*) FILTER(WHERE o.status='CONFIRMED')::int AS confirmed,count(*) FILTER(WHERE r.status='HELD')::int AS held,
 array_agg(o.id ORDER BY o.id) ids FROM orders o JOIN inventory_reservations r ON r.order_id=o.id WHERE product_id=$1`,
          [id],
        )
      ).rows[0];
    await vi.waitFor(async () => expect((await counts()).confirmed).toBe(100), {
      timeout: 15000,
    });
    const audit = await reconcile(120, id),
      { ids, ...summary } = await counts();
    expect(new Set(ids)).toEqual(accepted);
    expect(summary).toEqual({
      orders: 100,
      confirmed: 100,
      keys: 100,
      held: 0,
    });
    expect(audit.inventory_mismatches).toBe(0);
    const remaining = (
      await pool.query("SELECT available FROM inventory WHERE product_id=$1", [
        id,
      ])
    ).rows[0].available;
    expect(remaining).toBe(0);
    expect(await redis.zcard("expires:" + id)).toBe(0);
    console.log(
      JSON.stringify({
        mode,
        attempts: 1000,
        initial: 100,
        accepted: accepted.size,
        rejected,
        remaining,
        ...summary,
        expired: audit.expired,
        missing: 0,
      }),
    );
  },
);
