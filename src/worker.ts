import { config, queueSize } from "./infra.js";
import { runService } from "./messaging/runner.js";
import { queueDepth, startConsumer } from "./processing.js";

await runService("worker", config.workerPort, async () => {
  try {
    await startConsumer();
    queueSize.set(await queueDepth());
  } catch (error) {
    // An unreachable broker must not look like an empty queue.
    queueSize.set(Number.NaN);
    throw error;
  }
  return 1000;
});
