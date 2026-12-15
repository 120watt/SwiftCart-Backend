-- Run after drain with psql -X -U swiftcart -At -v ON_ERROR_STOP=1.
-- One read-only snapshot. No inventory refresh, repair or requeue.
WITH sold AS (
  SELECT product_id, sum(quantity) AS units FROM orders
  WHERE status IN ('PENDING','PROCESSING','CONFIRMED') GROUP BY product_id
), inventory_errors AS (
  SELECT p.id FROM products p LEFT JOIN inventory i ON i.product_id=p.id
  LEFT JOIN sold s ON s.product_id=p.id
  WHERE i.product_id IS NULL OR i.available<0 OR i.total-i.available<>coalesce(s.units,0)
), duplicates AS (
  SELECT user_id,idempotency_key FROM orders GROUP BY user_id,idempotency_key HAVING count(*)>1
), audit AS (
  SELECT count(*) AS orders,
    count(*) FILTER (WHERE o.status='CONFIRMED') AS confirmed,
    count(*) FILTER (WHERE o.completed_at IS NULL OR o.status IN ('PENDING','PROCESSING')) AS unresolved,
    count(*) FILTER (WHERE r.status IS DISTINCT FROM CASE WHEN o.status='CONFIRMED' THEN 'CONSUMED'
      WHEN o.status IN ('CANCELLED','FAILED') THEN 'RELEASED' ELSE 'HELD' END) AS reservation_errors,
    count(*) FILTER (WHERE CASE WHEN o.status IN ('CONFIRMED','FAILED')
      THEN a.outcome IS DISTINCT FROM o.status OR e.order_id IS NULL
      ELSE a.order_id IS NOT NULL OR e.order_id IS NOT NULL END) AS payment_or_marker_errors,
    (SELECT count(*) FROM inventory_errors) AS inventory_errors,
    (SELECT count(*) FROM duplicates) AS duplicate_keys,
    (SELECT count(*) FROM outbox_events WHERE published_at IS NULL) AS unpublished
  FROM orders o LEFT JOIN inventory_reservations r ON r.order_id=o.id
  LEFT JOIN payment_attempts a ON a.order_id=o.id LEFT JOIN processed_events e ON e.order_id=o.id
)
SELECT row_to_json(audit) FROM audit;
