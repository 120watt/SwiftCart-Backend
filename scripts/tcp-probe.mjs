// Loopback only. Diagnostic for TCP admission, separate from order measurements.
import { get, Agent } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { writeFileSync } from "node:fs";
import { localStack, linuxStack } from "./stack.mjs";
const stamp = Date.now();
const history = [];
for (const [runtime, backlog] of [
  ["win", "511"],
  ["win", "8192"],
  ["linux", "8192"],
]) {
  const stack = runtime === "win" ? localStack : linuxStack;
  await stack(
    { LISTEN_BACKLOG: backlog },
    ".local/" + stamp + "-" + runtime + "-" + backlog + ".log",
    async () => {
      const url = "http://127.0.0.1:3100/health";
      if (
        (await (await fetch(url, { redirect: "error" })).json()).service !==
        "swiftcart"
      )
        throw Error("Unexpected local target");
      for (const width of [1000, 50]) {
        const agent = new Agent({
          keepAlive: true,
          maxSockets: 1000,
          maxFreeSockets: 1000,
        });
        let newSockets = 0;
        const request = () =>
          new Promise((resolve) => {
            const r = get(url, { agent, timeout: 5000 }, (res) => {
              res.resume();
              res.on("end", () => resolve(String(res.statusCode)));
              res.on("error", (err) => resolve(err.code));
            });
            r.on("socket", (s) => {
              if (s.connecting) newSockets++;
            });
            r.on("timeout", () => r.destroy(new Error("timeout")));
            r.on("error", (err) => resolve(err.code || "timeout"));
          });
        for (let round = 1; round <= 2; round++) {
          newSockets = 0;
          const pending = [];
          for (let i = 0; i < 1000; i += width) {
            pending.push(...Array.from({ length: width }, request));
            if (width < 1000) await wait(25);
          }
          const results = await Promise.all(pending);
          const codes = {};
          for (const result of results)
            codes[result] = (codes[result] || 0) + 1;
          const row = { runtime, backlog, width, round, newSockets, codes };
          history.push(row);
          console.log(JSON.stringify(row));
        }
        agent.destroy();
        await wait(750);
      }
    },
  );
}
writeFileSync(
  "benchmarks/results/tcp-" + stamp + ".json",
  JSON.stringify(history, null, 2) + "\n",
  { flag: "wx" },
);
