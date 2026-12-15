import { setTimeout as sleep } from "node:timers/promises";
import { closeInfra, logger, serveMetrics } from "../infra.js";
import { closeMessaging } from "../processing.js";

/** Stop taking work on SIGTERM and finish the current batch or deliveries. */
export async function runService(
  name: string,
  port: number,
  tick: () => Promise<number>,
) {
  const server = serveMetrics(port);
  let stopping = false;
  const stop = () => {
    stopping = true;
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  try {
    while (!stopping) {
      try {
        const idleMs = await tick();
        if (idleMs > 0 && !stopping) await sleep(idleMs);
      } catch {
        logger.warn(
          { service: name },
          "Dependency unavailable, retrying in one second",
        );
        await sleep(1000);
      }
    }
  } finally {
    server.close();
    await closeMessaging();
    await closeInfra();
  }
}
