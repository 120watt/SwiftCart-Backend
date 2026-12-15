import { useState } from "react";
import { Link } from "react-router-dom";
import {
  api,
  ApiError,
  type CheckoutResponse,
  type Product,
} from "../lib/apiClient";
import { formatInr, generateIdempotencyKey } from "../lib/format";
import { useAuthSession } from "../lib/authStore";
import { ErrorBanner } from "./ErrorBanner";
import { OrderStatusBadge } from "./StatusBadges";

export function CheckoutDialog({
  product,
  initialQuantity,
  onClose,
  onAccepted,
}: {
  product: Product;
  initialQuantity: number;
  onClose: () => void;
  onAccepted?: (orderId: number) => void;
}) {
  const session = useAuthSession();
  const [quantity, setQuantity] = useState(
    Math.min(100, Math.max(1, initialQuantity)),
  );
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    generateIdempotencyKey("buy"),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<{
    response: CheckoutResponse;
    httpStatus: number;
    requestId: string | null;
    durationMs: number;
  } | null>(null);
  // Lock payload once an ambiguous failure occurs so retries reuse exact key + payload.
  const [lockedPayload, setLockedPayload] = useState<{
    productId: number;
    quantity: number;
    expectedPrice: number;
  } | null>(null);

  const effectivePayload = lockedPayload ?? {
    productId: product.id,
    quantity,
    expectedPrice: product.price,
  };

  async function handleSubmit() {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.checkout(effectivePayload, idempotencyKey, {
        source: "storefront",
      });
      setResult({
        response: res.data,
        httpStatus: res.status,
        requestId: res.requestId,
        durationMs: res.durationMs,
      });
      onAccepted?.(res.data.id);
    } catch (err) {
      setError(err);
      if (
        err instanceof ApiError &&
        (err.status === 0 || err.status >= 500 || err.code === "CHECKOUT_BUSY")
      ) {
        // Preserve exact payload and key for safe idempotent retry.
        setLockedPayload(effectivePayload);
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleResetForNewPurchase() {
    setResult(null);
    setError(null);
    setLockedPayload(null);
    setIdempotencyKey(generateIdempotencyKey("buy"));
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-dialog-title"
    >
      <div className="modal-card stack">
        <div
          className="row"
          style={{ justifyContent: "space-between", alignItems: "center" }}
        >
          <h2
            id="checkout-dialog-title"
            className="panel-title"
            style={{ fontSize: 17 }}
          >
            Direct Single-Product Checkout
          </h2>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="notice">
          <div>
            <strong>{product.name}</strong> (#{product.id}) ·{" "}
            <span className="mono">{formatInr(product.price)}</span> / unit
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
            Observed snapshot availability: {product.available} units. Checkout
            submits <span className="mono">POST /api/v1/checkout</span> with{" "}
            <span className="mono">expectedPrice={product.price}</span> paise and
            leaves your cart unchanged.
          </div>
        </div>

        {!session && (
          <div className="notice notice-warn">
            You must be signed in to place an order.{" "}
            <Link to="/account" onClick={onClose}>
              Go to Account Sign In
            </Link>
          </div>
        )}

        <div className="grid grid-2">
          <label className="field">
            <span className="field-label">Quantity (1–100)</span>
            <input
              className="input mono"
              type="number"
              min={1}
              max={100}
              disabled={submitting || !!result || !!lockedPayload}
              value={effectivePayload.quantity}
              onChange={(e) =>
                setQuantity(
                  Math.min(100, Math.max(1, Number(e.target.value) || 1)),
                )
              }
            />
          </label>
          <div className="field">
            <span className="field-label">Expected Total</span>
            <div
              className="input mono"
              style={{ background: "var(--surface-alt)", fontWeight: 700 }}
            >
              {formatInr(effectivePayload.quantity * effectivePayload.expectedPrice)}
            </div>
          </div>
        </div>

        <div className="field">
          <span className="field-label">Idempotency-Key</span>
          <div className="row">
            <input
              className="input mono"
              style={{ flex: 1, fontSize: 12 }}
              value={idempotencyKey}
              readOnly
            />
            {!result && !lockedPayload && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={submitting}
                onClick={() => setIdempotencyKey(generateIdempotencyKey("buy"))}
              >
                Regenerate
              </button>
            )}
          </div>
          {lockedPayload && !result && (
            <span className="muted" style={{ fontSize: 11.5 }}>
              Key and payload locked after ambiguous failure so retrying safely
              recovers any committed order without double-charging.
            </span>
          )}
        </div>

        {error !== null && <ErrorBanner error={error} />}

        {result && (
          <div className="notice notice-ok stack" style={{ gap: 6 }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <strong>
                HTTP {result.httpStatus} Accepted ({result.durationMs} ms)
              </strong>
              <OrderStatusBadge status={result.response.status} />
            </div>
            <div className="mono" style={{ fontSize: 12.5 }}>
              Order ID: <strong>#{result.response.id}</strong> · replayed:{" "}
              {String(result.response.replayed)}
            </div>
            {result.requestId && (
              <div className="mono muted" style={{ fontSize: 11.5 }}>
                X-Request-Id: {result.requestId}
              </div>
            )}
            <div style={{ fontSize: 12.5 }}>
              HTTP 202 confirms durable order acceptance in PostgreSQL and
              outbox queuing — simulated payment completes asynchronously via
              RabbitMQ and the worker.
            </div>
            <div className="row" style={{ marginTop: 4 }}>
              <Link
                to={`/orders?selected=${result.response.id}`}
                className="btn btn-primary btn-sm"
                onClick={onClose}
              >
                Track Order #{result.response.id}
              </Link>
              <button
                type="button"
                className="btn btn-sm"
                onClick={handleResetForNewPurchase}
              >
                Start Another Purchase
              </button>
            </div>
          </div>
        )}

        {!result && (
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <button
              type="button"
              className="btn"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!session || submitting}
              onClick={handleSubmit}
            >
              {submitting
                ? "Submitting checkout..."
                : lockedPayload
                  ? "Retry Same Key & Payload"
                  : `Confirm Purchase (${formatInr(effectivePayload.quantity * effectivePayload.expectedPrice)})`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
