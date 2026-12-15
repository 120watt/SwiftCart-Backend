import { useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import {
  clearInspectedRequests,
  useInspectedRequests,
} from "../lib/inspectorStore";
import { formatTimestamp } from "../lib/format";

export function LabInspectorPage() {
  const entries = useInspectedRequests();
  const [sourceFilter, setSourceFilter] = useState<string>("all");
  const [methodFilter, setMethodFilter] = useState<string>("all");

  const filtered = useMemo(
    () =>
      entries.filter((e) => {
        if (sourceFilter !== "all" && e.source !== sourceFilter) return false;
        if (methodFilter !== "all" && e.method !== methodFilter) return false;
        return true;
      }),
    [entries, sourceFilter, methodFilter],
  );

  return (
    <div className="stack">
      <div className="page-header">
        <h1 className="page-title">Scenario E · Sanitized API Request Inspector</h1>
        <p className="page-subtitle">
          Captures supported SwiftCart API interactions from this browser
          session with <span className="mono">X-Request-Id</span> correlation
          and latency. Bearer tokens and passwords are never stored or rendered.
        </p>
      </div>

      <section className="panel row" style={{ justifyContent: "space-between" }}>
        <div className="row">
          <label className="field" style={{ width: 150 }}>
            <span className="field-label">Source</span>
            <select
              className="select"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
            >
              <option value="all">All sources</option>
              <option value="storefront">Storefront</option>
              <option value="lab">Lab</option>
            </select>
          </label>
          <label className="field" style={{ width: 140 }}>
            <span className="field-label">Method</span>
            <select
              className="select"
              value={methodFilter}
              onChange={(e) => setMethodFilter(e.target.value)}
            >
              <option value="all">All methods</option>
              <option value="GET">GET</option>
              <option value="POST">POST</option>
              <option value="PATCH">PATCH</option>
              <option value="DELETE">DELETE</option>
            </select>
          </label>
        </div>

        <div className="row" style={{ alignSelf: "flex-end" }}>
          <span className="mono muted" style={{ fontSize: 12 }}>
            {filtered.length} of {entries.length} captured
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={clearInspectedRequests}
            disabled={entries.length === 0}
          >
            <Trash2 size={14} /> Clear Log
          </button>
        </div>
      </section>

      {filtered.length === 0 ? (
        <div className="panel muted">
          No captured API requests match the current filter.
        </div>
      ) : (
        <div className="stack">
          {filtered.map((entry) => (
            <article key={entry.id} className="panel stack" style={{ gap: 8 }}>
              <div
                className="row"
                style={{ justifyContent: "space-between" }}
              >
                <div className="row">
                  <span className="badge badge-info">{entry.method}</span>
                  <span className="mono" style={{ fontWeight: 700 }}>
                    {entry.endpoint}
                  </span>
                  <span className="badge">{entry.source}</span>
                </div>
                <div className="row">
                  <span
                    className={
                      entry.status === null || entry.status >= 500
                        ? "badge badge-err"
                        : entry.status >= 400
                          ? "badge badge-warn"
                          : "badge badge-ok"
                    }
                  >
                    HTTP {entry.status ?? "ERR"}
                  </span>
                  <span className="mono muted" style={{ fontSize: 12 }}>
                    {entry.durationMs} ms
                  </span>
                </div>
              </div>

              <div className="mono muted" style={{ fontSize: 11.5 }}>
                {formatTimestamp(entry.timestamp)}
                {entry.requestId ? ` · X-Request-Id: ${entry.requestId}` : ""}
                {entry.idempotencyKey
                  ? ` · Idempotency-Key: ${entry.idempotencyKey}`
                  : ""}
              </div>

              <div className="grid grid-2">
                <div>
                  <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>
                    Sanitized Request Body
                  </div>
                  <pre className="code-block">
                    {entry.sanitizedRequestBody === undefined
                      ? "(none)"
                      : JSON.stringify(entry.sanitizedRequestBody, null, 2)}
                  </pre>
                </div>
                <div>
                  <div className="muted" style={{ fontSize: 11.5, marginBottom: 4 }}>
                    Response Body
                  </div>
                  <pre className="code-block">
                    {entry.responseBody === null ||
                    entry.responseBody === undefined
                      ? "(empty)"
                      : typeof entry.responseBody === "string"
                        ? entry.responseBody
                        : JSON.stringify(entry.responseBody, null, 2)}
                  </pre>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
