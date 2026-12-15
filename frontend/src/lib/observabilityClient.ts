import { api } from "./apiClient";

export type ServiceState = "healthy" | "unavailable" | "stale" | "unknown";

export interface ProbeServiceEntry {
  status: "healthy" | "unavailable";
  httpStatus: number | null;
  latencyMs: number;
  detail?: string;
}

export interface ServicesProbeResponse {
  checkedAt: string;
  services: {
    worker: ProbeServiceEntry;
    publisher: ProbeServiceEntry;
    grafana: ProbeServiceEntry;
    rabbit: ProbeServiceEntry;
  };
}

export interface PromTarget {
  labels: Record<string, string>;
  scrapeUrl: string;
  lastError: string;
  lastScrape: string;
  lastScrapeDuration: number;
  health: "up" | "down" | "unknown";
}

export interface PromInstantSample {
  metric: Record<string, string>;
  value: [number, string];
}

export interface PromRangeSeries {
  metric: Record<string, string>;
  values: [number, string][];
}

export interface SystemHealthSnapshot {
  checkedAt: string;
  apiHttp: {
    state: ServiceState;
    latencyMs?: number;
    requestId?: string | null;
    detail: string;
  };
  apiReady: {
    state: ServiceState;
    ready: boolean | null;
    latencyMs?: number;
    detail: string;
  };
  prometheus: {
    state: ServiceState;
    detail: string;
    targets: PromTarget[];
  };
  workerProcess: {
    state: ServiceState;
    detail: string;
    lastScrape?: string;
    lastError?: string;
  };
  publisherProcess: {
    state: ServiceState;
    detail: string;
    lastScrape?: string;
    lastError?: string;
  };
  rabbitMgmt: {
    state: ServiceState;
    detail: string;
  };
  grafana: {
    state: ServiceState;
    detail: string;
  };
}

async function fetchJsonSafe<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`PROM_HTTP_${res.status}`);
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error("PROM_NON_JSON_RESPONSE");
  }
}

export async function promInstantQuery(
  query: string,
): Promise<PromInstantSample[]> {
  const json = await fetchJsonSafe<{
    status: string;
    data?: { result?: PromInstantSample[] };
  }>(`/prom/api/v1/query?query=${encodeURIComponent(query)}`);
  if (json.status !== "success") throw new Error("PROM_QUERY_FAILED");
  return json.data?.result ?? [];
}

export async function promRangeQuery(
  query: string,
  windowSeconds = 900,
  stepSeconds = 15,
): Promise<PromRangeSeries[]> {
  const end = Math.floor(Date.now() / 1000);
  const start = end - windowSeconds;
  const params = new URLSearchParams({
    query,
    start: String(start),
    end: String(end),
    step: String(stepSeconds),
  });
  const json = await fetchJsonSafe<{
    status: string;
    data?: { result?: PromRangeSeries[] };
  }>(`/prom/api/v1/query_range?${params.toString()}`);
  if (json.status !== "success") throw new Error("PROM_RANGE_FAILED");
  return json.data?.result ?? [];
}

export async function promTargets(): Promise<PromTarget[]> {
  const json = await fetchJsonSafe<{
    status: string;
    data?: { activeTargets?: PromTarget[] };
  }>("/prom/api/v1/targets?state=active");
  if (json.status !== "success") throw new Error("PROM_TARGETS_FAILED");
  return json.data?.activeTargets ?? [];
}

function classifyTarget(
  target: PromTarget | undefined,
  processProbe: ProbeServiceEntry | undefined,
  promUp: boolean,
): {
  state: ServiceState;
  detail: string;
  lastScrape?: string;
  lastError?: string;
} {
  if (!promUp) {
    if (processProbe?.status === "healthy") {
      return {
        state: "healthy",
        detail: `HTTP port listening (${processProbe.latencyMs} ms); Prometheus offline`,
      };
    }
    if (processProbe?.status === "unavailable") {
      return {
        state: "unavailable",
        detail: processProbe.detail ?? "Metrics port unreachable",
      };
    }
    return {
      state: "unknown",
      detail: "Prometheus unavailable; scrape status unknown",
    };
  }
  if (!target) {
    if (processProbe?.status === "unavailable") {
      return {
        state: "unavailable",
        detail: processProbe.detail ?? "Metrics port unreachable",
      };
    }
    return { state: "unknown", detail: "Target not registered in Prometheus" };
  }
  if (target.health !== "up") {
    return {
      state: "unavailable",
      detail: target.lastError || "Prometheus scrape failing",
      lastScrape: target.lastScrape,
      lastError: target.lastError,
    };
  }
  const ageMs = Date.now() - Date.parse(target.lastScrape);
  if (Number.isFinite(ageMs) && ageMs > 15_000) {
    return {
      state: "stale",
      detail: `Last scrape ${Math.round(ageMs / 1000)}s ago (>15s)`,
      lastScrape: target.lastScrape,
    };
  }
  return {
    state: "healthy",
    detail: `Scraped in ${Math.round(target.lastScrapeDuration * 1000)} ms`,
    lastScrape: target.lastScrape,
  };
}

