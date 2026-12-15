import bcrypt from "bcryptjs";
import { z } from "zod";
import { transaction, closeInfra } from "../src/infra.js";
const big = process.argv.includes("--large");
const count = (n: number, max: number, min = 1) =>
  z.coerce.number().int().min(min).max(max).default(n);
const { CUSTOMERS, PRODUCTS, HISTORY, STOCK, SEED, SEED_PASSWORD } = z
  .object({
    CUSTOMERS: count(big ? 10000 : 100, 100000, 10),
    PRODUCTS: count(big ? 1000 : 20, 10000, 6),
    HISTORY: count(big ? 20000 : 50, 500000, 0),
    STOCK: count(1000000, 100000000),
    SEED: count(2027, 1000000),
    SEED_PASSWORD: z.string().min(12).max(72),
  })
  .parse(process.env);
try {
  const hash = await bcrypt.hash(SEED_PASSWORD, 12);
  await transaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(4102027)");
    const existing = await c.query(
      "SELECT 1 FROM users UNION ALL SELECT 1 FROM products LIMIT 1",
    );
    if (existing.rowCount) {
      console.log(
        "Skipping seed on a populated database. Use a fresh database to change dataset size.",
      );
      return;
    }
    // Reserve the same customer and product IDs across fresh installations. Never reset live stock.
    await c.query(
      `INSERT INTO users(id,email,password_hash,role)
 SELECT i,'user'||i||'@example.test',$2,CASE WHEN i=1 THEN 'admin' ELSE 'customer' END
 FROM generate_series(1,$1::integer) i ON CONFLICT DO NOTHING`,
      [CUSTOMERS, hash],
    );
    await c.query(
      `INSERT INTO products(id,name,category,price)
 SELECT i,CASE WHEN i<=5 THEN 'Flash ' ELSE 'Product ' END||i,
 (ARRAY['books','electronics','home','apparel','sports'])[1+i%5],
 CASE WHEN i<=5 THEN 10000 ELSE 500+(i*79+$2::int)%100000 END
 FROM generate_series(1,$1::int) i ON CONFLICT DO NOTHING`,
      [PRODUCTS, SEED],
    );
    await c.query(
      `INSERT INTO inventory(product_id,total,available)
 SELECT id, qty, qty FROM (SELECT id,CASE WHEN id=1 THEN 100 ELSE $1::int END qty FROM products) p
 ON CONFLICT DO NOTHING`,
      [STOCK],
    );
    for (const table of ["users", "products"])
      await c.query(
        `SELECT setval(pg_get_serial_sequence('${table}','id'),(SELECT max(id) FROM ${table}))`,
      );
    // Sales predate the opening stock snapshot. Include them in lifetime received units.
    await c.query(
      `WITH historical AS (
 SELECT i, 2+((i*17+$4::int)%($2::int-1)) uid, 6+((i*31+$4::int)%($3::int-5)) pid,
 '2025-01-01'::timestamptz + i * interval '1 minute' ts
 FROM generate_series(1,$1::int) i
 ), inserted AS (
 INSERT INTO orders(user_id,product_id,quantity,unit_price,status,idempotency_key,request_id,created_at,updated_at,completed_at)
 SELECT uid,pid,1,price,'CONFIRMED','seed-'||i,'seed-'||i,ts,ts,ts FROM historical JOIN products ON id=pid
 ON CONFLICT DO NOTHING RETURNING id,product_id
 ), reservations AS (
 INSERT INTO inventory_reservations(id,order_id,status) SELECT md5('history-'||id)::uuid,id,'CONSUMED' FROM inserted
 ), payments AS (
 INSERT INTO payment_attempts(order_id,outcome) SELECT id,'CONFIRMED' FROM inserted
 ), markers AS (
 INSERT INTO processed_events(order_id) SELECT id FROM inserted
 )
 UPDATE inventory SET total=total+units FROM (SELECT product_id pid,count(*) units FROM inserted GROUP BY product_id) i
 WHERE product_id=pid`,
      [HISTORY, CUSTOMERS, PRODUCTS, SEED],
    );
    console.log({
      SEED,
      STOCK,
      ...(
        await c.query(`SELECT (SELECT count(*) FROM users) users,(SELECT count(*) FROM products) products,
 (SELECT count(*) FROM orders WHERE request_id LIKE 'seed-%') historical_orders,(SELECT available FROM inventory WHERE product_id=1) flash_available`)
      ).rows[0],
    });
  });
} finally {
  await closeInfra();
}
