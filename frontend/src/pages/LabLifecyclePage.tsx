import { useEffect, useRef, useState } from "react";
import { pollOrder } from "../lib/orderPolling";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Clock, Play, Square, Terminal, XCircle } from "lucide-react";
import { api, ApiError, type Order, type OrderStatus } from "../lib/apiClient";
import {
  formatInr,
  formatTimeShort,
  formatTimestamp,
  generateIdempotencyKey,
} from "../lib/format";
import { useAuthSession } from "../lib/authStore";
import { ErrorBanner } from "../components/ErrorBanner";
import { OrderStatusBadge } from "../components/StatusBadges";

interface LifecycleObservation {
  step: string;
  elapsedMs: number;
  at: string;
  status?: OrderStatus;
  detail: string;
}

const TERMINAL = new Set<OrderStatus>(["CONFIRMED", "FAILED", "CANCELLED"]);

export function LabLifecyclePage() {
  const session = useAuthSession();
  const [productId, setProductId] = useState(2);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [ackInfo, setAckInfo] = useState<{
    orderId: number;
    ackMs: number;
    requestId: string | null;
    initialStatus: OrderStatus;
  } | null>(null);
  const [finalOrder, setFinalOrder] = useState<Order | null>(null);
  const [observations, setObservations] = useState<LifecycleObservation[]>([]);

  const [cancelTargetId, setCancelTargetId] = useState("");
  const [cancelFeedback, setCancelFeedback] = useState<{
    ok: boolean;
    message: string;
    requestId: string | null;
  } | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const productQuery = useQuery({
    queryKey: ["product", productId],
    queryFn: () => api.getProduct(productId, "lab"),
  });

  const product = productQuery.data?.data;

  async function runLifecycleTrace(attemptImmediateCancel = false) {
    if (running || !product || !session) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError(null);
    setAckInfo(null);
    setFinalOrder(null);
    setObservations([]);

    const startPerf = performance.now();
    const trace: LifecycleObservation[] = [
      {
        step: "POST /api/v1/checkout dispatched",
        elapsedMs: 0,
        at: new Date().toISOString(),
        detail: `productId=${product.id}, qty=1, expectedPrice=${product.price}`,
      },
    ];
    setObservations([...trace]);

    try {
      const ack = await api.checkout(
        { productId: product.id, quantity: 1, expectedPrice: product.price },
        generateIdempotencyKey("life"),
        { source: "lab" },
      );
      if (!mountedRef.current) return;
      const ackMs = Math.round((performance.now() - startPerf) * 10) / 10;
      setAckInfo({
        orderId: ack.data.id,
        ackMs,
        requestId: ack.requestId,
        initialStatus: ack.data.status,
      });
      setCancelTargetId(String(ack.data.id));

      trace.push({
        step: "HTTP 202 Accepted",
        elapsedMs: ackMs,
        at: new Date().toISOString(),
        status: ack.data.status,
        detail: `Order #${ack.data.id} committed in PostgreSQL + outbox row created (payment not yet finished)`,
      });
      setObservations([...trace]);

      if (controller.signal.aborted) return;
      if (attemptImmediateCancel) {
        try {
          const cRes = await api.cancelOrder(ack.data.id, { source: "lab" });
          trace.push({
            step: "Immediate cancel succeeded (HTTP 204)",
            elapsedMs: Math.round((performance.now() - startPerf) * 10) / 10,
            at: new Date().toISOString(),
            status: "CANCELLED",
            detail: `Cancelled while PENDING before worker pickup (X-Request-Id: ${cRes.requestId ?? "—"})`,
          });
        } catch (err) {
          const code = err instanceof ApiError ? err.code : "ERROR";
          trace.push({
            step: `Immediate cancel rejected (${code})`,
            elapsedMs: Math.round((performance.now() - startPerf) * 10) / 10,
            at: new Date().toISOString(),
            detail:
              code === "ORDER_NOT_PENDING"
                ? "Worker already claimed the order (PROCESSING or terminal) before cancel arrived."
                : `Cancel returned ${code}`,
          });
        }
        if (!mountedRef.current || controller.signal.aborted) return;
        setObservations([...trace]);
      }

      let lastStatus: OrderStatus | undefined = ack.data.status;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
      while (!signal.aborted && mountedRef.current) {
        const res = await pollOrder(signal, () => api.getOrder(ack.data.id, {
          source: "lab", signal, skipInspector: true,
        }));
        if (!mountedRef.current || controller.signal.aborted) break;
        setFinalOrder(res.data);
        if (res.data.status !== lastStatus) {
          lastStatus = res.data.status;
          trace.push({
            step: `Observed state ${res.data.status}`,
            elapsedMs: Math.round((performance.now() - startPerf) * 10) / 10,
            at: new Date().toISOString(),
            status: res.data.status,
            detail: res.data.completedAt
              ? `Terminal timestamp: ${res.data.completedAt}`
              : "Worker claimed order and is simulating payment",
          });
          setObservations([...trace]);
        }
        if (TERMINAL.has(res.data.status)) break;
      }
    } catch (err) {
      if (mountedRef.current) setError(err);
    } finally {
      if (mountedRef.current) setRunning(false);
    }
  }

  async function handleManualCancel(e: React.FormEvent) {
    e.preventDefault();
    const id = Number(cancelTargetId);
    if (!Number.isInteger(id) || id <= 0) return;
    setCancelBusy(true);
    setCancelFeedback(null);
    try {
      const res = await api.cancelOrder(id, { source: "lab" });
      setCancelFeedback({
        ok: true,
        message: `Order #${id} cancelled (HTTP 204) and inventory released.`,
        requestId: res.requestId,
      });
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : null;
      setCancelFeedback({
        ok: false,
        message: apiErr
          ? `HTTP ${apiErr.status} ${apiErr.code}: ${
              apiErr.code === "ORDER_NOT_PENDING"
                ? "Order is no longer PENDING (worker already claimed or finalized it)."
                : apiErr.code
            }`
          : "Cancel failed",
        requestId: apiErr?.requestId ?? null,
      });
    } finally {
      setCancelBusy(false);
    }
  }

  return (
    <div className="stack">
      <div className="page-header">
        <h1 className="page-title">
          Scenario C &amp; D · Asynchronous Order Lifecycle &amp; Recovery
        </h1>
        <p className="page-subtitle">
          Observe the separation between durable HTTP 202 acceptance and
          worker-driven payment completion, plus cancellation and documented
          recovery behavior.
        </p>
      </div>

      {!session && (
        <div className="notice notice-warn">
          Sign in to trace an order lifecycle or test cancellation.{" "}
          <Link to="/account">Go to Account</Link>
        </div>
      )}

      {error !== null && <ErrorBanner error={error} />}

      <section className="panel stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div className="row">
            <label className="field" style={{ width: 120 }}>
              <span className="field-label">Product ID</span>
              <input
                className="input mono"
                type="number"
                min={1}
                value={productId}
                disabled={running}
                onChange={(e) =>
                  setProductId(Math.max(1, Number(e.target.value) || 1))
                }
              />
            </label>
            <div className="field">
              <span className="field-label">Product</span>
              <div
                className="input mono"
                style={{ background: "var(--surface-alt)" }}
              >
                {product
                  ? `${product.name} · ${formatInr(product.price)}`
                  : "Loading..."}
              </div>
            </div>
          </div>

          <div className="row" style={{ alignSelf: "flex-end" }}>
            {running && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  abortRef.current?.abort();
                }}
              >
                <Square size={14} /> Stop Polling
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={!session || !product || running}
              onClick={() => void runLifecycleTrace(false)}
            >
              <Play size={14} />{" "}
              {running ? "Tracing..." : "Run Async Lifecycle Trace"}
            </button>
            <button
              type="button"
              className="btn btn-accent"
              disabled={!session || !product || running}
              onClick={() => void runLifecycleTrace(true)}
            >
              <XCircle size={14} /> Submit &amp; Race Immediate Cancel
            </button>
          </div>
        </div>

        <div className="muted" style={{ fontSize: 12 }}>
          Timeline observations come solely from HTTP responses (
          <span className="mono">POST /api/v1/checkout</span> and{" "}
          <span className="mono">GET /api/v1/orders/:id</span> read at most once per 350 ms).
          Internal Redis, SQL outbox, and RabbitMQ events are not directly
          streamed to the browser.
        </div>

        {ackInfo && (
          <div className="grid grid-3">
            <div className="stat-card">
              <div className="stat-label">HTTP 202 Ack Time</div>
              <div className="stat-value">{ackInfo.ackMs} ms</div>
              <div className="stat-meta mono">
                Order #{ackInfo.orderId} · initial: {ackInfo.initialStatus}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Latest Observed State</div>
              <div style={{ marginTop: 6 }}>
                <OrderStatusBadge
                  status={finalOrder?.status ?? ackInfo.initialStatus}
                />
              </div>
              <div className="stat-meta mono">
                createdAt: {formatTimestamp(finalOrder?.createdAt)}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Terminal Completion</div>
              <div className="stat-value">
                {finalOrder?.completedAt
                  ? `${Math.max(
                      0,
                      Math.round(
                        Date.parse(finalOrder.completedAt) -
                          Date.parse(finalOrder.createdAt),
                      ),
                    )} ms`
                  : "Pending"}
              </div>
              <div className="stat-meta mono">
                SQL completedAt - createdAt
              </div>
            </div>
          </div>
        )}

        {observations.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th className="num">Client Elapsed</th>
                  <th>Observed At</th>
                  <th>Event</th>
                  <th>Status</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {observations.map((obs, idx) => (
                  <tr key={idx}>
                    <td className="num mono">{obs.elapsedMs} ms</td>
                    <td className="mono">{formatTimeShort(obs.at)}</td>
                    <td style={{ fontWeight: 600 }}>{obs.step}</td>
                    <td>
                      {obs.status ? (
                        <OrderStatusBadge status={obs.status} />
                      ) : (
                        "—"
                      )}
                    </td>
                    <td style={{ fontSize: 12 }}>{obs.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid grid-2">
        <section className="panel stack">
          <div className="row" style={{ gap: 6 }}>
            <Clock size={16} color="var(--primary)" />
            <h2 className="panel-title">Scenario D · Pending Order Cancellation</h2>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
            With the worker running (~20 ms publisher poll + ~30 ms mock
            payment), most orders reach <span className="mono">PROCESSING</span>{" "}
            or <span className="mono">CONFIRMED</span> before a manual cancel
            click, returning <span className="mono">409 ORDER_NOT_PENDING</span>.
          </p>
          <form onSubmit={handleManualCancel} className="row">
            <label className="field" style={{ flex: 1 }}>
              <span className="field-label">Order ID to cancel</span>
              <input
                className="input mono"
                type="number"
                min={1}
                placeholder="Order ID"
                value={cancelTargetId}
                onChange={(e) => setCancelTargetId(e.target.value)}
              />
            </label>
            <button
              type="submit"
              className="btn btn-danger"
              style={{ alignSelf: "flex-end" }}
              disabled={!session || cancelBusy || !cancelTargetId}
            >
              {cancelBusy ? "Cancelling..." : "POST /orders/:id/cancel"}
            </button>
          </form>
          {cancelFeedback && (
            <div
              className={`notice ${cancelFeedback.ok ? "notice-ok" : "notice-warn"}`}
            >
              <div>{cancelFeedback.message}</div>
              {cancelFeedback.requestId && (
                <div className="mono muted" style={{ fontSize: 11.5 }}>
                  X-Request-Id: {cancelFeedback.requestId}
                </div>
              )}
            </div>
          )}
        </section>

        <section className="panel stack">
          <div className="row" style={{ gap: 6 }}>
            <Terminal size={16} color="var(--primary)" />
            <h2 className="panel-title">Operator Recovery Playbooks (CLI)</h2>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
            Destructive process control and fault injection are intentionally
            kept out of the browser. Use these documented commands locally to
            observe deterministic recovery:
          </p>
          <pre className="code-block">
{`# 1. Deterministic PENDING cancellation (pause worker):
docker compose stop worker
# Place an order in Storefront -> Cancel in Orders -> status becomes CANCELLED
docker compose start worker

# 2. Simulated payment failure (separate worker with FAILURE_RATE=1):
# Worker records FAILED, releases inventory_reservations -> RELEASED, restores stock.
npm run test:recovery

# 3. Requeue stale (>120s) unfinished orders and audit invariants:
npm run reconcile`}
          </pre>
        </section>
      </div>
    </div>
  );
}
