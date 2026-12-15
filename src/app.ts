import express, { type ErrorRequestHandler, type Express } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { ZodError } from "zod";
import { auth } from "./http/auth.js";
import { shop } from "./http/shop.js";
import {
  config,
  HttpError,
  logger,
  metrics,
  metricsMiddleware,
  poolTimeouts,
  checkoutErrors,
  ready,
} from "./infra.js";

const errors: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (req.route?.path === "/checkout") {
    const code = error instanceof HttpError ? error.code : "";
    checkoutErrors.inc({
      reason: [
        "CHECKOUT_BUSY",
        "RESERVATION_UNAVAILABLE",
        "OUT_OF_STOCK",
        "PRICE_CHANGED",
        "IDEMPOTENCY_CONFLICT",
      ].includes(code)
        ? code
        : "OTHER",
    });
  }
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.code });
  } else if (
    error instanceof ZodError ||
    error.type === "entity.parse.failed" ||
    error instanceof URIError
  ) {
    res.status(400).json({ error: "INVALID_REQUEST" });
  } else if (error.status === 413 || error.status === 415) {
    res.status(error.status).json({ error: "INVALID_BODY" });
  } else {
    if (error.message === "timeout exceeded when trying to connect")
      poolTimeouts.inc();
    // Ignore raw exception messages and SQL parameters, which may contain credentials.
    logger.error(
      { requestId: res.locals.requestId, code: error.code, name: error.name },
      "Request failed",
    );
    res.status(503).json({ error: "SERVICE_UNAVAILABLE" });
  }
};

export function createApp(): Express {
  const app = express();
  app.disable("etag");
  app.use(helmet(), metricsMiddleware);
  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "swiftcart" });
  });
  app.get("/ready", async (_req, res) => {
    const ok = await ready().catch(() => false);
    res.status(ok ? 200 : 503).json({ ready: ok });
  });
  app.get("/metrics", async (_req, res) => {
    res.type("text/plain; version=0.0.4").send(await metrics());
  });
  const limit = (max: number) =>
    rateLimit({
      windowMs: 60000,
      limit: max,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      message: { error: "RATE_LIMITED" },
    });
  app.use("/api/v1", limit(config.rateLimit), express.json({ limit: "16kb" }));
  app.use("/api/v1/auth", limit(Math.min(30, config.rateLimit)), auth);
  app.use("/api/v1", shop);
  app.use((_req, res) => {
    res.status(404).json({ error: "NOT_FOUND" });
  });
  app.use(errors);
  return app;
}
