import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { once } from "node:events";
import { createServer } from "node:net";
export async function localStack(options, log, fn) {
  const children = [];
  const stream = createWriteStream(log);
  try {
    for (const port of [3100, 3101, 3102]) {
      const probe = createServer().listen(port, "127.0.0.1");
      await once(probe, "listening");
      probe.close();
    }
    for (const role of ["publisher", "worker", "server"]) {
      const child = spawn(process.execPath, ["dist/src/" + role + ".js"], {
        windowsHide: true,
        env: {
          ...process.env,
          ...options,
          API_PORT: "3100",
          WORKER_PORT: "3101",
          PUBLISHER_PORT: "3102",
          BIND_HOST: "127.0.0.1",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.pipe(stream, { end: false });
      child.stderr.pipe(stream, { end: false });
      children.push(child);
    }
    for (let i = 0; i < 60; i++) {
      await sleep(250);
      if (children.some((c) => c.exitCode !== null))
        throw new Error("Local service exited. See " + log);
      if (
        (
          await fetch("http://127.0.0.1:3100/ready", {
            redirect: "error",
          }).catch(() => null)
        )?.ok
      )
        return await fn();
    }
    throw new Error("Local API not ready");
  } finally {
    await Promise.all(
      children.map(async (child) => {
        if (child.exitCode === null) {
          const done = once(child, "exit");
          child.kill();
          await done;
        }
      }),
    );
    stream.end();
  }
}
export async function execute(file, args, env, log) {
  const stream = createWriteStream(log);
  const child = spawn(file, args, {
    env: { ...process.env, ...env },
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.pipe(stream, { end: false });
  child.stderr.pipe(stream, { end: false });
  const [code] = await once(child, "close");
  stream.end();
  await once(stream, "finish");
  return code;
}
