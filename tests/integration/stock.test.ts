import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { test, expect } from "vitest";
import { checkout, cancel } from "../../src/checkout.js";
import { config, pool, transaction, redis } from "../../src/infra.js";
import { reserve, release, syncStock } from "../../src/reservations.js";
import { reconcile } from "../../src/reconcile.js";

test("a dropped checked-out connection aborts only its own transaction", async () => {
  await expect(
    transaction(async (client) => {
      expect(client.listenerCount("error")).toBeGreaterThan(0);
      // PostgreSQL closes this test transaction between queries. No other
      // connection, service or server setting is changed.
      await client.query(
        "SET LOCAL idle_in_transaction_session_timeout = '100ms'",
      );
      await wait(450);
      await client.query("SELECT 1");
    }),
  ).rejects.toThrow(/connection|client|queryable/i);
  expect((await pool.query("SELECT 1 AS ok")).rows[0].ok).toBe(1);
});

test("rollback retains the original balance and invalid state transitions are rejected", async () => {
  const get = async () =>
    (await pool.query("SELECT available FROM inventory WHERE product_id=2"))
      .rows[0].available;
  const before = await get();
  await expect(
    transaction(async (c) => {
      await c.query(
        "UPDATE inventory SET available=available-1 WHERE product_id=2",
      );
      await c.query("UPDATE inventory SET available=-1 WHERE product_id=2");
    }),
  ).rejects.toMatchObject({ code: "23514" });
  expect(await get()).toBe(before);
  const { id } = await checkout(2, 2, 1, 10000, randomUUID(), randomUUID());
  await expect(
    pool.query(
      "UPDATE orders SET status='CONFIRMED',completed_at=now() WHERE id=$1",
      [id],
    ),
  ).rejects.toThrow(/invalid order transition/);
  await cancel(2, id);
  expect(await get()).toBe(before);
});

test("Lua rejects invalid units, recovers abandoned holds, rebuilds after key loss", async () => {
  const id = randomUUID();
  await syncStock(2);
  const previous = config.reservationMs;
  try {
    config.reservationMs = 25;
    await expect(reserve(2, id, -1)).rejects.toThrow("INVALID_QUANTITY");
    expect(await reserve(2, id, 1)).toBe(true);
    expect(await reserve(2, id, 1)).toBe(true);
    expect(await redis.hget("stock:2", "held")).toBe("1");
    await wait(40);
    expect((await reconcile(120, 2)).expired).toBeGreaterThanOrEqual(1);
    expect(await redis.hget("stock:2", "held")).toBe("0");
    await redis.del("stock:2");
    expect(await reserve(2, id, 1)).toBe(true);
    await redis.del("expires:2");
    await syncStock(2);
    expect(await redis.hexists("stock:2", id)).toBe(0);
    expect(await reserve(2, id, 1)).toBe(true);
    await release(2, id);
    expect(await redis.hget("stock:2", "held")).toBe("0");
  } finally {
    config.reservationMs = previous;
  }
});

test("lost event for an old accepted order becomes publishable again", async () => {
  const { id } = await checkout(2, 2, 1, 10000, randomUUID(), randomUUID());
  await pool.query(
    "UPDATE orders SET updated_at=now()-interval '10 minutes' WHERE id=$1",
    [id],
  );
  await pool.query(
    "UPDATE outbox_events SET published_at=now()-interval '9 minutes' WHERE order_id=$1",
    [id],
  );
  expect((await reconcile(120, 2)).requeued).toBeGreaterThan(0);
  expect(
    (
      await pool.query(
        "SELECT published_at FROM outbox_events WHERE order_id=$1",
        [id],
      )
    ).rows[0].published_at,
  ).toBeNull();
  await cancel(2, id);
});
