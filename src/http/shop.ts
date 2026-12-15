import { Router } from "express";
import { z } from "zod";
import { cancel, checkout, restock } from "../checkout.js";
import { cacheReads, config, HttpError, pool, redis } from "../infra.js";
import { authenticate, requireAdmin } from "./auth.js";

const positiveInt = z.int().positive().max(2147483647);
const pathId = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .transform(Number)
  .pipe(positiveInt);
const pagination = z.strictObject({
  page: pathId.pipe(z.int().max(10000)).default(1),
  limit: pathId.pipe(z.int().max(100)).default(20),
});
const filter = z.string().trim().min(1).max(100).optional();
const productSearch = pagination.extend({ category: filter, q: filter });
const adjustment = z.strictObject({ quantity: positiveInt.max(100) });
const item = adjustment.extend({ productId: positiveInt });
const purchase = item.extend({ expectedPrice: positiveInt });
const idempotencyKey = z.string().regex(/^[!-~]{1,128}$/);
const productFields = `SELECT p.id, p.name, p.category, p.price, i.available
  FROM products p JOIN inventory i ON i.product_id = p.id`;
const orderFields = `SELECT id, product_id AS "productId", quantity, unit_price AS "unitPrice",
  status, created_at AS "createdAt", completed_at AS "completedAt" FROM orders`;

export const shop = Router();

shop.get("/products", async (req, res) => {
  const { page, limit, category, q } = productSearch.parse(req.query);
  const { rows } = await pool.query(
    `${productFields}
     WHERE ($1::text IS NULL OR p.category = $1)
       AND ($2::text IS NULL OR strpos(lower(p.name), lower($2)) > 0)
     ORDER BY p.id LIMIT $3 OFFSET $4`,
    [category, q, limit, (page - 1) * limit],
  );
  res.json({ items: rows, page, limit });
});

shop.get("/products/:id", async (req, res) => {
  const id = pathId.parse(req.params.id);
  const key = `product:${id}`;
  const cached = config.cache ? await redis.get(key).catch(() => null) : null;
  if (cached) {
    cacheReads.inc({ result: "hit" });
    res.type("json").send(cached);
    return;
  }
  cacheReads.inc({ result: config.cache ? "miss" : "bypass" });
  const {
    rows: [product],
  } = await pool.query(`${productFields} WHERE p.id = $1`, [id]);
  if (!product) throw new HttpError(404, "PRODUCT_NOT_FOUND");
  // Stock here is indicative. Checkout rechecks both price and inventory.
  if (config.cache)
    await redis.set(key, JSON.stringify(product), "EX", 5).catch(() => null);
  res.json(product);
});

shop.use(authenticate);

shop.post("/admin/products/:id/restock", requireAdmin, async (req, res) => {
  const { quantity } = z
    .strictObject({ quantity: positiveInt.max(1000000) })
    .parse(req.body);
  await restock(pathId.parse(req.params.id), quantity);
  res.sendStatus(204);
});

shop.get("/cart", async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT c.product_id AS "productId", p.name, p.price, c.quantity
     FROM cart_items c JOIN products p ON p.id = c.product_id
     WHERE c.user_id = $1 ORDER BY c.product_id`,
    [res.locals.userId],
  );
  const items = rows.map((row) => ({
    ...row,
    subtotal: row.price * row.quantity,
  }));
  const total = items.reduce((sum, row) => sum + row.subtotal, 0);
  if (!Number.isSafeInteger(total))
    throw new HttpError(409, "CART_TOTAL_TOO_LARGE");
  res.json({ items, total });
});

shop.post("/cart/items", async (req, res) => {
  const { productId, quantity } = item.parse(req.body);
  // The upsert locks the existing row, so concurrent adds cannot lose an increment.
  const {
    rows: [line],
  } = await pool
    .query(
      `INSERT INTO cart_items (user_id, product_id, quantity) VALUES ($1, $2, $3)
     ON CONFLICT (user_id, product_id) DO UPDATE
       SET quantity = cart_items.quantity + excluded.quantity
       WHERE cart_items.quantity + excluded.quantity <= 100
     RETURNING product_id AS "productId", quantity`,
      [res.locals.userId, productId, quantity],
    )
    .catch((error) => {
      if (error.code === "23503") throw new HttpError(404, "PRODUCT_NOT_FOUND");
      throw error;
    });
  if (!line) throw new HttpError(409, "CART_LIMIT");
  res.json(line);
});

shop.patch("/cart/items/:id", async (req, res) => {
  const { quantity } = adjustment.parse(req.body);
  const {
    rows: [line],
  } = await pool.query(
    `UPDATE cart_items SET quantity = $3 WHERE user_id = $1 AND product_id = $2
     RETURNING product_id AS "productId", quantity`,
    [res.locals.userId, pathId.parse(req.params.id), quantity],
  );
  if (!line) throw new HttpError(404, "ITEM_NOT_FOUND");
  res.json(line);
});

shop.delete("/cart/items/:id", async (req, res) => {
  const result = await pool.query(
    "DELETE FROM cart_items WHERE user_id = $1 AND product_id = $2",
    [res.locals.userId, pathId.parse(req.params.id)],
  );
  if (!result.rowCount) throw new HttpError(404, "ITEM_NOT_FOUND");
  res.sendStatus(204);
});

shop.post("/checkout", async (req, res) => {
  const { productId, quantity, expectedPrice } = purchase.parse(req.body);
  const key = idempotencyKey.parse(req.get("Idempotency-Key"));
  const result = await checkout(
    res.locals.userId,
    productId,
    quantity,
    expectedPrice,
    key,
    res.locals.requestId,
  );
  res.status(202).json(result);
});

shop.get("/orders", async (req, res) => {
  const { page, limit } = pagination.parse(req.query);
  const { rows } = await pool.query(
    `${orderFields} WHERE user_id = $1 ORDER BY id DESC LIMIT $2 OFFSET $3`,
    [res.locals.userId, limit, (page - 1) * limit],
  );
  res.json({ items: rows, page, limit });
});

shop.get("/orders/:id", async (req, res) => {
  const {
    rows: [order],
  } = await pool.query(`${orderFields} WHERE user_id = $1 AND id = $2`, [
    res.locals.userId,
    pathId.parse(req.params.id),
  ]);
  if (!order) throw new HttpError(404, "ORDER_NOT_FOUND");
  res.json(order);
});

shop.post("/orders/:id/cancel", async (req, res) => {
  await cancel(res.locals.userId, pathId.parse(req.params.id));
  res.sendStatus(204);
});
