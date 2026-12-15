import { spawn, execFileSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { resolve } from "node:path";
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
// Use disposable application processes on the same Compose network, volumes and
// host ports. Run the current compiled code, not whatever dist is in the image.
export async function linuxStack(options, log, fn) {
  const ids = [];
  const docker = (...args) =>
    execFileSync("docker", args, {
      encoding: "utf8",
      windowsHide: true,
      timeout: 60000,
    }).trim();
  try {
    for (const [role, port] of [
      ["publisher", 3102],
      ["worker", 3101],
      ["api", 3100],
    ]) {
      const id = docker(
        "compose",
        "-f",
        "docker-compose.yml",
        "-f",
        "docker-compose.monitoring.yml",
        ...(options.LISTEN_BACKLOG === "16384"
          ? ["-f", "benchmarks/configurations/backlog.yml"]
          : []),
        "--profile",
        "app",
        "run",
        "--no-deps",
        "--pull",
        "never",
        "-T",
        "--rm",
        "-d",
        "--volume",
        resolve("dist") + ":/app/dist:ro",
        "-p",
        "127.0.0.1:" + port + ":" + port,
        ...Object.entries(options).flatMap(([k, v]) => ["-e", k + "=" + v]),
        role,
      );
      if (!/^[a-f0-9]{64}$/.test(id))
        throw new Error("Unexpected container id");
      ids.push(id);
    }
    for (let i = 0; i < 80; i++) {
      await sleep(250);
      if (
        (
          await fetch("http://127.0.0.1:3100/ready", {
            redirect: "error",
          }).catch(() => null)
        )?.ok
      )
        return await fn(ids.at(-1));
    }
    throw Error("Docker API not ready");
  } finally {
    if (ids.length) {
      for (const id of ids)
        await execute("docker", ["logs", id], {}, log + "-" + id.slice(0, 8));
      docker("stop", "--timeout", "12", ...ids);
    }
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
