import { useEffect } from "react";
import { Trash2, X } from "lucide-react";
import {
  clearInspectedRequests,
  useInspectedRequests,
  type InspectedRequest,
} from "../lib/inspectorStore";
import { formatTimeShort } from "../lib/format";

function RequestRow({ entry }: { entry: InspectedRequest }) {
  const statusClass =
    entry.status === null || entry.status >= 500
      ? "badge badge-err"
      : entry.status >= 400
        ? "badge badge-warn"
        : "badge badge-ok";

  return (
    <div
      className="panel"
      style={{ padding: 10, boxShadow: "none", background: "var(--surface)" }}
    >
      <div
        className="row"
        style={{ justifyContent: "space-between", marginBottom: 6 }}
      >
        <div className="row" style={{ gap: 6 }}>
          <span className="badge badge-info">{entry.method}</span>
          <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
            {entry.endpoint}
          </span>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <span className={statusClass}>
            {entry.status === null ? "ERR" : entry.status}
          </span>
          <span className="mono muted" style={{ fontSize: 11.5 }}>
            {entry.durationMs} ms
          </span>
        </div>
      </div>

      <div className="mono muted" style={{ fontSize: 11, marginBottom: 6 }}>
        {formatTimeShort(entry.timestamp)} · source: {entry.source}
        {entry.requestId ? ` · X-Request-Id: ${entry.requestId}` : ""}
        {entry.idempotencyKey ? ` · key: ${entry.idempotencyKey}` : ""}
      </div>

      {entry.sanitizedRequestBody !== undefined && (
        <div style={{ marginBottom: 6 }}>
          <div className="muted" style={{ fontSize: 11, marginBottom: 2 }}>
            Sanitized request body
          </div>
          <pre className="code-block">
            {JSON.stringify(entry.sanitizedRequestBody, null, 2)}
          </pre>
        </div>
      )}

      {entry.responseBody !== null && entry.responseBody !== undefined && (
        <div>
          <div className="muted" style={{ fontSize: 11, marginBottom: 2 }}>
            Response body
          </div>
          <pre className="code-block">
            {typeof entry.responseBody === "string"
              ? entry.responseBody
              : JSON.stringify(entry.responseBody, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}

export function InspectorDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const entries = useInspectedRequests();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <aside
      className="inspector-drawer"
      aria-label="API Request Inspector"
      role="dialog"
    >
      <div
        className="row"
        style={{
          justifyContent: "space-between",
          paddingBottom: 10,
          borderBottom: "1px solid var(--border)",
          marginBottom: 12,
        }}
      >
        <div>
          <div style={{ fontWeight: 700, color: "var(--primary)" }}>
            Request Inspector
          </div>
          <div className="muted" style={{ fontSize: 11.5 }}>
            Sanitized API calls ({entries.length} captured). Tokens and
            passwords are never recorded.
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={clearInspectedRequests}
          >
            <Trash2 size={14} /> Clear
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={onClose}
            aria-label="Close inspector"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="notice">
          No requests recorded yet. Browse products, sign in, or run a checkout
          to inspect live HTTP payloads, status codes, and{" "}
          <span className="mono">X-Request-Id</span> headers.
        </div>
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          {entries.map((entry) => (
            <RequestRow key={entry.id} entry={entry} />
          ))}
        </div>
      )}
    </aside>
  );
}
