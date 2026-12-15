import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { PoolClient } from "pg";
import { closeInfra, transaction } from "../src/infra.js";

// Same projection and pagination as GET /api/v1/orders, on one private snapshot.
const feed = `SELECT id, product_id AS "productId", quantity, unit_price AS "unitPrice",
  status, created_at AS "createdAt", completed_at AS "completedAt"
  FROM pg_temp.order_feed WHERE user_id=$1 ORDER BY id DESC LIMIT $2 OFFSET $3`;
const candidate =
  "CREATE INDEX orders_by_user ON pg_temp.order_feed (user_id, id DESC)";
const warmups = 2;
const trials = 5;
type Account = { user_id: number; orders: number };
type Plan = {
  "Execution Time": number;
  "Planning Time": number;
  Plan: { "Local Hit Blocks": number; "Local Read Blocks": number };
};

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

async function run(client: PoolClient, account: Account) {
  const params = [account.user_id, 20, 0];
  const explain = async (): Promise<Plan> => {
    const { rows } = await client.query(
      "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + feed,
      params,
    );
    return rows[0]["QUERY PLAN"][0];
  };
  for (let i = 0; i < warmups; i++) await explain();
  const plans = [];
  for (let i = 0; i < trials; i++) plans.push(await explain());
  const result = await client.query(feed, params);
  return {
    params,
    returned: result.rowCount,
    resultSha256: digest(JSON.stringify(result.rows)),
    executionMs: plans.map((p) => p["Execution Time"]),
    planningMs: plans.map((p) => p["Planning Time"]),
    localHitBlocks: plans.map((p) => p.Plan["Local Hit Blocks"]),
    localReadBlocks: plans.map((p) => p.Plan["Local Read Blocks"]),
    firstPlan: plans[0],
  };
}

async function compare(client: PoolClient) {
  await client.query(
    "CREATE TEMP TABLE order_feed ON COMMIT DROP AS SELECT * FROM public.orders",
  );
  // Keep the other usable indexes in both variants, including the competing user/key path.
  await client.query(`
    CREATE UNIQUE INDEX orders_pkey ON pg_temp.order_feed (id);
    CREATE UNIQUE INDEX orders_user_id_idempotency_key_key ON pg_temp.order_feed (user_id, idempotency_key);
    CREATE INDEX orders_by_product ON pg_temp.order_feed (product_id);
    CREATE INDEX orders_active ON pg_temp.order_feed (updated_at) WHERE status IN ('PROCESSING','PENDING');
    ANALYZE pg_temp.order_feed
  `);
  const { rows } =
    await client.query<Account>(`SELECT user_id, count(*)::int AS orders
    FROM pg_temp.order_feed GROUP BY user_id ORDER BY orders, user_id`);
  if (!rows.length) throw new Error("Seed the local database first");
  const median = rows[Math.floor(rows.length / 2)];
  const busiest = rows[rows.length - 1];
  const measure = async () => ({
    median: await run(client, median),
    busiest: await run(client, busiest),
  });
  const withoutIndex = await measure();
  await client.query(candidate);
  const withIndex = await measure();
  for (const key of ["median", "busiest"] as const) {
    if (withoutIndex[key].resultSha256 !== withIndex[key].resultSha256) {
      throw new Error("Order page changed between variants");
    }
  }
  const {
    rows: [metadata],
  } = await client.query(`SELECT current_setting('server_version') AS postgres,
    current_setting('block_size')::int AS block_bytes,
    pg_relation_size('pg_temp.orders_by_user')::int AS index_bytes,
    count(*)::int AS orders,
    count(*) FILTER (WHERE request_id LIKE 'seed-%')::int AS seeded_orders
    FROM pg_temp.order_feed`);
  return {
    ...metadata,
    customersWithOrders: rows.length,
    median,
    busiest,
    withoutIndex,
    withIndex,
  };
}

try {
  if (
    process.env.DB_HOST &&
    !["127.0.0.1", "localhost"].includes(process.env.DB_HOST)
  ) {
    throw new Error("Run against the local SwiftCart database from the host");
  }
  const startedAt = new Date().toISOString();
  const experiment = await transaction(compare);
  const output = existsSync("benchmarks/results/plans.json")
    ? ".local/plans-" + Date.now() + ".json"
    : "benchmarks/results/plans.json";
  const revision = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const changed = execFileSync(
    "git",
    ["status", "--porcelain", "--", "scripts/plans.ts", "migrations"],
    { encoding: "utf8" },
  );
  const report = {
    startedAt,
    revision,
    localSourceChanges: !!changed.trim(),
    scriptSha256: digest(readFileSync("scripts/plans.ts", "utf8")),
    warmups,
    trials,
    feed,
    candidate,
    ...experiment,
  };
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  console.log(output);
  for (const key of ["median", "busiest"] as const) {
    console.log(key, experiment[key], {
      withoutMs: experiment.withoutIndex[key].executionMs,
      withMs: experiment.withIndex[key].executionMs,
    });
  }
} finally {
  await closeInfra();
}
