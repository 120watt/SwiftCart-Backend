import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, CopyCheck, RotateCcw, ShieldAlert } from "lucide-react";
import { api, ApiError, type CheckoutResponse } from "../lib/apiClient";
import { formatInr, generateIdempotencyKey } from "../lib/format";
import { getAuthSession, useAuthSession } from "../lib/authStore";
import { ErrorBanner } from "../components/ErrorBanner";
import { OrderStatusBadge } from "../components/StatusBadges";

interface AttemptSnapshot {
  label: string;
  httpStatus: number;
  durationMs: number;
  requestId: string | null;
  payload: { productId: number; quantity: number; expectedPrice: number };
  idempotencyKey: string;
  response?: CheckoutResponse;
  errorCode?: string;
}

export function LabIdempotencyPage() {
  const session = useAuthSession();
  const [productId, setProductId] = useState(2);
  const [quantity, setQuantity] = useState(1);
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    generateIdempotencyKey("idem"),
  );
  const [busy, setBusy] = useState(false);
  const [first, setFirst] = useState<AttemptSnapshot | null>(null);
  const [replay, setReplay] = useState<AttemptSnapshot | null>(null);
  const [conflict, setConflict] = useState<AttemptSnapshot | null>(null);
  const [error, setError] = useState<unknown>(null);

  const productQuery = useQuery({
    queryKey: ["product", productId],
    queryFn: () => api.getProduct(productId, "lab"),
  });

  const product = productQuery.data?.data;

  async function executeAttempt(
    label: string,
    qty: number,
  ): Promise<AttemptSnapshot> {
    if (!product) throw new Error("Product not loaded");
    if (!session || session !== getAuthSession()) throw new Error("Session changed");
    const payload = first ? { ...first.payload, quantity: qty } : {
      productId: product.id,
      quantity: qty,
      expectedPrice: product.price,
    };
    const t0 = performance.now();
    try {
      const res = await api.checkout(payload, idempotencyKey, {
        source: "lab",
      });
      return {
        label,
        httpStatus: res.status,
        durationMs: res.durationMs,
        requestId: res.requestId,
        payload,
        idempotencyKey,
        response: res.data,
      };
    } catch (err) {
      if (err instanceof ApiError) {
        return {
          label,
          httpStatus: err.status,
          durationMs: err.durationMs,
          requestId: err.requestId,
          payload,
          idempotencyKey,
          errorCode: err.code,
        };
      }
      const durationMs = Math.round((performance.now() - t0) * 10) / 10;
      return {
        label,
        httpStatus: 0,
        durationMs,
        requestId: null,
        payload,
        idempotencyKey,
        errorCode: "REQUEST_FAILED",
      };
    }
  }

  async function runInitial() {
    if (busy || !product) return;
    setBusy(true);
    setError(null);
    try {
      const snap = await executeAttempt("Initial Purchase", quantity);
      setFirst(snap);
      setReplay(null);
      setConflict(null);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function runReplay() {
    if (busy || !product) return;
    setBusy(true);
    setError(null);
    try {
      const snap = await executeAttempt("Exact Replay", quantity);
      setReplay(snap);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function runBoth() {
    if (busy || !product) return;
    setBusy(true);
    setError(null);
    try {
      const s1 = await executeAttempt("Initial Purchase", quantity);
      setFirst(s1);
      const s2 = await executeAttempt("Exact Replay", quantity);
      setReplay(s2);
      setConflict(null);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function runConflict() {
    if (busy || !product) return;
    setBusy(true);
    setError(null);
    try {
      const changedQty = quantity >= 100 ? quantity - 1 : quantity + 1;
      const snap = await executeAttempt("Changed Payload (Conflict)", changedQty);
      setConflict(snap);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  function resetDemo() {
    setFirst(null);
    setReplay(null);
    setConflict(null);
    setError(null);
    setIdempotencyKey(generateIdempotencyKey("idem"));
  }

  const sameOrderVerified =
    first?.response &&
    replay?.response &&
    first.response.id === replay.response.id &&
    first.response.replayed === false &&
    replay.response.replayed === true;

  return (
    <div className="stack">
      <div className="page-header">
        <h1 className="page-title">
          Scenario B · Idempotency &amp; Payload Conflict Verification
        </h1>
        <p className="page-subtitle">
          Demonstrate account-scoped <span className="mono">Idempotency-Key</span>{" "}
          deduplication in PostgreSQL: identical retries return the same order ID
          with <span className="mono">replayed: true</span>, while changing any
          purchase field under that key returns{" "}
          <span className="mono">409 IDEMPOTENCY_CONFLICT</span>.
        </p>
      </div>

      {!session && (
        <div className="notice notice-warn">
          Sign in to run idempotency tests against your account.{" "}
          <Link to="/account">Go to Account</Link>
        </div>
      )}

      {error !== null && <ErrorBanner error={error} />}

      <section className="panel stack">
        <div className="grid grid-3">
          <label className="field">
            <span className="field-label">Product ID</span>
            <input
              className="input mono"
              type="number"
              min={1}
              value={productId}
              disabled={busy || first !== null}
              onChange={(e) => setProductId(Math.max(1, Number(e.target.value) || 1))}
            />
          </label>
          <label className="field">
            <span className="field-label">Quantity (1–100)</span>
            <input
              className="input mono"
              type="number"
              min={1}
              max={100}
              value={quantity}
              disabled={busy || first !== null}
              onChange={(e) =>
                setQuantity(Math.min(100, Math.max(1, Math.trunc(Number(e.target.value)) || 1)))
              }
            />
          </label>
          <div className="field">
            <span className="field-label">Product Snapshot</span>
            <div
              className="input mono"
              style={{ background: "var(--surface-alt)" }}
            >
              {product
                ? `${product.name} · ${formatInr(product.price)} (${product.available} avail)`
                : "Loading..."}
            </div>
          </div>
        </div>

        <div className="field">
          <span className="field-label">Idempotency-Key</span>
          <div className="row">
            <input
              className="input mono"
              style={{ flex: 1 }}
              value={idempotencyKey}
              disabled={busy || first !== null}
              onChange={(e) => setIdempotencyKey(e.target.value)}
            />
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={resetDemo}
            >
              <RotateCcw size={14} /> New Key / Reset
            </button>
          </div>
        </div>

        <div className="row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!session || !product || busy}
            onClick={runBoth}
          >
            <CopyCheck size={14} /> Submit Twice (Initial + Replay)
          </button>
          <button
            type="button"
            className="btn"
            disabled={!session || !product || busy}
            onClick={runInitial}
          >
            1. Submit Initial
          </button>
          <button
            type="button"
            className="btn"
            disabled={!session || !product || busy || !first}
            onClick={runReplay}
          >
            2. Replay Same Payload
          </button>
          <button
            type="button"
            className="btn btn-accent"
            disabled={!session || !product || busy || !(first?.response || replay?.response)}
            onClick={runConflict}
          >
            <ShieldAlert size={14} /> 3. Test Changed Payload (Qty{" "}
            {quantity >= 100 ? quantity - 1 : quantity + 1})
          </button>
        </div>
      </section>

      {sameOrderVerified && (
        <div className="notice notice-ok row">
          <CheckCircle2 size={18} />
          <div>
            <strong>Idempotency verified:</strong> Both HTTP 202 responses
            returned Order <span className="mono">#{first.response!.id}</span>{" "}
            (<span className="mono">replayed: false</span> on initial commit,{" "}
            <span className="mono">replayed: true</span> on replay) under two
            distinct <span className="mono">X-Request-Id</span> traces.
          </div>
        </div>
      )}

      <div className="grid grid-3">
        {[first, replay, conflict].map((snap, idx) => (
          <section key={idx} className="panel stack">
            <h2 className="panel-title">
              {idx === 0
                ? "Attempt 1 · Initial"
                : idx === 1
                  ? "Attempt 2 · Matching Replay"
                  : "Attempt 3 · Conflicting Payload"}
            </h2>
            {!snap ? (
              <div className="muted" style={{ fontSize: 13 }}>
                Not executed yet.
              </div>
            ) : (
              <div className="stack" style={{ gap: 8 }}>
                <div className="row" style={{ justifyContent: "space-between" }}>
                  <span
                    className={
                      snap.httpStatus === 202
                        ? "badge badge-ok"
                        : "badge badge-warn"
                    }
                  >
                    HTTP {snap.httpStatus}
                  </span>
                  <span className="mono muted" style={{ fontSize: 12 }}>
                    {snap.durationMs} ms
                  </span>
                </div>

                {snap.response ? (
                  <div className="table-wrap">
                    <table>
                      <tbody>
                        <tr>
                          <th>Order ID</th>
                          <td className="mono">#{snap.response.id}</td>
                        </tr>
                        <tr>
                          <th>Status</th>
                          <td>
                            <OrderStatusBadge status={snap.response.status} />
                          </td>
                        </tr>
                        <tr>
                          <th>replayed</th>
                          <td className="mono">
                            {String(snap.response.replayed)}
                          </td>
                        </tr>
                        <tr>
                          <th>Quantity sent</th>
                          <td className="mono">{snap.payload.quantity}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="notice notice-warn">
                    <strong>{snap.errorCode}</strong> — Quantity{" "}
                    <span className="mono">{snap.payload.quantity}</span>{" "}
                    conflicted with the bound order payload.
                  </div>
                )}

                {snap.requestId && (
                  <div className="mono muted" style={{ fontSize: 11 }}>
                    X-Request-Id: {snap.requestId}
                  </div>
                )}
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
