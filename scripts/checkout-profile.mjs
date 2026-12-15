// Local microbenchmarks only. Use a random in-memory signing key, never customer credentials.
import { createSecretKey, randomBytes, randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { writeFileSync } from "node:fs";
import { pool, redis, closeInfra } from "../dist/src/infra.js";
const secret = randomBytes(32).toString("hex"),
  key = createSecretKey(Buffer.from(secret));
const token = jwt.sign({ role: "customer" }, secret, {
  subject: "2",
  expiresIn: "1h",
});
const measure = (fn, n) => {
  const t = performance.now();
  for (let i = 0; i < n; i++) fn();
  return performance.now() - t;
};
const verify = (k) => jwt.verify(token, k, { algorithms: ["HS256"] });
const n = 4000;
const data = {
  node: process.version,
  verifications: n,
  verifyMs: [],
  serializeMs: [],
  redisMs: [],
  lookupMs: [],
};
try {
  for (const k of [secret, key]) measure(() => verify(k), 100);
  const fixture = Array.from({ length: 128 }, (_, idx) => ({
    idx,
    user_id: idx + 2,
    idempotency_key: randomUUID(),
    quantity: 1,
    request_id: randomUUID(),
    hold: randomUUID(),
  }));
  const script = "--" + "x".repeat(2000) + "\nreturn redis.call('PING')";
  const sha = await redis.script("LOAD", script);
  for (let i = 0; i < 4; i++) {
    const run = {};
    for (const k of i % 2 ? [key, secret] : [secret, key])
      run[k === secret ? "string" : "keyObject"] = measure(() => verify(k), n);
    data.verifyMs.push(run);
    data.serializeMs.push(measure(() => JSON.stringify(fixture), 1000));
    const r = {};
    for (const kind of i % 2 ? ["hash", "full"] : ["full", "hash"]) {
      const t = performance.now();
      for (let j = 0; j < 20; j++) {
        const p = redis.pipeline();
        for (let a = 0; a < 128; a++)
          if (kind === "full") p.eval(script, 0);
          else p.evalsha(sha, 0);
        if ((await p.exec()).some(([e, v]) => e || v !== "PONG"))
          throw Error("Redis fixture failed");
      }
      r[kind] = performance.now() - t;
    }
    data.redisMs.push(r);
    const t = performance.now();
    await Promise.all(
      fixture.map((v) =>
        pool.query(
          "SELECT id FROM orders WHERE user_id=$1 AND idempotency_key=$2",
          [v.user_id, v.idempotency_key],
        ),
      ),
    );
    data.lookupMs.push(performance.now() - t);
  }
  console.log(data);
  writeFileSync(
    "benchmarks/results/checkout-profile-" + Date.now() + ".json",
    JSON.stringify(data, null, 2) + "\n",
    { flag: "wx" },
  );
} finally {
  await closeInfra();
}
