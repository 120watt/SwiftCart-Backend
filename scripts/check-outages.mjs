import { localStack, execute } from "./stack.mjs";
import { mkdirSync, readFileSync } from "node:fs";
mkdirSync(".local", { recursive: true });
await localStack({}, ".local/outage-stack.log", async () => {
  const log = ".local/outages.log";
  process.exitCode = await execute(
    process.execPath,
    ["scripts/outages.mjs", "--interrupt-local-services"],
    {},
    log,
  );
  console.log(readFileSync(log, "utf8"));
});
