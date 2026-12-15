import { useSyncExternalStore } from "react";

export interface InspectedRequest {
  id: string;
  timestamp: string;
  method: string;
  endpoint: string;
  idempotencyKey?: string;
  sanitizedRequestBody?: unknown;
  status: number | null;
  responseBody?: unknown;
  durationMs: number;
  requestId?: string | null;
  errorCode?: string;
  source: "storefront" | "lab" | "console";
}

const MAX_ENTRIES = 100;
let entries: InspectedRequest[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function sanitizeValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (Array.isArray(val)) return val.map(sanitizeValue);
  if (typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (
        /password|token|secret|authorization|email/i.test(k)
      ) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeValue(v);
      }
    }
    return out;
  }
  return val;
}

export function recordInspectedRequest(entry: InspectedRequest) {
  const sanitized: InspectedRequest = {
    ...entry,
    sanitizedRequestBody: sanitizeValue(entry.sanitizedRequestBody),
    responseBody: typeof entry.responseBody === "string"
      ? "[Non-JSON response omitted]" : sanitizeValue(entry.responseBody),
  };
  entries = [sanitized, ...entries].slice(0, MAX_ENTRIES);
  emit();
}

export function clearInspectedRequests() {
  entries = [];
  emit();
}

export function useInspectedRequests(): InspectedRequest[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => entries,
    () => entries,
  );
}
