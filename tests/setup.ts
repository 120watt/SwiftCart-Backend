import { afterAll } from "vitest";
afterAll(async () => {
  const { closeInfra } = await import("../src/infra.js");
  await closeInfra();
});
