import { config } from "./infra.js";
import { runService } from "./messaging/runner.js";
import { publishBatch } from "./processing.js";

await runService("publisher", config.publisherPort, async () =>
  (await publishBatch()) > 0 ? 0 : 20,
);
