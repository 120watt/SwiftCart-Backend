import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  api,
  ApiError,
  type CheckoutRequest,
  type CheckoutResponse,
  type Product,
} from "../lib/apiClient";
import { formatInr, generateIdempotencyKey } from "../lib/format";
import { getAuthSession, useAuthSession } from "../lib/authStore";
import { ErrorBanner } from "./ErrorBanner";
import { OrderStatusBadge } from "./StatusBadges";

// Keep only unresolved purchases in this tab. No credentials are stored here.
const unresolved = new Map<string, { key: string; payload: CheckoutRequest }>();

interface CheckoutProps {
  product: Product;
  initialQuantity: number;
  onClose: () => void;
  onAccepted?: (orderId: number) => void;
}

export function CheckoutDialog(props: CheckoutProps) {
  const session = useAuthSession();
  return <Purchase key={String(session?.id) + ":" + props.product.id} {...props} />;
}

function Purchase({ product, initialQuantity, onClose, onAccepted }: CheckoutProps) {
  const session = useAuthSession();
  const scope = session ? session.id + ":" + product.id : "";
  const mounted = useRef(true);
  const sending = useRef(false);
  const [activeProduct, setActiveProduct] = useState<Product>(product);
  const [quantity, setQuantity] = useState(
    Math.min(100, Math.max(1, initialQuantity)),
  );
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    generateIdempotencyKey("buy"),
  );
  const [submitting, setSubmitting] = useState(false);
  const [refreshingPrice, setRefreshingPrice] = useState(false);
  const [priceNotice, setPriceNotice] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<{
    response: CheckoutResponse;
    httpStatus: number;
    requestId: string | null;
    durationMs: number;
  } | null>(null);
  const [lockedPayload, setLockedPayload] = useState<CheckoutRequest | null>(null);

  useEffect(() => {
    mounted.current = true;
    const pending = unresolved.get(scope);
    setPriceChanged(false);
    setResult(null);
    setError(null);
    setLockedPayload(pending?.payload ?? null);
    setPriceNotice(null);
    setIdempotencyKey(pending?.key ?? generateIdempotencyKey("buy"));
    return () => { mounted.current = false; };
  }, [scope, session]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !submitting) {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, submitting]);

  const effectivePayload = lockedPayload ?? {
    productId: activeProduct.id,
    quantity,
    expectedPrice: activeProduct.price,
  };

  const [isPriceChangedError, setPriceChanged] = useState(false);
  const validQuantity = Number.isInteger(effectivePayload.quantity) &&
    effectivePayload.quantity >= 1 && effectivePayload.quantity <= 100;

  async function handleRefreshPrice() {
    if (refreshingPrice || submitting) return;
    setRefreshingPrice(true);
    try {
      const fresh = await api.getProduct(activeProduct.id, "storefront");
      if (!mounted.current || session !== getAuthSession()) return;
      setPriceChanged(false);
      const previousPrice = activeProduct.price;
      setActiveProduct(fresh.data);
      setError(null);
      setLockedPayload(null);
      setIdempotencyKey(generateIdempotencyKey("buy"));
      setPriceNotice(
        fresh.data.price !== previousPrice
          ? `Price updated from ${formatInr(previousPrice)} to ${formatInr(fresh.data.price)}. Review the updated total before confirming.`
          : `Refreshed product snapshot: price is ${formatInr(fresh.data.price)} (${fresh.data.available} available).`,
      );
    } catch (err) {
      setError(err);
    } finally {
      setRefreshingPrice(false);
    }
  }

  async function handleSubmit() {
    if (!session || session !== getAuthSession() || sending.current ||
        refreshingPrice || isPriceChangedError || !validQuantity) return;
    sending.current = true;
    const intent = { key: idempotencyKey, payload: effectivePayload };
    unresolved.set(scope, intent);
    setSubmitting(true);
    setError(null);
    setPriceNotice(null);
    try {
      const res = await api.checkout(effectivePayload, idempotencyKey, {
        source: "storefront",
      });
      if (!mounted.current || session !== getAuthSession()) return;
      if (unresolved.get(scope) === intent) unresolved.delete(scope);
      setResult({
        response: res.data,
        httpStatus: res.status,
        requestId: res.requestId,
        durationMs: res.durationMs,
      });
      onAccepted?.(res.data.id);
    } catch (err) {
      const priceChanged = err instanceof ApiError && err.code === "PRICE_CHANGED";
      const ambiguous = !(err instanceof ApiError) || err.status === 0 ||
        err.status >= 500 || err.status === 408 || err.code === "CHECKOUT_BUSY" ||
        (!!lockedPayload && (err.status === 401 || err.status === 429));
      if (!ambiguous && unresolved.get(scope) === intent) unresolved.delete(scope);
      if (!mounted.current || session !== getAuthSession()) return;
      setError(err);
      setPriceChanged(priceChanged);
      setLockedPayload(ambiguous ? effectivePayload : null);
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  }

  function handleResetForNewPurchase() {
    setResult(null);
    setError(null);
    setLockedPayload(null);
    setPriceNotice(null);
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
          <button
            type="button"
            className="btn btn-sm"
            disabled={submitting}
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div className="notice">
          <div>
            <strong>{activeProduct.name}</strong> (#{activeProduct.id}) ·{" "}
            <span className="mono">{formatInr(activeProduct.price)}</span> /
            unit
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
            Observed snapshot availability: {activeProduct.available} units.
            Checkout submits <span className="mono">POST /api/v1/checkout</span>{" "}
            with{" "}
            <span className="mono">expectedPrice={effectivePayload.expectedPrice}</span>{" "}
            paise and leaves your cart unchanged.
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
              {formatInr(
                effectivePayload.quantity * effectivePayload.expectedPrice,
              )}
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
              Outcome unknown. Retry with the original key, quantity and price to
              recover any committed order. Check Orders before starting a new purchase.
            </span>
          )}
        </div>

        {priceNotice && <div className="notice notice-warn">{priceNotice}</div>}

        {error !== null && (
          <div className="stack" style={{ gap: 8 }}>
            <ErrorBanner error={error} />
            {isPriceChangedError && (
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-accent btn-sm"
                  disabled={refreshingPrice}
                  onClick={handleRefreshPrice}
                >
                  {refreshingPrice
                    ? "Refreshing price..."
                    : "Refresh Current Price & Review"}
                </button>
              </div>
            )}
          </div>
        )}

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
              disabled={!session || submitting || refreshingPrice || !validQuantity || isPriceChangedError}
              onClick={handleSubmit}
            >
              {submitting
                ? "Submitting checkout..."
                : lockedPayload
                  ? "Retry Same Key & Payload"
                  : `Confirm Purchase (${formatInr(
                      effectivePayload.quantity * effectivePayload.expectedPrice,
                    )})`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
