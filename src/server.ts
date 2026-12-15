import { createApp } from "./app.js";
import { config, logger, closeInfra } from "./infra.js";
const server = createApp().listen(
  config.apiPort,
  config.host,
  config.backlog || 511,
  () => logger.info({ port: config.apiPort }, "Swift Cart API listening"),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => server.close(() => void closeInfra()));
