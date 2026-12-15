import { localStack, execute } from "./stack.mjs";
import { readFileSync, writeFileSync } from "node:fs";
const stamp = Date.now();
const rows = [];
for (const backlog of [511, 8192]) {
  await localStack(
    { LISTEN_BACKLOG: String(backlog) },
    ".local/dial-" + stamp + "-" + backlog + ".log",
    async () => {
      for (const [cpu, fresh] of [
        [24, false],
        [1, false],
        [24, true],
      ]) {
        const name = ".local/dial-" + stamp + "-" + rows.length;
        const exit = await execute(
          "k6",
          [
            "run",
            "--quiet",
            "--no-usage-report",
            "--new-machine-readable-summary=false",
            "--summary-export",
            name + ".json",
            "benchmarks/scripts/dial.js",
          ],
          { GOMAXPROCS: String(cpu), FRESH: String(fresh) },
          name + ".txt",
        );
        const m = JSON.parse(readFileSync(name + ".json", "utf8")).metrics;
        const row = {
          backlog,
          cpu,
          fresh,
          exit,
          attempts: m.iterations.count,
          errors: [m.wave1_errors.count, m.wave2_errors.count],
          refused: [m.wave1_refused.count, m.wave2_refused.count],
        };
        rows.push(row);
        console.log(JSON.stringify(row));
      }
    },
  );
}
writeFileSync(
  "benchmarks/results/dial-" + stamp + ".json",
  JSON.stringify(rows, null, 2) + "\n",
  { flag: "wx" },
);