export async function fetchSystemHealth(): Promise<SystemHealthSnapshot> {
  const checkedAt = new Date().toISOString();

  const [healthRes, readyRes, targetsRes, servicesRes] =
    await Promise.allSettled([
      api.health(),
      api.ready(),
      promTargets(),
      fetch("/probe/services", { signal: AbortSignal.timeout(3000) }).then(
        (r) =>
          r.ok
            ? (r.json() as Promise<ServicesProbeResponse>)
            : Promise.reject(new Error(`HTTP_${r.status}`)),
      ),
    ]);

  const apiHttp: SystemHealthSnapshot["apiHttp"] =
    healthRes.status === "fulfilled"
      ? {
          state:
            healthRes.value.data.status === "ok" ? "healthy" : "unavailable",
          latencyMs: healthRes.value.durationMs,
          requestId: healthRes.value.requestId,
          detail: `HTTP 200 (${healthRes.value.durationMs} ms) — liveness only`,
        }
      : {
          state: "unavailable",
          detail: "API /health unreachable on 127.0.0.1:3100",
        };

  const apiReady: SystemHealthSnapshot["apiReady"] =
    readyRes.status === "fulfilled"
      ? {
          state: readyRes.value.data.ready ? "healthy" : "unavailable",
          ready: readyRes.value.data.ready,
          latencyMs: readyRes.value.durationMs,
          detail: readyRes.value.data.ready
            ? `PostgreSQL & Redis admission ready (${readyRes.value.durationMs} ms); does not verify RabbitMQ/worker`
            : "API reported ready=false (PostgreSQL or Redis unavailable)",
        }
      : readyRes.reason &&
          typeof readyRes.reason === "object" &&
          "status" in readyRes.reason &&
          (readyRes.reason as { status: number }).status === 503
        ? {
            state: "unavailable",
            ready: false,
            detail: "API /ready returned HTTP 503 (PostgreSQL or Redis unavailable)",
          }
        : apiHttp.state === "unavailable"
          ? {
              state: "unknown",
              ready: null,
              detail: "Cannot probe /ready while API HTTP is unreachable",
            }
          : {
              state: "unavailable",
              ready: null,
              detail: "API /ready returned an invalid or non-JSON response",
            };

  const promUp = targetsRes.status === "fulfilled";
  const targets = promUp ? targetsRes.value : [];
  const prometheus: SystemHealthSnapshot["prometheus"] = promUp
    ? {
        state: "healthy",
        detail: `${targets.filter((t) => t.health === "up").length}/${targets.length} active targets up (5s scrape)`,
        targets,
      }
    : {
        state: "unavailable",
        detail: "Prometheus unreachable on 127.0.0.1:59090",
        targets: [],
      };

  const svc = servicesRes.status === "fulfilled" ? servicesRes.value.services : null;
  const workerTarget = targets.find((t) => t.labels.job === "worker");
  const publisherTarget = targets.find((t) => t.labels.job === "publisher");

  const workerProcess = classifyTarget(workerTarget, svc?.worker, promUp);
  const publisherProcess = classifyTarget(
    publisherTarget,
    svc?.publisher,
    promUp,
  );

  const rabbitMgmt: SystemHealthSnapshot["rabbitMgmt"] = svc
    ? svc.rabbit.status === "healthy"
      ? {
          state: "healthy",
          detail: `Management UI HTTP ${svc.rabbit.httpStatus} (${svc.rabbit.latencyMs} ms)`,
        }
      : {
          state: "unavailable",
          detail: svc.rabbit.detail ?? "Management port 55673 unreachable",
        }
    : { state: "unknown", detail: "Probe unavailable" };

  const grafana: SystemHealthSnapshot["grafana"] = svc
    ? svc.grafana.status === "healthy"
      ? {
          state: "healthy",
          detail: `/api/health OK (${svc.grafana.latencyMs} ms)`,
        }
      : {
          state: "unavailable",
          detail: svc.grafana.detail ?? "Grafana port 53000 unreachable",
        }
    : { state: "unknown", detail: "Probe unavailable" };

  return {
    checkedAt,
    apiHttp,
    apiReady,
    prometheus,
    workerProcess,
    publisherProcess,
    rabbitMgmt,
    grafana,
  };
}
