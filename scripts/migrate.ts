import { readFile, readdir } from "node:fs/promises";

import { transaction, closeInfra } from "../src/infra.js";
try {
  await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(4102027)");
    await client.query(
      "CREATE TABLE IF NOT EXISTS migrations(name text PRIMARY KEY, applied_at timestamptz DEFAULT now())",
    );
    for (const name of (await readdir("migrations"))
      .filter((x) => x.endsWith(".sql"))
      .sort()) {
      if (
        (
          await client.query("SELECT name FROM migrations WHERE name=$1", [
            name,
          ])
        ).rowCount
      )
        continue;
      await client.query(await readFile("migrations/" + name, "utf8"));
      await client.query("INSERT INTO migrations(name) VALUES($1)", [name]);
      console.log("Applied", name);
    }
  });
} finally {
  await closeInfra();
}
