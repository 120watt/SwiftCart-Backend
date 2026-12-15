import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parse } from "dotenv";

// Inspect staged bytes. Print only paths, never a matching line or secret.
const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
const values = Object.entries(parse(readFileSync(".env")))
  .filter(
    ([name, value]) => /(PASSWORD|SECRET)$/.test(name) && value.length > 0,
  )
  .map(([, v]) => v);
const files = git("ls-files", "-z").split("\0").filter(Boolean);
const suspicious =
  /(?:gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|-----BEGIN (?:RSA |EC )?PRIVATE KEY-----|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{12,}|AKIA[A-Z0-9]{16})/;
let failures = 0;
for (const file of files) {
  const content = git("show", ":" + file);
  if (
    /(^|\/)(\.local|node_modules|coverage|dist)(\/|$)|(^|\/)\.env$|\.(key|pem)$/.test(
      file,
    ) ||
    values.some((value) => content.includes(value)) ||
    suspicious.test(content)
  ) {
    console.error("Review staged file", file);
    failures++;
  }
}
console.log(
  files.length,
  "tracked files checked for local secrets and common credential patterns.",
  failures,
  "flagged.",
);
if (failures) process.exitCode = 1;
