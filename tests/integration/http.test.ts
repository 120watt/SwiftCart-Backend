import { randomUUID } from "node:crypto";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { config, redis } from "../../src/infra.js";

const api = request(createApp());
const v1 = "/api/v1";
const email = `checkout-${randomUUID()}@example.test`;
const password = randomUUID();
const productId = 2;
const product = `${v1}/products/${productId}`;
const line = { productId, quantity: 1 };
const purchase = { ...line, expectedPrice: 10000 };
let customer: string;
let admin: string;

async function login(email: string, password: string) {
  const response = await api
    .post(v1 + "/auth/login")
    .send({ email, password })
    .expect(200);
  expect(response.body.token).toEqual(expect.any(String));
  return "Bearer " + response.body.token;
}

beforeAll(async () => {
  const response = await api
    .post(v1 + "/auth/register")
    .send({ email: email.toUpperCase(), password })
    .expect(201);
  expect(response.body).toEqual({
    id: expect.any(Number),
    email,
    role: "customer",
  });
  customer = await login(email, password);
  admin = await login("user1@example.test", process.env.SEED_PASSWORD!);
});

describe("HTTP boundaries", () => {
  it("exposes probes and metrics with security headers", async () => {
    await api
      .get("/health")
      .expect("X-Content-Type-Options", "nosniff")
      .expect(200, { status: "ok", service: "swiftcart" });
    await api.get("/ready").expect(200, { ready: true });
    await api
      .get("/metrics")
      .expect(200)
      .expect(/# HELP/);
  });

  it("rejects duplicate registrations, role injection, truncated passwords and bad credentials", async () => {
    const register = () => api.post(v1 + "/auth/register");
    await register()
      .send({ email, password })
      .expect(409, { error: "EMAIL_TAKEN" });
    await register().send({ email, password, role: "admin" }).expect(400);
    await register()
      .send({ email, password: "á".repeat(37) })
      .expect(400);
    await api
      .post(v1 + "/auth/login")
      .send({ email, password: randomUUID() })
      .expect(401);
    await api.get(v1 + "/orders").expect(401);
    await api
      .get(v1 + "/orders")
      .set("Authorization", customer + "x")
      .expect(401);
  });

  it("serves product details and paginated category and name filters", async () => {
    const first = await api.get(product).expect(200);
    expect(first.body).toMatchObject({ id: productId, price: 10000 });
    if (config.cache)
      expect(await redis.ttl("product:" + productId)).toBeGreaterThanOrEqual(0);
    await api.get(product).expect(200, first.body);
    const result = await api
      .get(v1 + "/products")
      .query({
        q: first.body.name,
        category: first.body.category,
        limit: 3,
        page: 1,
      })
      .expect(200);
    expect(result.body.items).toContainEqual(first.body);
    await api.get(v1 + "/products?limit=101").expect(400);
    await api
      .get(v1 + "/products/2147483647")
      .expect(404, { error: "PRODUCT_NOT_FOUND" });
  });

  it("requires admin privileges for restocking", async () => {
    const path = v1 + "/admin/products/2/restock";
    await api
      .post(path)
      .set("Authorization", customer)
      .send({ quantity: 1 })
      .expect(403);
    await api
      .post(path)
      .set("Authorization", admin)
      .send({ quantity: -1 })
      .expect(400);
    await api
      .post(path)
      .set("Authorization", admin)
      .send({ quantity: 1 })
      .expect(204);
  });

  it("adds concurrently, enforces the quantity ceiling and computes line and cart totals", async () => {
    const cart = v1 + "/cart";
    const path = cart + "/items/" + productId;
    const add = () => api.post(cart + "/items").set("Authorization", customer);
    await add()
      .send({ ...line, quantity: 0 })
      .expect(400);
    await add()
      .send({ ...line, productId: 2147483647 })
      .expect(404);
    await Promise.all(
      Array.from({ length: 4 }, () => add().send(line).expect(200)),
    );
    await add()
      .send({ ...line, quantity: 97 })
      .expect(409, { error: "CART_LIMIT" });
    const before = await api
      .get(cart)
      .set("Authorization", customer)
      .expect(200);
    expect(before.body).toMatchObject({
      items: [{ productId, quantity: 4, subtotal: 40000 }],
      total: 40000,
    });
    await api
      .patch(path)
      .set("Authorization", customer)
      .send({ quantity: 1.5 })
      .expect(400);
    await api
      .patch(path)
      .set("Authorization", customer)
      .send({ quantity: 3 })
      .expect(200, { productId, quantity: 3 });
    await api.delete(path).set("Authorization", customer).expect(204);
    await api
      .get(cart)
      .set("Authorization", customer)
      .expect(200, { items: [], total: 0 });
  });

  it("rejects missing keys, invalid quantities, missing products and stale prices", async () => {
    const buy = () => api.post(v1 + "/checkout").set("Authorization", customer);
    await buy().send(purchase).expect(400);
    for (const quantity of [0, -1, 0.5, 101, "1"]) {
      await buy()
        .set("Idempotency-Key", randomUUID())
        .send({ ...purchase, quantity })
        .expect(400);
    }
    await buy()
      .set("Idempotency-Key", randomUUID())
      .send({ ...purchase, productId: 2147483647 })
      .expect(404, { error: "PRODUCT_NOT_FOUND" });
    await buy()
      .set("Idempotency-Key", randomUUID())
      .send({ ...purchase, expectedPrice: 99 })
      .expect(409, { error: "PRICE_CHANGED" });
  });

  it("deduplicates checkout, isolates order ownership and cancels before worker pickup", async () => {
    const key = randomUUID();
    const buy = () =>
      api
        .post(v1 + "/checkout")
        .set("Authorization", customer)
        .set("Idempotency-Key", key);
    const response = await buy().send(purchase).expect(202);
    const { id } = response.body;
    expect(response.body).toEqual({
      id: expect.any(Number),
      status: "PENDING",
      replayed: false,
    });
    await buy()
      .send(purchase)
      .expect(202, { id, status: "PENDING", replayed: true });
    await buy()
      .send({ ...purchase, quantity: 2 })
      .expect(409, { error: "IDEMPOTENCY_CONFLICT" });
    const path = v1 + "/orders/" + id;
    await api.get(path).set("Authorization", admin).expect(404);
    await api
      .post(path + "/cancel")
      .set("Authorization", admin)
      .expect(404);
    await api
      .post(path + "/cancel")
      .set("Authorization", customer)
      .expect(204);
    const order = await api
      .get(path)
      .set("Authorization", customer)
      .expect(200);
    expect(order.body).toMatchObject({
      id,
      status: "CANCELLED",
      productId,
      quantity: 1,
      unitPrice: 10000,
    });
    const orders = await api
      .get(v1 + "/orders")
      .set("Authorization", customer)
      .expect(200);
    expect(orders.body.items).toEqual([order.body]);
  });
});
