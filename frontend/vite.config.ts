import { defineConfig, type Plugin, type Connect } from "vite";
import react from "@vitejs/plugin-react";
import http from "node:http";

const ALLOWED_PROM_PATHS = new Set([
  "/api/v1/query",
  "/api/v1/query_range",
  "/api/v1/targets",
  "/-/ready",
]);

function probeHttp(
  url: string,
  method: "GET" | "HEAD",
  acceptStatuses: number[],
): Promise<{
  status: "healthy" | "unavailable";
  httpStatus: number | null;
  latencyMs: number;
  detail?: string;
}> {
  const started = performance.now();
  return new Promise((resolve) => {
    const req = http.request(
      url,
      { method, timeout: 1500 },
      (res) => {
        res.resume();
        const latencyMs = Math.round((performance.now() - started) * 10) / 10;
        const ok = acceptStatuses.includes(res.statusCode ?? 0);
        resolve({
          status: ok ? "healthy" : "unavailable",
          httpStatus: res.statusCode ?? null,
          latencyMs,
        });
      },
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({
        status: "unavailable",
        httpStatus: null,
        latencyMs: Math.round((performance.now() - started) * 10) / 10,
        detail: "timeout",
      });
    });
    req.on("error", (err) => {
      resolve({
        status: "unavailable",
        httpStatus: null,
        latencyMs: Math.round((performance.now() - started) * 10) / 10,
        detail: err.message,
      });
    });
    req.end();
  });
}

function attachFixedProbes(middlewares: Connect.Server) {
  middlewares.use("/prom", (req, res, next) => {
    const rawUrl = req.url ?? "/";
    const rawPath = rawUrl.split("?")[0];
    let normalized = rawPath;
    try {
      normalized = decodeURIComponent(rawPath);
    } catch {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "INVALID_PROXY_PATH" }));
      return;
    }
    if (
      req.method !== "GET" ||
      normalized.includes("..") ||
      normalized.includes("//") ||
      !ALLOWED_PROM_PATHS.has(normalized)
    ) {
      res.statusCode = 403;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "FORBIDDEN_PROXY_PATH" }));
      return;
    }
    next();
  });

  middlewares.use("/probe/services", async (req, res) => {
    if (req.method !== "GET") {
      res.statusCode = 405;
      res.end();
      return;
    }
    // Check fixed loopback targets without calling /metrics (which resets event-loop histograms).
    const [worker, publisher, grafana, rabbit] = await Promise.all([
      probeHttp("http://127.0.0.1:3101/", "GET", [404, 200]),
      probeHttp("http://127.0.0.1:3102/", "GET", [404, 200]),
      probeHttp("http://127.0.0.1:53000/api/health", "GET", [200]),
      probeHttp("http://127.0.0.1:55673/", "HEAD", [200]),
    ]);
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    res.end(
      JSON.stringify({
        checkedAt: new Date().toISOString(),
        services: { worker, publisher, grafana, rabbit },
      }),
    );
  });
}

function swiftcartProxyGuards(): Plugin {
  return {
    name: "swiftcart-proxy-guards",
    configureServer(server) {
      attachFixedProbes(server.middlewares);
    },
    configurePreviewServer(server) {
      attachFixedProbes(server.middlewares);
    },
  };
}

const proxyConfig = {
  "/api": {
    target: "http://127.0.0.1:3100",
    changeOrigin: false,
  },
  "/health": {
    target: "http://127.0.0.1:3100",
    changeOrigin: false,
  },
  "/ready": {
    target: "http://127.0.0.1:3100",
    changeOrigin: false,
  },
  "/prom": {
    target: "http://127.0.0.1:59090",
    changeOrigin: false,
    rewrite: (path: string) => path.replace(/^\/prom/, ""),
  },
};

export default defineConfig({
  plugins: [react(), swiftcartProxyGuards()],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: proxyConfig,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
    proxy: proxyConfig,
  },
});
