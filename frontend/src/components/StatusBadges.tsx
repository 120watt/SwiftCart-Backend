import type { OrderStatus } from "../lib/apiClient";
import type { ServiceState } from "../lib/observabilityClient";

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const cls =
    status === "CONFIRMED"
      ? "badge badge-ok"
      : status === "FAILED" || status === "CANCELLED"
        ? "badge badge-err"
        : status === "PROCESSING"
          ? "badge badge-warn"
          : "badge badge-info";
  return <span className={cls}>{status}</span>;
}

export function ServiceStateBadge({
  state,
  label,
}: {
  state: ServiceState;
  label?: string;
}) {
  const cls =
    state === "healthy" || state === "reachable"
      ? "badge badge-ok"
      : state === "stale" || state === "unknown"
        ? "badge badge-warn"
        : "badge badge-err";
  const text = label ?? state.toUpperCase();
  return <span className={cls}>{text}</span>;
}

export function StockBadge({ available }: { available: number }) {
  if (available <= 0) {
    return <span className="badge badge-err">0 available</span>;
  }
  if (available <= 100) {
    return <span className="badge badge-warn">{available} available</span>;
  }
  return (
    <span className="badge badge-ok">
      {available.toLocaleString("en-US")} available
    </span>
  );
}
