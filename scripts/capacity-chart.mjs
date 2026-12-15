import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Keep the published chart paired to the exact two measured code revisions.
// Manually repeated suites have independent timestamps and their own tables.
export function capacityChart(rows, root) {
  const groups = ["capacity-1797273768125", "capacity-1797274100171"];
  const loads = [10, 50, 100, 250];
  const stages = loads.map((v) =>
    groups.map((g) => rows.find((r) => r.folder === g && r.name === "vu-" + v)),
  );
  if (stages.flat().some((r) => !r)) return;
  const colors = ["#596B88", "#08786D"];
  const versions = groups.map((g) =>
    JSON.parse(
      readFileSync(join(root, g, "environment.json"), "utf8"),
    ).commit.slice(0, 7),
  );
  const shapes = [];
  const label = (x, y, value, size = 14, weight = 400, fill = "#243452") =>
    shapes.push(
      `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}">${value}</text>`,
    );
  const rect = (x, y, w, h, fill) =>
    shapes.push(
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" rx="2"/>`,
    );
  rect(0, 0, 920, 451, "#f8fafc");
  label(28, 40, "Checkout under contention", 25, 700);
  label(
    28,
    66,
    "One hot product  /  8 seconds per closed-loop stage  /  one run per revision",
  );
  versions.forEach((v, i) => {
    rect(530 + 183 * i, 25, 14, 14, colors[i]);
    label(552 + 183 * i, 38, (i === 0 ? "Initial " : "Combined ") + v, 14, 600);
  });
  label(28, 113, "VUs", 15, 700);
  label(104, 113, "Accepted orders per second", 16, 700);
  label(514, 113, "Accepted HTTP p95 in ms", 16, 700);
  stages.forEach((pair, j) => {
    const y = 136 + 70 * j;
    label(28, y + 25, loads[j], 17, 600);
    pair.forEach((r, i) => {
      for (const [x, value, scale] of [
        [104, r.rps, 1.8],
        [514, r.p95, 0.105],
      ]) {
        const width = value * scale;
        rect(x, y + 22 * i, width, 16, colors[i]);
        label(
          x + width + 9,
          y + 13 + 22 * i,
          value.toFixed(1),
          14,
          600,
          colors[i],
        );
      }
    });
  });
  label(
    28,
    427,
    "Each bar begins at zero. API acceptance precedes mock payment. See the report for completion time.",
    13,
  );
  writeFileSync(
    join(root, "capacity.svg"),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 920 451" width="920" height="451" font-family="Arial, sans-serif" role="img" aria-labelledby="title">
<title id="title">Accepted checkout rate and p95 across initial and combined PostgreSQL writes</title>
${shapes.join("\n")}
</svg>\n`,
  );
}
