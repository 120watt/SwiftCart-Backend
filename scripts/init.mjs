import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
const template = readFileSync(".env.example", "utf8");
const local = template.replace(
  /^(DB_PASSWORD|MQ_PASSWORD|JWT_SECRET|GRAFANA_PASSWORD|SEED_PASSWORD)=(?=\r?$)/gm,
  (_, name) => name + "=" + randomBytes(24).toString("hex"),
);
writeFileSync(".env", local, { flag: "wx", mode: 0o600 });
console.log("Created .env with local-only credentials. Keep it private.");
