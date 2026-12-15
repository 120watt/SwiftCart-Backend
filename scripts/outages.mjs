import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parse } from "dotenv";
import { Client } from "pg";

// This is a disruptive integration check. Never run it as part of npm test.
const root = realpathSync(resolve(import.meta.dirname, ".."));
const api = "http://127.0.0.1:3100";
const compose = ["compose", "-p", "swiftcart", "-f", "docker-compose.yml"];
let interrupted = false;

function docker(...args) {
  try {
    return execFileSync("docker", args, {
      cwd: root,
      windowsHide: true,
      encoding: "utf8",
      timeout: 45000,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    throw new Error(
      "Docker command failed. Check docker compose ps and restore db and redis if needed.",
    );
  }
}

function checkService(service, expectedState) {
  const id = docker(...compose, "ps", "--all", "--quiet", service);
  assert.match(id, /^[0-9a-f]{64}$/);
  const inspect = (format) => docker("inspect", "--format", format, id);
  const label = (key) =>
    inspect('{{index .Config.Labels "com.docker.compose.' + key + '"}}');
  assert.equal(label("project"), "swiftcart");
  assert.equal(label("service"), service);
  assert.equal(realpathSync(label("project.working_dir")), root);
  if (expectedState === "healthy")
    assert.equal(inspect("{{.State.Health.Status}}"), "healthy");
  else assert.equal(inspect("{{.State.Status}}"), "exited");
}

async function request(path, { token, key, body } = {}) {
  const res = await fetch(api + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    headers: {
      "content-type": "application/json",
      ...(token && { Authorization: "Bearer " + token }),
      ...(key && { "Idempotency-Key": key }),
    },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

async function waitFor(label, check) {
  const deadline = Date.now() + 60000;
  do {
    if (await check()) return;
    await sleep(500);
  } while (Date.now() < deadline);
  throw new Error("Timed out waiting for " + label);
}

async function ready() {
  return (await request("/ready").catch(() => null))?.status === 200;
}

async function exercise(service, token, password) {
  checkService(service, "healthy");
  const buy = (key) =>
    request("/api/v1/checkout", {
      key,
      token,
      body: { productId: 2, quantity: 1, expectedPrice: 10000 },
    });
  const beforeKey = randomUUID();
  const duringKey = randomUUID();
  const before = await buy(beforeKey);
  assert.equal(before.status, 202);
  assert.equal(before.body.replayed, false);
  console.log(JSON.stringify({ service, acceptedBeforeStop: before.body.id }));
  let response;
  try {
    docker(...compose, "stop", service);
    checkService(service, "exited");
    assert.equal(await ready(), false);
    // Even a timed-out HTTP request can have committed. Check SQL after restart.
    response = await buy(duringKey).catch(() => ({ status: 0 }));
  } finally {
    docker(...compose, "start", service);
    await waitFor(service + " health", () => {
      const id = docker(...compose, "ps", "--quiet", service);
      return (
        id &&
        docker("inspect", "--format", "{{.State.Health.Status}}", id) ===
          "healthy"
      );
    });
    await waitFor("API readiness", ready);
  }
  const db = new Client({
    host: "127.0.0.1",
    port: 55432,
    user: "swiftcart",
    database: "swiftcart",
    password,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
  });
  await db.connect();
  try {
    const find = async (key) =>
      (
        await db.query(
          "SELECT id FROM orders WHERE user_id=2 AND idempotency_key=$1",
          [key],
        )
      ).rows;
    assert.deepEqual(await find(beforeKey), [{ id: before.body.id }]);
    const persisted = await find(duringKey);
    if (response.status === 202)
      assert.deepEqual(persisted, [{ id: response.body.id }]);
    const retry = await buy(duringKey);
    assert.equal(retry.status, 202);
    assert.equal(retry.body.replayed, persisted.length === 1);
    if (persisted.length) assert.equal(retry.body.id, persisted[0].id);
    assert.deepEqual(await find(duringKey), [{ id: retry.body.id }]);
    const replay = await buy(beforeKey);
    assert.equal(replay.status, 202);
    assert.equal(replay.body.id, before.body.id);
    assert.equal(replay.body.replayed, true);
    const ids = [before.body.id, retry.body.id];
    assert.notEqual(ids[0], ids[1]);
    for (const id of ids) {
      await waitFor(
        "confirmation of order " + id,
        async () =>
          (await request("/api/v1/orders/" + id, { token })).body.status ===
          "CONFIRMED",
      );
    }
    const { rowCount } = await db.query(
      `SELECT o.id FROM orders o JOIN payment_attempts p ON p.order_id=o.id
       JOIN inventory_reservations r ON r.order_id=o.id
       WHERE o.id=ANY($1::int[]) AND o.status='CONFIRMED' AND p.outcome='CONFIRMED'
         AND r.status='CONSUMED' AND o.product_id=2 AND o.quantity=1`,
      [ids],
    );
    assert.equal(rowCount, 2);
    console.log(
      JSON.stringify({
        service,
        duringStatus: response.status,
        persistedDuring: persisted.length,
        retryId: retry.body.id,
        confirmedWithPaymentAndStock: rowCount,
        restored: true,
      }),
    );
    assert.equal(response.status, 503);
    assert.equal(persisted.length, 0);
  } finally {
    await db.end();
  }
}

async function main() {
  assert.deepEqual(
    process.argv.slice(2),
    ["--interrupt-local-services"],
    "Explicit opt-in required. Pass --interrupt-local-services only on the dedicated local stack.",
  );
  assert.ok(
    !process.env.DOCKER_HOST,
    "Use the local Docker context without DOCKER_HOST",
  );
  const endpoint = docker(
    "context",
    "inspect",
    "--format",
    '{{(index .Endpoints "docker").Host}}',
  );
  assert.match(endpoint, /^(unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/);
  const env = parse(readFileSync(resolve(root, ".env")));
  assert.ok(env.SEED_PASSWORD && env.DB_PASSWORD, "Missing local credentials");
  const health = await request("/health");
  assert.equal(health.status, 200);
  assert.equal(health.body.service, "swiftcart");
  assert.equal(health.body.status, "ok");
  assert.equal(await ready(), true);
  const services = ["redis", "db"];
  for (const service of services) checkService(service, "healthy");
  const login = await request("/api/v1/auth/login", {
    body: { email: "user2@example.test", password: env.SEED_PASSWORD },
  });
  assert.equal(login.status, 200);
  assert.equal(login.body.id, 2);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      interrupted = true;
    });
  }
  for (const service of services) {
    if (interrupted) throw new Error("Interrupted between checks");
    await exercise(service, login.body.token, env.DB_PASSWORD);
  }
}

main().catch((error) => {
  // Never print the client, headers, credentials or request body.
  console.error(
    error instanceof assert.AssertionError
      ? error.message
      : "Outage check failed: " + error.name,
  );
  console.error(
    "Check docker compose ps. Recovery command: docker compose start db redis",
  );
  process.exitCode = 1;
});
