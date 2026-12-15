import { reconcile } from "../src/reconcile.js";
import { closeInfra } from "../src/infra.js";
try {
  const report = await reconcile();
  console.log(JSON.stringify(report, null, 2));
  if (
    report.inventory_mismatches ||
    report.reservation_mismatches ||
    report.payment_mismatches
  )
    process.exitCode = 1;
} finally {
  await closeInfra();
}
