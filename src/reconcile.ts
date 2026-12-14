import { pool } from "./infra.js";
import { syncStock } from "./reservations.js";

// Rebuild the projection and repair delivery. Never infer a payment or mutate a
// suspicious PostgreSQL stock count automatically. Surface discrepancies for review.
export async function reconcile(ageSeconds = 120, product?: number) {
  const {
    rows: [audit],
  } = await pool.query(
    `
 WITH sales AS (
 SELECT product_id,sum(quantity) AS allocated FROM orders
 WHERE status IN ('CONFIRMED','PENDING','PROCESSING') GROUP BY product_id
 ), anomalies AS (
 SELECT i.product_id FROM inventory i LEFT JOIN sales USING(product_id)
 WHERE i.total-i.available<>coalesce(sales.allocated,0)
 )
 SELECT (SELECT count(*)::int FROM anomalies) AS inventory_mismatches,
 (SELECT count(*)::int FROM orders o LEFT JOIN inventory_reservations r ON o.id=r.order_id
 WHERE r.status IS DISTINCT FROM CASE WHEN o.status='CONFIRMED' THEN 'CONSUMED'
 WHEN o.status IN ('CANCELLED','FAILED') THEN 'RELEASED' ELSE 'HELD' END) AS reservation_mismatches,
 (SELECT count(*)::int FROM orders WHERE completed_at IS NULL) AS unresolved,
 (SELECT count(*)::int FROM outbox_events WHERE published_at IS NULL AND created_at < now()-$1*interval '1 second') AS stale_outbox,
 (SELECT count(*)::int FROM outbox_events WHERE attempts>1) AS repeated_publications,
 (SELECT count(*)::int FROM orders o LEFT JOIN payment_attempts p ON o.id=p.order_id LEFT JOIN processed_events e ON o.id=e.order_id
 WHERE o.status IN ('CONFIRMED','FAILED') AND (e.order_id IS NULL OR p.outcome IS DISTINCT FROM o.status)) AS payment_mismatches
 `,
    [ageSeconds],
  );
  const replay = await pool.query(
    `INSERT INTO outbox_events(order_id)
 SELECT id FROM orders WHERE status IN ('PENDING','PROCESSING') AND updated_at<now()-$1*interval '1 second'
 ON CONFLICT (order_id) DO UPDATE SET published_at=NULL,next_attempt_at=now()
 WHERE coalesce(outbox_events.published_at,outbox_events.created_at)<now()-$1*interval '1 second'
 AND (outbox_events.published_at IS NOT NULL OR outbox_events.next_attempt_at>now())`,
    [ageSeconds],
  );
  const { rows } = await pool.query(
    "SELECT product_id,available,revision FROM inventory WHERE $1::int IS NULL OR product_id=$1",
    [product],
  );
  let expired = 0;
  for (let i = 0; i < rows.length; i += 32) {
    const counts = await Promise.all(
      rows.slice(i, i + 32).map(async (row) => {
        let n = 0,
          more;
        do {
          more = await syncStock(row.product_id, "", row);
          n += more;
        } while (more === 256);
        return n;
      }),
    );
    expired += counts.reduce((a, b) => a + b, 0);
  }
  return {
    ...audit,
    requeued: replay.rowCount,
    refreshed: rows.length,
    expired,
  };
}
