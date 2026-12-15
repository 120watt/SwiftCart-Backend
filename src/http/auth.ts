import { randomUUID, createSecretKey } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router, type RequestHandler } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { config, HttpError, pool } from "../infra.js";

// Parse the HMAC key once. Each request still verifies the signature and expiry.
const jwtKey = createSecretKey(Buffer.from(config.jwtSecret));
const credentials = z.strictObject({
  email: z.string().trim().max(254).toLowerCase().pipe(z.email()),
  // bcrypt compares only the first 72 bytes, including multi-byte characters.
  password: z
    .string()
    .min(8)
    .refine((value) => !bcrypt.truncates(value)),
});
const identity = z.object({
  sub: z
    .string()
    .regex(/^[1-9]\d{0,9}$/)
    .transform(Number)
    .pipe(z.int().max(2147483647)),
  role: z.enum(["customer", "admin"]),
  exp: z.number(),
});
const rounds = 12;
let dummyHash: Promise<string> | undefined;

export const auth = Router();

auth.post("/register", async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const hash = await bcrypt.hash(password, rounds);
  const result = await pool.query(
    `INSERT INTO users (email, password_hash, role) VALUES ($1, $2, 'customer')
     ON CONFLICT (email) DO NOTHING RETURNING id, email, role`,
    [email, hash],
  );
  if (!result.rowCount) throw new HttpError(409, "EMAIL_TAKEN");
  res.status(201).json(result.rows[0]);
});

auth.post("/login", async (req, res) => {
  const { email, password } = credentials.parse(req.body);
  const {
    rows: [user],
  } = await pool.query(
    "SELECT id, role, password_hash FROM users WHERE email = $1",
    [email],
  );
  // Also perform a slow comparison for unknown accounts.
  const hash =
    user?.password_hash ??
    (await (dummyHash ??= bcrypt.hash(randomUUID(), rounds)));
  if (!(await bcrypt.compare(password, hash)) || !user)
    throw new HttpError(401, "INVALID_LOGIN");
  const token = jwt.sign({ role: user.role }, config.jwtSecret, {
    algorithm: "HS256",
    subject: String(user.id),
    expiresIn: "1h",
  });
  res.json({ token, id: user.id, role: user.role });
});

export const authenticate: RequestHandler = (req, res, next) => {
  const token = /^Bearer (\S+)$/i.exec(req.get("Authorization") ?? "")?.[1];
  if (!token) throw new HttpError(401, "UNAUTHORIZED");
  try {
    const claims = identity.parse(
      jwt.verify(token, jwtKey, { algorithms: ["HS256"] }),
    );
    res.locals.userId = claims.sub;
    res.locals.role = claims.role;
  } catch {
    throw new HttpError(401, "UNAUTHORIZED");
  }
  next();
};

export const requireAdmin: RequestHandler = async (_req, res, next) => {
  // Recheck privileges for stock changes even if an older token says admin.
  if (
    res.locals.role !== "admin" ||
    !(
      await pool.query("SELECT 1 FROM users WHERE id = $1 AND role = 'admin'", [
        res.locals.userId,
      ])
    ).rowCount
  )
    throw new HttpError(403, "FORBIDDEN");
  next();
};
